import { AxiError } from "axi-sdk-js";
import { defaultExec } from "./exec.js";
import type { ExecFn, NormalizedJobStatus } from "./types.js";

export interface PueueGroupInfo {
  status: string;
  parallel_tasks: number;
}

export interface PueueTask {
  id: number;
  command: string;
  path: string;
  group: string;
  label?: string | null;
  status: unknown;
}

export interface PueueStatusResponse {
  tasks: Record<string, PueueTask>;
  groups: Record<string, PueueGroupInfo>;
}

export interface PueueLogEntry {
  task: PueueTask;
  output: string;
}

export interface PueueClientOptions {
  exec?: ExecFn;
  bin?: string;
}

export function normalizePueueStatus(rawStatus: unknown): NormalizedJobStatus {
  if (typeof rawStatus === "string") {
    const lower = rawStatus.toLowerCase();
    if (lower === "queued" || lower === "stashed" || lower === "locked" || lower === "paused") {
      return "queued";
    }
    if (lower === "running") return "running";
    if (lower === "done") return "done";
    return "queued";
  }

  if (rawStatus && typeof rawStatus === "object") {
    const obj = rawStatus as Record<string, unknown>;
    if ("Running" in obj) return "running";
    if ("Queued" in obj || "Stashed" in obj || "Paused" in obj || "Locked" in obj) {
      return "queued";
    }
    if ("Done" in obj) {
      const done = obj.Done;
      if (done === "Success") return "done";
      if (done === "Killed") return "killed";
      if (done && typeof done === "object") {
        const result = (done as Record<string, unknown>).result;
        if (result === "Success") return "done";
        if (result === "Killed") return "killed";
        return "failed";
      }
      return "failed";
    }
  }
  return "queued";
}

export function isTerminalStatus(status: NormalizedJobStatus): boolean {
  return status === "done" || status === "failed" || status === "killed";
}

export class PueueClient {
  private readonly exec: ExecFn;
  private readonly bin: string;

  constructor(options?: PueueClientOptions) {
    this.exec = options?.exec ?? defaultExec;
    this.bin = options?.bin ?? "pueue";
  }

  private async run(args: string[], timeoutMs?: number) {
    return this.exec(this.bin, args, timeoutMs ? { timeoutMs } : undefined);
  }

  async version(): Promise<{ installed: boolean; version?: string; error?: string }> {
    const res = await this.run(["--version"]);
    if (res.exitCode !== 0) {
      return {
        installed: false,
        error: res.stderr.trim() || "pueue binary not found",
      };
    }
    return { installed: true, version: res.stdout.trim() };
  }

  async status(): Promise<PueueStatusResponse> {
    const res = await this.run(["status", "--json"]);
    if (res.exitCode !== 0) {
      throw new AxiError(
        `Pueue daemon is not reachable: ${res.stderr.trim() || "failed to connect"}`,
        "PUEUE_UNAVAILABLE",
        [
          "brew services start pueue  # macOS",
          "pueued -d                  # Linux / manual",
          "crew-axi doctor",
        ],
      );
    }
    try {
      return JSON.parse(res.stdout) as PueueStatusResponse;
    } catch (err) {
      throw new AxiError(
        `Failed to parse pueue status JSON: ${(err as Error).message}`,
        "PUEUE_PARSE_ERROR",
      );
    }
  }

  async ensureGroup(group: string, parallel: number): Promise<void> {
    const current = await this.status();
    if (!current.groups[group]) {
      const addRes = await this.run(["group", "add", group, "-p", String(parallel)]);
      if (addRes.exitCode !== 0) {
        throw new AxiError(
          `Failed to create pueue group "${group}": ${addRes.stderr.trim()}`,
          "PUEUE_ERROR",
        );
      }
      return;
    }
    if (current.groups[group].parallel_tasks !== parallel) {
      await this.setParallel(group, parallel);
    }
  }

  async setParallel(group: string, parallel: number): Promise<void> {
    const res = await this.run(["parallel", "-g", group, String(parallel)]);
    if (res.exitCode !== 0) {
      throw new AxiError(
        `Failed to set parallel=${parallel} for group "${group}": ${res.stderr.trim()}`,
        "PUEUE_ERROR",
      );
    }
  }

  async add(params: {
    group: string;
    cwd: string;
    label: string;
    command: string[];
  }): Promise<number> {
    const args = [
      "add",
      "-g",
      params.group,
      "-w",
      params.cwd,
      "-l",
      params.label,
      "-p",
      "--escape",
      "--",
      ...params.command,
    ];
    const res = await this.run(args);
    if (res.exitCode !== 0) {
      throw new AxiError(
        `Failed to enqueue task in pueue: ${res.stderr.trim()}`,
        "PUEUE_ERROR",
        ["crew-axi doctor"],
      );
    }
    const id = Number.parseInt(res.stdout.trim(), 10);
    if (!Number.isInteger(id)) {
      throw new AxiError(
        `Unexpected pueue task id output: "${res.stdout.trim()}"`,
        "PUEUE_ERROR",
      );
    }
    return id;
  }

  async wait(taskIds: number[], timeoutSec?: number): Promise<void> {
    if (taskIds.length === 0) return;
    const args = ["wait", "-q", ...taskIds.map(String)];
    const res = await this.run(args, timeoutSec ? timeoutSec * 1000 : undefined);
    if (res.exitCode === 124) {
      throw new AxiError(
        `Timed out after ${timeoutSec}s waiting for tasks: ${taskIds.join(", ")}`,
        "TIMEOUT",
        ["crew-axi", "crew-axi wait " + taskIds.join(" ")],
      );
    }
    if (res.exitCode !== 0) {
      throw new AxiError(
        `pueue wait failed: ${res.stderr.trim()}`,
        "PUEUE_ERROR",
      );
    }
  }

  async log(taskId: number, full = false): Promise<string> {
    const args = ["log", "--json"];
    if (full) args.push("--full");
    args.push(String(taskId));
    const res = await this.run(args);
    if (res.exitCode !== 0) {
      throw new AxiError(
        `Failed to read pueue log for task ${taskId}: ${res.stderr.trim()}`,
        "PUEUE_ERROR",
      );
    }
    try {
      const parsed = JSON.parse(res.stdout) as Record<string, PueueLogEntry>;
      const entry = parsed[String(taskId)];
      return entry?.output ?? "";
    } catch {
      return res.stdout;
    }
  }

  async kill(taskIds: number[]): Promise<void> {
    if (taskIds.length === 0) return;
    const res = await this.run(["kill", ...taskIds.map(String)]);
    if (res.exitCode !== 0) {
      throw new AxiError(
        `Failed to kill pueue tasks ${taskIds.join(", ")}: ${res.stderr.trim()}`,
        "PUEUE_ERROR",
      );
    }
  }
}
