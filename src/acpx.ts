import { randomBytes } from "node:crypto";
import { defaultExec } from "./exec.js";
import { parseAcpxJsonLine } from "./trace.js";
import type { ExecFn, ExecResult, JobMode, RouteSpec, TraceEvent } from "./types.js";

export const BUILTIN_ACPX_AGENTS = new Set([
  "pi",
  "openclaw",
  "codex",
  "claude",
  "gemini",
  "cursor",
  "copilot",
  "droid",
  "fast-agent",
  "grok-build",
  "iflow",
  "kilocode",
  "kimi",
  "kiro",
  "mux",
  "opencode",
  "pool",
  "qoder",
  "qwen",
  "trae",
  "zeroclaw",
]);

export const DEFAULT_CUSTOM_AGENTS: Record<string, string> = {
  antigravity: "agy acp",
  agy: "agy acp",
};

export interface AcpxRunRequest {
  route: RouteSpec;
  cwd: string;
  mode: JobMode;
  readOnly: boolean;
  timeoutSec: number;
  promptFile?: string;
  promptText?: string;
  sessionName?: string;
  customAgents?: Record<string, string>;
  format?: "quiet" | "json";
  onTraceEvent?: (event: TraceEvent) => void;
}

export interface AcpxClientOptions {
  exec?: ExecFn;
  bin?: string;
  ephemeralSessionName?: () => string;
}

function usesHyphenEffortModel(
  agent: string,
  customAgents?: Record<string, string>,
): boolean {
  if (agent === "antigravity" || agent === "agy") return true;
  const resolved = resolveAgentArgs(agent, customAgents);
  if (resolved.kind === "raw") {
    const bin = resolved.command.trim().split(/\s+/)[0];
    return bin === "agy";
  }
  return false;
}

const HYPHEN_EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh)$/;

export function formatAcpxModelArg(
  route: RouteSpec,
  customAgents?: Record<string, string>,
): string | undefined {
  if (!route.model) return undefined;
  if (usesHyphenEffortModel(route.agent, customAgents)) {
    if (route.effort) {
      return HYPHEN_EFFORT_SUFFIX_RE.test(route.model)
        ? route.model
        : `${route.model}-${route.effort}`;
    }
    if (
      !HYPHEN_EFFORT_SUFFIX_RE.test(route.model) &&
      !/orchestrator/i.test(route.model)
    ) {
      return `${route.model}-medium`;
    }
    return route.model;
  }
  if (route.effort) {
    return `${route.model}[${route.effort}]`;
  }
  return route.model;
}

export function resolveAgentArgs(
  agent: string,
  customAgents?: Record<string, string>,
): { kind: "builtin"; subcommand: string } | { kind: "raw"; command: string } {
  const mergedCustom = { ...DEFAULT_CUSTOM_AGENTS, ...customAgents };
  if (mergedCustom[agent]) {
    return { kind: "raw", command: mergedCustom[agent] };
  }
  if (BUILTIN_ACPX_AGENTS.has(agent)) {
    return { kind: "builtin", subcommand: agent };
  }
  // Treat unknown agent names as raw ACP commands (escape hatch)
  return { kind: "raw", command: agent };
}

export function buildAcpxGlobalArgs(params: {
  route: RouteSpec;
  cwd: string;
  readOnly: boolean;
  timeoutSec: number;
  customAgents?: Record<string, string>;
  format?: "quiet" | "json";
}): { globalArgs: string[]; agentSubcommand?: string } {
  const globalArgs: string[] = [
    "--cwd",
    params.cwd,
    "--format",
    params.format ?? "quiet",
    params.readOnly ? "--approve-reads" : "--approve-all",
    "--non-interactive-permissions",
    "deny",
    "--timeout",
    String(params.timeoutSec),
  ];

  const modelArg = formatAcpxModelArg(params.route, params.customAgents);
  if (modelArg) {
    globalArgs.push("--model", modelArg);
  }

  const resolved = resolveAgentArgs(params.route.agent, params.customAgents);
  if (resolved.kind === "raw") {
    globalArgs.push("--agent", resolved.command);
    return { globalArgs };
  }
  return { globalArgs, agentSubcommand: resolved.subcommand };
}

export function buildAcpxEnsureSessionArgs(req: AcpxRunRequest): string[] {
  const { globalArgs, agentSubcommand } = buildAcpxGlobalArgs({ ...req, format: "quiet" });
  const args = [...globalArgs];
  if (agentSubcommand) args.push(agentSubcommand);
  args.push("sessions", "ensure", "--name", req.sessionName ?? "default");
  return args;
}

export function buildAcpxNewSessionArgs(
  req: AcpxRunRequest,
  sessionName: string,
): string[] {
  const { globalArgs, agentSubcommand } = buildAcpxGlobalArgs({ ...req, format: "quiet" });
  const args = [...globalArgs];
  if (agentSubcommand) args.push(agentSubcommand);
  args.push("sessions", "new", "--name", sessionName);
  return args;
}

export function buildAcpxSetOptionArgs(params: {
  route: RouteSpec;
  cwd: string;
  timeoutSec: number;
  sessionName: string;
  key: string;
  value: string;
  customAgents?: Record<string, string>;
}): string[] {
  const args: string[] = [
    "--cwd",
    params.cwd,
    "--format",
    "quiet",
    "--non-interactive-permissions",
    "deny",
    "--timeout",
    String(params.timeoutSec),
  ];
  const resolved = resolveAgentArgs(params.route.agent, params.customAgents);
  if (resolved.kind === "raw") {
    args.push("--agent", resolved.command);
  } else {
    args.push(resolved.subcommand);
  }
  args.push("set", "-s", params.sessionName, params.key, params.value);
  return args;
}

export function buildAcpxCloseSessionArgs(params: {
  route: RouteSpec;
  cwd: string;
  sessionName: string;
  customAgents?: Record<string, string>;
}): string[] {
  const args: string[] = ["--cwd", params.cwd, "--format", "quiet"];
  const resolved = resolveAgentArgs(params.route.agent, params.customAgents);
  if (resolved.kind === "raw") {
    args.push("--agent", resolved.command);
  } else {
    args.push(resolved.subcommand);
  }
  args.push("sessions", "close", params.sessionName);
  return args;
}

export function buildAcpxPromptArgs(req: AcpxRunRequest): string[] {
  const { globalArgs, agentSubcommand } = buildAcpxGlobalArgs(req);
  const args = [...globalArgs];
  if (agentSubcommand) args.push(agentSubcommand);

  if (req.mode === "session") {
    args.push("-s", req.sessionName ?? "default");
  } else {
    args.push("exec");
  }

  if (req.promptFile) {
    args.push("-f", req.promptFile);
  } else if (req.promptText !== undefined) {
    args.push(req.promptText);
  }
  return args;
}

export function buildAcpxCancelArgs(params: {
  route: RouteSpec;
  cwd: string;
  sessionName: string;
  customAgents?: Record<string, string>;
}): string[] {
  // acpx [globalFlags] [agent] cancel -s <session>
  // Custom --agent is a global flag and must precede the cancel subcommand.
  const args: string[] = ["--cwd", params.cwd];
  const resolved = resolveAgentArgs(params.route.agent, params.customAgents);
  if (resolved.kind === "raw") {
    args.push("--agent", resolved.command);
  } else {
    args.push(resolved.subcommand);
  }
  args.push("cancel", "-s", params.sessionName);
  return args;
}

export interface AcpxSteerRequest {
  route: RouteSpec;
  cwd: string;
  readOnly: boolean;
  timeoutSec: number;
  sessionName: string;
  promptFile?: string;
  promptText?: string;
  interrupt?: boolean;
  customAgents?: Record<string, string>;
}

export function buildAcpxSteerPromptArgs(
  req: AcpxSteerRequest,
  options?: { noWait?: boolean },
): string[] {
  // acpx [globalFlags] [agent] prompt -s <name> [--no-wait] -f <file>
  const { globalArgs, agentSubcommand } = buildAcpxGlobalArgs({
    route: req.route,
    cwd: req.cwd,
    readOnly: req.readOnly,
    timeoutSec: req.timeoutSec,
    customAgents: req.customAgents,
  });
  const args = [...globalArgs];
  if (agentSubcommand) args.push(agentSubcommand);
  args.push("prompt", "-s", req.sessionName);
  const noWait = options?.noWait ?? !req.interrupt;
  if (noWait) args.push("--no-wait");
  if (req.promptFile) {
    args.push("-f", req.promptFile);
  } else if (req.promptText !== undefined) {
    args.push(req.promptText);
  }
  return args;
}

export class AcpxClient {
  private readonly exec: ExecFn;
  private readonly bin: string;
  private readonly ephemeralSessionName: () => string;

  constructor(options?: AcpxClientOptions) {
    this.exec = options?.exec ?? defaultExec;
    this.bin = options?.bin ?? "acpx";
    this.ephemeralSessionName =
      options?.ephemeralSessionName ??
      (() => `crew-exec-${randomBytes(4).toString("hex")}`);
  }

  async version(): Promise<{ installed: boolean; version?: string; error?: string }> {
    const res = await this.exec(this.bin, ["--version"]);
    if (res.exitCode !== 0) {
      return {
        installed: false,
        error: res.stderr.trim() || "acpx binary not found",
      };
    }
    return { installed: true, version: res.stdout.trim() };
  }

  private async applySessionOptions(
    req: AcpxRunRequest,
    sessionName: string,
    optionEntries: Array<[string, string]>,
    timeoutMs: number,
  ): Promise<ExecResult | null> {
    for (const [key, value] of optionEntries) {
      const setArgs = buildAcpxSetOptionArgs({
        route: req.route,
        cwd: req.cwd,
        timeoutSec: req.timeoutSec,
        sessionName,
        key,
        value,
        customAgents: req.customAgents,
      });
      const setRes = await this.exec(this.bin, setArgs, {
        cwd: req.cwd,
        timeoutMs,
      });
      if (setRes.exitCode !== 0) {
        return setRes;
      }
    }
    return null;
  }

  private async runPrompt(
    req: AcpxRunRequest,
    timeoutMs: number,
  ): Promise<ExecResult> {
    if (!req.onTraceEvent) {
      const promptArgs = buildAcpxPromptArgs(req);
      return this.exec(this.bin, promptArgs, {
        cwd: req.cwd,
        timeoutMs,
      });
    }

    const onTraceEvent = req.onTraceEvent;
    let assistantText = "";
    let thoughtBuf = "";
    let lastThoughtFlush = 0;
    let lastMsgFlush = 0;
    let sawJson = false;

    const flushThought = (force = false) => {
      if (!thoughtBuf) return;
      const now = Date.now();
      if (!force && now - lastThoughtFlush < 400) return;
      onTraceEvent({ ts: new Date(now).toISOString(), kind: "thought", text: thoughtBuf.slice(-500) });
      lastThoughtFlush = now;
    };

    const flushMessage = (force = false) => {
      if (!assistantText) return;
      const now = Date.now();
      if (!force && now - lastMsgFlush < 400) return;
      onTraceEvent({ ts: new Date(now).toISOString(), kind: "message", text: assistantText });
      lastMsgFlush = now;
    };

    const promptArgs = buildAcpxPromptArgs({ ...req, format: req.format ?? "json" });
    const res = await this.exec(this.bin, promptArgs, {
      cwd: req.cwd,
      timeoutMs,
      onStdoutLine: (line) => {
        const parsed = parseAcpxJsonLine(line);
        if (!parsed) return;
        sawJson = true;
        if (parsed.thoughtChunk !== undefined) {
          thoughtBuf += parsed.thoughtChunk;
          flushThought(false);
        } else if (parsed.messageChunk !== undefined) {
          flushThought(true);
          assistantText += parsed.messageChunk;
          flushMessage(false);
        } else if (parsed.event) {
          flushThought(true);
          onTraceEvent(parsed.event);
        }
      },
    });

    flushThought(true);
    flushMessage(true);

    if (sawJson && assistantText.length > 0) {
      return { ...res, stdout: assistantText };
    }
    return res;
  }

  async run(req: AcpxRunRequest): Promise<ExecResult> {
    const timeoutMs = (req.timeoutSec + 30) * 1000;
    const optionEntries = Object.entries(req.route.options ?? {});

    if (req.mode === "session") {
      const sessionName = req.sessionName ?? "default";
      const ensureArgs = buildAcpxEnsureSessionArgs({ ...req, sessionName });
      const ensureRes = await this.exec(this.bin, ensureArgs, {
        cwd: req.cwd,
        timeoutMs,
      });
      if (ensureRes.exitCode !== 0) {
        return ensureRes;
      }

      if (optionEntries.length > 0) {
        const failed = await this.applySessionOptions(
          req,
          sessionName,
          optionEntries,
          timeoutMs,
        );
        if (failed) return failed;
      }

      return this.runPrompt({ ...req, sessionName }, timeoutMs);
    }

    if (optionEntries.length === 0) {
      return this.runPrompt(req, timeoutMs);
    }

    // acpx exec has no CLI flag for ACP session/set_config_option; use an
    // ephemeral named session so `acpx [agent] set -s <name> <key> <value>`
    // applies every route option before running the prompt, then close it.
    const ephemeralName = this.ephemeralSessionName();
    const newArgs = buildAcpxNewSessionArgs(req, ephemeralName);
    const newRes = await this.exec(this.bin, newArgs, {
      cwd: req.cwd,
      timeoutMs,
    });
    if (newRes.exitCode !== 0) {
      return newRes;
    }

    try {
      const failed = await this.applySessionOptions(
        req,
        ephemeralName,
        optionEntries,
        timeoutMs,
      );
      if (failed) return failed;

      return await this.runPrompt(
        {
          ...req,
          mode: "session",
          sessionName: ephemeralName,
        },
        timeoutMs,
      );
    } finally {
      const closeArgs = buildAcpxCloseSessionArgs({
        route: req.route,
        cwd: req.cwd,
        sessionName: ephemeralName,
        customAgents: req.customAgents,
      });
      await this.exec(this.bin, closeArgs, {
        cwd: req.cwd,
        timeoutMs: 15_000,
      }).catch(() => {});
    }
  }

  async cancelSession(params: {
    route: RouteSpec;
    cwd: string;
    sessionName: string;
    customAgents?: Record<string, string>;
  }): Promise<ExecResult> {
    const args = buildAcpxCancelArgs(params);
    return this.exec(this.bin, args, { cwd: params.cwd, timeoutMs: 15_000 });
  }

  async cancel(params: {
    route: RouteSpec;
    cwd: string;
    sessionName: string;
    customAgents?: Record<string, string>;
  }): Promise<ExecResult> {
    return this.cancelSession(params);
  }

  async steerSession(req: AcpxSteerRequest): Promise<ExecResult> {
    const timeoutMs = (req.timeoutSec + 30) * 1000;
    if (req.interrupt) {
      await this.cancelSession({
        route: req.route,
        cwd: req.cwd,
        sessionName: req.sessionName,
        customAgents: req.customAgents,
      });
    }
    const promptArgs = buildAcpxSteerPromptArgs(req, {
      noWait: !req.interrupt,
    });
    return this.exec(this.bin, promptArgs, {
      cwd: req.cwd,
      timeoutMs,
    });
  }
}
