import { compactMultica } from "./config.js";
import { defaultExec } from "./exec.js";
import type {
  ExecFn,
  ExecResult,
  MulticaConfig,
  MulticaConnectionResult,
  MulticaIssueRef,
  MulticaRunStatus,
} from "./types.js";

export type {
  MulticaConfig,
  MulticaConnectionResult,
  MulticaIssueRef,
  MulticaRunStatus,
};

export const DEFAULT_MULTICA_CLI_BIN = "multica";
export const DEFAULT_MULTICA_TIMEOUT_MS = 15_000;

export interface MulticaAdapterOptions {
  exec?: ExecFn;
  timeoutMs?: number;
}

export function resolveMulticaBin(cfg?: Pick<MulticaConfig, "cli_bin"> | null): string {
  const bin = cfg?.cli_bin?.trim();
  return bin || DEFAULT_MULTICA_CLI_BIN;
}

function clip(text: string, max = 400): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max).trimEnd()}…`;
}

function combinedOutput(result: ExecResult): string {
  return `${result.stdout}\n${result.stderr}`.trim();
}

function looksLikeUnknownFlag(result: ExecResult): boolean {
  const blob = combinedOutput(result).toLowerCase();
  return (
    result.exitCode === 2 &&
    /unknown flag|unknown option|unexpected argument|flag provided but not defined/.test(blob)
  );
}

function looksUnauthenticated(result: ExecResult): boolean {
  const blob = combinedOutput(result).toLowerCase();
  return /unauth|not logged|not authenticated|login required|please (run|use).*(login|setup)|no token|401\b|forbidden|403\b/.test(
    blob,
  );
}

function extractVersion(
  json?: Record<string, unknown>,
  text?: string,
): string | undefined {
  if (json) {
    for (const key of ["version", "Version", "cli_version", "cliVersion"]) {
      const value = json[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  if (!text) return undefined;
  const match = text.match(/\b(\d+\.\d+\.\d+[\w.+-]*)\b/);
  if (match) return match[1];
  const first = text.trim().split(/\r?\n/).find((line) => line.trim());
  return first ? first.trim().slice(0, 80) : undefined;
}

function extractWorkspace(
  json?: Record<string, unknown>,
  text?: string,
): string | undefined {
  if (json) {
    for (const key of ["slug", "name", "workspace", "workspace_id", "workspaceId", "id"]) {
      const value = json[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    const nested = json.workspace;
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      return extractWorkspace(nested as Record<string, unknown>);
    }
  }
  if (!text) return undefined;
  const slug = text.match(/^\s*(?:\*|slug|workspace)\s*[:=]\s*(\S+)/im);
  if (slug?.[1]) return slug[1].replace(/[,"']+$/g, "");
  return undefined;
}

function extractServer(
  json?: Record<string, unknown>,
  text?: string,
): string | undefined {
  if (json) {
    for (const key of ["server", "server_url", "serverUrl", "url"]) {
      const value = json[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  if (!text) return undefined;
  const match = text.match(/^\s*server\s*[:=]\s*(\S+)/im);
  return match?.[1]?.replace(/[,"']+$/g, "");
}

/**
 * Official Multica CLI adapter. Uses `execFile` (no shell) with a timeout.
 * Mock by injecting `exec`. C2–C4 should call `run()` / `runJson()` rather
 * than spawning `multica` themselves.
 */
export class MulticaAdapter {
  private readonly exec: ExecFn;
  private readonly timeoutMs: number;

  constructor(options?: MulticaAdapterOptions) {
    this.exec = options?.exec ?? defaultExec;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_MULTICA_TIMEOUT_MS;
  }

  cliEnv(cfg: MulticaConfig): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (cfg.server_url?.trim()) env.MULTICA_SERVER_URL = cfg.server_url.trim();
    if (cfg.workspace?.trim()) env.MULTICA_WORKSPACE_ID = cfg.workspace.trim();
    return env;
  }

  async run(
    cfg: MulticaConfig,
    args: string[],
    options?: { timeoutMs?: number },
  ): Promise<ExecResult> {
    const bin = resolveMulticaBin(cfg);
    return this.exec(bin, args, {
      timeoutMs: options?.timeoutMs ?? this.timeoutMs,
      env: this.cliEnv(cfg),
    });
  }

  parseJsonObject(text: string): Record<string, unknown> | undefined {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      const start = trimmed.indexOf("{");
      const end = trimmed.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  }

  async runJson(
    cfg: MulticaConfig,
    args: string[],
    options?: { timeoutMs?: number },
  ): Promise<{ result: ExecResult; json?: Record<string, unknown> }> {
    const withJson = await this.run(cfg, [...args, "--output", "json"], options);
    if (withJson.exitCode === 127 || withJson.exitCode === 124) {
      return { result: withJson };
    }
    if (withJson.exitCode === 0) {
      return {
        result: withJson,
        json: this.parseJsonObject(withJson.stdout) ?? this.parseJsonObject(withJson.stderr),
      };
    }
    if (looksLikeUnknownFlag(withJson)) {
      const without = await this.run(cfg, args, options);
      return {
        result: without,
        json: this.parseJsonObject(without.stdout) ?? this.parseJsonObject(without.stderr),
      };
    }
    return {
      result: withJson,
      json: this.parseJsonObject(withJson.stdout) ?? this.parseJsonObject(withJson.stderr),
    };
  }

  /**
   * Probe CLI binary, auth, and workspace/server reachability.
   * Never throws: missing CLI, auth failure, and timeouts become structured results.
   */
  async testConnection(cfg: MulticaConfig): Promise<MulticaConnectionResult> {
    try {
      return await this.testConnectionInner(compactMultica(cfg));
    } catch (err) {
      return {
        ok: false,
        cli_found: false,
        message: err instanceof Error ? err.message : String(err),
        details: "crew-axi did not crash; Multica remains optional until enabled.",
      };
    }
  }

  private async testConnectionInner(cfg: MulticaConfig): Promise<MulticaConnectionResult> {
    const bin = resolveMulticaBin(cfg);
    const versionProbe = await this.runJson(cfg, ["version"]);
    let versionResult = versionProbe.result;
    let versionJson = versionProbe.json;

    if (versionResult.exitCode !== 0 && versionResult.exitCode !== 127 && versionResult.exitCode !== 124) {
      const fallback = await this.run(cfg, ["--version"]);
      if (fallback.exitCode === 0) {
        versionResult = fallback;
        versionJson = this.parseJsonObject(fallback.stdout);
      }
    }

    if (versionResult.exitCode === 127) {
      return {
        ok: false,
        cli_found: false,
        message: `Multica CLI not found (${bin}). Install the official CLI or set cli_bin.`,
        details: clip(combinedOutput(versionResult) || `Command not found: ${bin}`),
      };
    }

    if (versionResult.exitCode === 124) {
      return {
        ok: false,
        cli_found: true,
        message: `Multica CLI timed out (${bin}). Check PATH, server_url, and network.`,
        details: clip(combinedOutput(versionResult) || "Process timed out"),
      };
    }

    if (versionResult.exitCode !== 0) {
      return {
        ok: false,
        cli_found: true,
        message: `Multica CLI is installed but \`version\` failed (exit ${versionResult.exitCode}).`,
        details: clip(combinedOutput(versionResult) || "No output"),
      };
    }

    const cliVersion = extractVersion(versionJson, combinedOutput(versionResult));

    const auth = await this.runJson(cfg, ["auth", "status"]);
    if (auth.result.exitCode === 124) {
      return {
        ok: false,
        cli_found: true,
        cli_version: cliVersion,
        server_reachable: false,
        message: "Timed out checking Multica auth/server. Check server_url and network.",
        details: clip(combinedOutput(auth.result) || "Process timed out"),
      };
    }
    if (auth.result.exitCode !== 0 || looksUnauthenticated(auth.result)) {
      return {
        ok: false,
        cli_found: true,
        cli_version: cliVersion,
        server_reachable: false,
        message: looksUnauthenticated(auth.result)
          ? "Multica CLI is not authenticated. Run `multica login` or `multica setup`."
          : "Multica auth/server check failed. Confirm login and server_url.",
        details: clip(combinedOutput(auth.result) || `exit ${auth.result.exitCode}`),
      };
    }

    const workspaceArgs = ["workspace", "get"];
    if (cfg.workspace?.trim()) {
      workspaceArgs.push(cfg.workspace.trim());
    }
    const workspace = await this.runJson(cfg, workspaceArgs);
    if (workspace.result.exitCode === 124) {
      return {
        ok: false,
        cli_found: true,
        cli_version: cliVersion,
        server_reachable: false,
        message: "Timed out reaching the Multica workspace. Check workspace and server_url.",
        details: clip(combinedOutput(workspace.result) || "Process timed out"),
      };
    }
    if (workspace.result.exitCode !== 0) {
      return {
        ok: false,
        cli_found: true,
        cli_version: cliVersion,
        server_reachable: false,
        message: cfg.workspace?.trim()
          ? `Cannot reach Multica workspace "${cfg.workspace.trim()}". Check id/slug and access.`
          : "Cannot reach a Multica workspace. Run `multica workspace switch <slug>` or set workspace.",
        details: clip(combinedOutput(workspace.result) || `exit ${workspace.result.exitCode}`),
      };
    }

    const workspaceName =
      extractWorkspace(workspace.json, combinedOutput(workspace.result)) ??
      cfg.workspace?.trim() ??
      extractWorkspace(auth.json, combinedOutput(auth.result));
    const server =
      extractServer(auth.json, combinedOutput(auth.result)) ?? cfg.server_url?.trim();

    const parts = ["Multica CLI connected"];
    if (cliVersion) parts.push(`v${cliVersion}`);
    if (server) parts.push(server);
    if (workspaceName) parts.push(`workspace ${workspaceName}`);

    return {
      ok: true,
      cli_found: true,
      cli_version: cliVersion,
      server_reachable: true,
      workspace: workspaceName,
      message: parts.join(" · "),
    };
  }
}

export async function testMulticaConnection(
  cfg: MulticaConfig,
  options?: MulticaAdapterOptions,
): Promise<MulticaConnectionResult> {
  return new MulticaAdapter(options).testConnection(cfg);
}
