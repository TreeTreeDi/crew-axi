import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AxiError } from "axi-sdk-js";
import { compactMultica } from "./config.js";
import { defaultExec } from "./exec.js";
import type {
  ExecFn,
  ExecResult,
  MulticaConfig,
  MulticaConnectionResult,
  MulticaCreateIssueInput,
  MulticaIssueRef,
  MulticaIssueStatus,
  MulticaRunStatus,
} from "./types.js";

export type {
  MulticaConfig,
  MulticaConnectionResult,
  MulticaCreateIssueInput,
  MulticaIssueRef,
  MulticaIssueStatus,
  MulticaRunStatus,
};

export const DEDUP_MARKER_PREFIX = "crew-axi-dedup:";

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

export function formatDedupMarker(dedupKey: string): string {
  return `<!-- ${DEDUP_MARKER_PREFIX} ${dedupKey} -->`;
}

export function extractDedupKey(text: string): string | undefined {
  const match = text.match(/<!--\s*crew-axi-dedup:\s*([^\s>]+)\s*-->/i);
  return match?.[1];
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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function unwrapRecord(json?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!json) return undefined;
  const nested = json.issue ?? json.data ?? json.result;
  return asRecord(nested) ?? json;
}

function stringField(obj: Record<string, unknown> | undefined, keys: string[]): string | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const obj = asRecord(value);
  if (!obj) return [];
  for (const key of ["issues", "items", "results", "data", "runs", "tasks", "comments"]) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[];
  }
  return [];
}

export function ensureDedupMarker(description: string, dedupKey: string): string {
  const marker = formatDedupMarker(dedupKey);
  if (description.includes(dedupKey) && /crew-axi-dedup:/i.test(description)) {
    return description;
  }
  const trimmed = description.trimEnd();
  return trimmed ? `${trimmed}\n\n${marker}\n` : `${marker}\n`;
}

export function extractIssueRef(
  json?: Record<string, unknown>,
  text?: string,
): MulticaIssueRef | undefined {
  const obj = unwrapRecord(json);
  const id =
    stringField(obj, ["identifier", "key", "id", "issue_id", "issueId"]) ??
    text?.match(/\b([A-Z]{2,}-\d+)\b/)?.[1];
  if (!id) return undefined;
  const ref: MulticaIssueRef = { id };
  const identifier = stringField(obj, ["identifier", "key"]);
  if (identifier) ref.identifier = identifier;
  const title = stringField(obj, ["title", "name"]);
  if (title) ref.title = title;
  const url = stringField(obj, ["url", "html_url", "htmlUrl", "permalink"]);
  if (url) ref.url = url;
  const project = stringField(obj, ["project", "project_id", "projectId"]);
  if (project) ref.project = project;
  const status = stringField(obj, ["status", "state"]);
  if (status) ref.status = status;
  return ref;
}

function extractIssueList(json: unknown): MulticaIssueRef[] {
  const refs: MulticaIssueRef[] = [];
  for (const item of asList(json)) {
    const ref = extractIssueRef(asRecord(item));
    if (ref) refs.push(ref);
  }
  if (refs.length === 0) {
    const single = extractIssueRef(asRecord(json));
    if (single) refs.push(single);
  }
  return refs;
}

function issueMatchesDedup(
  issue: MulticaIssueRef,
  dedupKey: string,
  description?: string,
): boolean {
  const blob = [issue.id, issue.identifier, issue.title, issue.url, description]
    .filter(Boolean)
    .join("\n");
  if (blob.includes(dedupKey)) return true;
  return extractDedupKey(blob) === dedupKey;
}

function extractDescription(json?: Record<string, unknown>, text?: string): string | undefined {
  const obj = unwrapRecord(json);
  const fromJson = stringField(obj, ["description", "body", "content", "markdown"]);
  if (fromJson) return fromJson;
  return text?.trim() || undefined;
}

function extractCommentBodies(json: unknown): string[] {
  const bodies: string[] = [];
  for (const item of asList(json)) {
    const obj = asRecord(item);
    const body = stringField(obj, ["content", "body", "text", "markdown", "description"]);
    if (body) bodies.push(body);
    else if (typeof item === "string" && item.trim()) bodies.push(item.trim());
  }
  return bodies;
}

function extractRunStatus(
  json?: Record<string, unknown>,
  text?: string,
  issueId?: string,
): MulticaRunStatus | undefined {
  const obj = unwrapRecord(json);
  const nested = asRecord(obj?.run) ?? asRecord(obj?.task) ?? obj;
  const id =
    stringField(nested, ["id", "task_id", "taskId", "run_id", "runId"]) ??
    text?.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i)?.[1];
  if (!id) return undefined;
  const status =
    stringField(nested, ["status", "state"]) ??
    text?.match(/\b(queued|running|succeeded|failed|cancelled|canceled|completed|done)\b/i)?.[1] ??
    "running";
  const run: MulticaRunStatus = { id, status };
  if (issueId) run.issue_id = issueId;
  const runIssue = stringField(nested, ["issue_id", "issueId"]);
  if (runIssue) run.issue_id = runIssue;
  const agent = stringField(nested, ["agent", "assignee", "agent_id", "agentId"]);
  if (agent) run.agent = agent;
  const started = stringField(nested, ["started_at", "startedAt"]);
  if (started) run.started_at = started;
  const ended = stringField(nested, ["ended_at", "endedAt", "completed_at", "completedAt"]);
  if (ended) run.ended_at = ended;
  const error = stringField(nested, ["error", "message"]);
  if (error) run.error = error;
  return run;
}

function extractRunList(json: unknown, issueId: string): MulticaRunStatus[] {
  const runs: MulticaRunStatus[] = [];
  for (const item of asList(json)) {
    const run = extractRunStatus(asRecord(item), undefined, issueId);
    if (run) runs.push(run);
  }
  if (runs.length === 0) {
    const single = extractRunStatus(asRecord(json), undefined, issueId);
    if (single) runs.push(single);
  }
  return runs;
}

export function isActiveRunStatus(status: string): boolean {
  const lower = status.toLowerCase();
  return [
    "queued",
    "pending",
    "dispatched",
    "running",
    "in_progress",
    "waiting",
    "waiting_local_directory",
  ].includes(lower);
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

  parseJsonValue(text: string): unknown {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      const objStart = trimmed.indexOf("{");
      const arrStart = trimmed.indexOf("[");
      const start =
        objStart >= 0 && (arrStart < 0 || objStart < arrStart) ? objStart : arrStart;
      if (start < 0) return undefined;
      const endChar = trimmed[start] === "[" ? "]" : "}";
      const end = trimmed.lastIndexOf(endChar);
      if (end <= start) return undefined;
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
      } catch {
        return undefined;
      }
    }
  }

  async runJsonValue(
    cfg: MulticaConfig,
    args: string[],
    options?: { timeoutMs?: number },
  ): Promise<{ result: ExecResult; json?: unknown }> {
    const withJson = await this.run(cfg, [...args, "--output", "json"], options);
    if (withJson.exitCode === 127 || withJson.exitCode === 124) {
      return { result: withJson };
    }
    if (withJson.exitCode === 0) {
      return {
        result: withJson,
        json: this.parseJsonValue(withJson.stdout) ?? this.parseJsonValue(withJson.stderr),
      };
    }
    if (looksLikeUnknownFlag(withJson)) {
      const without = await this.run(cfg, args, options);
      return {
        result: without,
        json: this.parseJsonValue(without.stdout) ?? this.parseJsonValue(without.stderr),
      };
    }
    return {
      result: withJson,
      json: this.parseJsonValue(withJson.stdout) ?? this.parseJsonValue(withJson.stderr),
    };
  }

  /**
   * Create an Issue via the official CLI, or return the existing Issue for `dedupKey`.
   * Re-running with the same key never creates a duplicate.
   */
  async createIssue(
    cfg: MulticaConfig,
    input: MulticaCreateIssueInput,
  ): Promise<MulticaIssueRef> {
    const existing = await this.findIssueByDedupKey(cfg, input.dedupKey);
    if (existing) return existing;

    const description = ensureDedupMarker(input.description, input.dedupKey);
    const assignee = input.assignee?.trim() || input.agent?.trim();
    const args = ["issue", "create", "--title", input.title];
    if (input.project?.trim()) {
      args.push("--project", input.project.trim());
    }
    if (input.status?.trim()) {
      args.push("--status", input.status.trim());
    }
    if (assignee) {
      args.push("--assignee", assignee);
    }

    const created = await this.withTextFile(description, async (file) => {
      return this.runJson(cfg, [...args, "--description-file", file]);
    });
    if (created.result.exitCode !== 0) {
      throw new AxiError(
        `Multica issue create failed (exit ${created.result.exitCode}): ${clip(combinedOutput(created.result) || "no output")}`,
        "RUNTIME_ERROR",
        ["crew-axi config ui", "multica login"],
      );
    }
    const ref = extractIssueRef(created.json, combinedOutput(created.result));
    if (!ref) {
      throw new AxiError(
        "Multica issue create succeeded but returned no issue id.",
        "RUNTIME_ERROR",
      );
    }
    return ref;
  }

  async findIssueByDedupKey(
    cfg: MulticaConfig,
    dedupKey: string,
  ): Promise<MulticaIssueRef | undefined> {
    const key = dedupKey.trim();
    if (!key) return undefined;
    const search = await this.runJsonValue(cfg, ["issue", "search", key]);
    if (search.result.exitCode !== 0) return undefined;
    const candidates = extractIssueList(search.json);
    for (const candidate of candidates) {
      if (issueMatchesDedup(candidate, key)) return candidate;
      const id = candidate.identifier ?? candidate.id;
      if (!id) continue;
      const full = await this.getIssueStatus(cfg, id).catch(() => undefined);
      if (full && issueMatchesDedup(full.issue, key, full.description)) {
        return full.issue;
      }
    }
    return undefined;
  }

  async commentIssue(cfg: MulticaConfig, issueId: string, body: string): Promise<void> {
    const created = await this.withTextFile(body, async (file) => {
      return this.run(cfg, ["issue", "comment", "add", issueId, "--content-file", file]);
    });
    if (created.exitCode !== 0) {
      throw new AxiError(
        `Multica comment failed on ${issueId} (exit ${created.exitCode}): ${clip(combinedOutput(created) || "no output")}`,
        "RUNTIME_ERROR",
      );
    }
  }

  async assignAndRunIssue(
    cfg: MulticaConfig,
    issueId: string,
    agent: string,
  ): Promise<MulticaRunStatus | undefined> {
    const to = agent.trim();
    if (!to) {
      throw new AxiError("Multica assign requires an agent name", "VALIDATION_ERROR");
    }
    const assigned = await this.runJson(cfg, ["issue", "assign", issueId, "--to", to]);
    if (assigned.result.exitCode !== 0) {
      const rerun = await this.runJson(cfg, ["issue", "rerun", issueId]);
      if (rerun.result.exitCode !== 0) {
        throw new AxiError(
          `Multica assign/run failed on ${issueId}: ${clip(combinedOutput(assigned.result) || combinedOutput(rerun.result))}`,
          "RUNTIME_ERROR",
        );
      }
      return extractRunStatus(rerun.json, combinedOutput(rerun.result), issueId);
    }
    const run = extractRunStatus(assigned.json, combinedOutput(assigned.result), issueId);
    if (run) return run;
    const status = await this.getIssueStatus(cfg, issueId);
    return status.run;
  }

  async getIssueStatus(cfg: MulticaConfig, issueId: string): Promise<MulticaIssueStatus> {
    const got = await this.runJson(cfg, ["issue", "get", issueId]);
    if (got.result.exitCode !== 0) {
      throw new AxiError(
        `Multica issue get failed for ${issueId} (exit ${got.result.exitCode}): ${clip(combinedOutput(got.result) || "no output")}`,
        "RUNTIME_ERROR",
      );
    }
    const issue = extractIssueRef(got.json, combinedOutput(got.result));
    if (!issue) {
      throw new AxiError(`Multica issue get returned no issue for ${issueId}`, "RUNTIME_ERROR");
    }
    const description = extractDescription(got.json, combinedOutput(got.result));
    const comments = await this.listIssueComments(cfg, issueId);
    const runs = await this.listIssueRuns(cfg, issueId);
    return {
      issue,
      run: runs[0],
      description,
      comments,
    };
  }

  async updateIssueStatus(
    cfg: MulticaConfig,
    issueId: string,
    status: string,
  ): Promise<MulticaIssueRef> {
    const updated = await this.runJson(cfg, [
      "issue",
      "status",
      issueId,
      status,
      "--no-start",
    ]);
    if (updated.result.exitCode !== 0) {
      throw new AxiError(
        `Multica issue status failed for ${issueId}: ${clip(combinedOutput(updated.result) || "no output")}`,
        "RUNTIME_ERROR",
      );
    }
    return (
      extractIssueRef(updated.json, combinedOutput(updated.result)) ?? {
        id: issueId,
        status,
      }
    );
  }

  async cancelIssueRun(cfg: MulticaConfig, issueId: string): Promise<void> {
    const runs = await this.listIssueRuns(cfg, issueId, { activeOnly: true });
    const targets = runs.length > 0 ? runs : await this.listIssueRuns(cfg, issueId);
    const active = targets.filter((run) => isActiveRunStatus(run.status));
    for (const run of active) {
      const cancelled = await this.run(cfg, [
        "issue",
        "cancel-task",
        run.id,
        "--issue",
        issueId,
      ]);
      if (cancelled.exitCode !== 0 && cancelled.exitCode !== 124) {
        throw new AxiError(
          `Multica cancel-task failed for ${issueId} run ${run.id}: ${clip(combinedOutput(cancelled) || "no output")}`,
          "RUNTIME_ERROR",
        );
      }
    }
  }

  private async listIssueComments(cfg: MulticaConfig, issueId: string): Promise<string[]> {
    const listed = await this.runJsonValue(cfg, ["issue", "comment", "list", issueId]);
    if (listed.result.exitCode !== 0) return [];
    return extractCommentBodies(listed.json);
  }

  private async listIssueRuns(
    cfg: MulticaConfig,
    issueId: string,
    options?: { activeOnly?: boolean },
  ): Promise<MulticaRunStatus[]> {
    const args = ["issue", "runs", issueId];
    if (options?.activeOnly) args.push("--active");
    const listed = await this.runJsonValue(cfg, args);
    if (listed.result.exitCode !== 0) return [];
    return extractRunList(listed.json, issueId);
  }

  private async withTextFile<T>(text: string, fn: (path: string) => Promise<T>): Promise<T> {
    const dir = mkdtempSync(join(tmpdir(), "crew-axi-multica-"));
    const file = join(dir, "body.md");
    writeFileSync(file, text, "utf8");
    try {
      return await fn(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

export async function testMulticaConnection(
  cfg: MulticaConfig,
  options?: MulticaAdapterOptions,
): Promise<MulticaConnectionResult> {
  return new MulticaAdapter(options).testConnection(cfg);
}
