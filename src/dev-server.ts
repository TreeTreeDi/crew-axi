import { spawn, execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { DEFAULT_DEV_TTL_MINUTES } from "./config.js";
import {
  findDeliveryRoot,
  isValidDevUrl,
  resolveDeliveryVersion,
  tryReadDeliveryRecord,
} from "./delivery.js";
import type { JobStore } from "./store.js";
import type { DevLifecycleStatus, JobRecord } from "./types.js";

export const DEV_PROBE_TIMEOUT_MS = 1500;
export const DEV_STOP_GRACE_MS = 1500;

export const DEV_LIFECYCLE_STATUSES = [
  "starting",
  "ready",
  "idle_stopped",
  "stopped",
  "failed",
] as const satisfies readonly DevLifecycleStatus[];

export interface DevServerRecord {
  pid: number;
  pgid: number;
  url: string;
  cwd: string;
  started_at: string;
  ttl_minutes: number;
  command?: string[];
  stopped_at?: string;
  status?: DevLifecycleStatus;
  port?: number;
  error?: string;
  init_ran?: boolean;
}

export interface SpawnDetachedResult {
  pid: number;
  pgid: number;
}

export interface SpawnDetachedOptions {
  cwd: string;
  logPath: string;
  env?: NodeJS.ProcessEnv;
}

export interface StartDetachedDevServerOptions {
  store: JobStore;
  jobId: string;
  command: string;
  args?: string[];
  cwd: string;
  url: string;
  ttlMinutes?: number;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  status?: DevLifecycleStatus;
  port?: number;
  init_ran?: boolean;
}

export interface DevServerProbe {
  alive: boolean;
  pid_alive?: boolean;
  http_ok?: boolean;
}

export interface StopDevServerResult {
  tracked: boolean;
  stopped: boolean;
  dev_pid?: number;
  pgid?: number;
  dev_url?: string;
  reason?: string;
}

export interface CleanupExpiredResult {
  scanned: number;
  stopped: string[];
  skipped: string[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * True when the pid exists. `EPERM` means the process is alive but we cannot
 * signal it. Never throws.
 */
export function isPidAlive(pid: number): boolean {
  if (!isPositiveInt(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function isProcessGroupAlive(pgid: number): boolean {
  if (!isPositiveInt(pgid)) return false;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Best-effort live PGID lookup so we refuse to signal a recycled PID.
 */
export function readPgid(pid: number): number | undefined {
  if (!isPositiveInt(pid)) return undefined;
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen < 0) return undefined;
      const rest = stat.slice(closeParen + 1).trim().split(/\s+/);
      const pgrp = Number.parseInt(rest[2] ?? "", 10);
      return isPositiveInt(pgrp) ? pgrp : undefined;
    } catch {
      return undefined;
    }
  }
  try {
    const out = execFileSync("ps", ["-p", String(pid), "-o", "pgid="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const pgrp = Number.parseInt(out.trim(), 10);
    return isPositiveInt(pgrp) ? pgrp : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Confirm the live process still belongs to the tracked process group.
 * A confirmed mismatch is treated as PID reuse. If PGID cannot be read,
 * return true when the pid is alive — callers must still only signal `-pgid`.
 */
export function processMatchesTrackedGroup(pid: number, pgid: number): boolean {
  if (!isPidAlive(pid)) return false;
  const live = readPgid(pid);
  if (live === undefined) return true;
  return live === pgid;
}

export function parseDevServerRecord(raw: unknown): DevServerRecord | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  if (!isPositiveInt(row.pid) || !isPositiveInt(row.pgid)) return undefined;
  if (typeof row.url !== "string" || !isValidDevUrl(row.url.trim())) return undefined;
  if (typeof row.cwd !== "string" || !row.cwd.trim()) return undefined;
  if (typeof row.started_at !== "string" || !row.started_at.trim()) return undefined;
  if (!isPositiveInt(row.ttl_minutes)) return undefined;
  const record: DevServerRecord = {
    pid: row.pid,
    pgid: row.pgid,
    url: row.url.trim(),
    cwd: row.cwd.trim(),
    started_at: row.started_at.trim(),
    ttl_minutes: row.ttl_minutes,
  };
  if (Array.isArray(row.command) && row.command.every((item) => typeof item === "string")) {
    record.command = row.command as string[];
  }
  if (typeof row.stopped_at === "string" && row.stopped_at.trim()) {
    record.stopped_at = row.stopped_at.trim();
  }
  if (
    typeof row.status === "string" &&
    (DEV_LIFECYCLE_STATUSES as readonly string[]).includes(row.status)
  ) {
    record.status = row.status as DevLifecycleStatus;
  } else if (record.stopped_at) {
    record.status = "stopped";
  }
  if (isPositiveInt(row.port) && row.port <= 65535) {
    record.port = row.port;
  }
  if (typeof row.error === "string" && row.error.trim()) {
    record.error = row.error.trim();
  }
  if (row.init_ran === true) record.init_ran = true;
  return record;
}

export function readDevServerRecord(store: JobStore, jobId: string): DevServerRecord | undefined {
  const path = store.devServerPath(jobId);
  if (!existsSync(path)) return undefined;
  try {
    return parseDevServerRecord(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return undefined;
  }
}

export function writeDevServerRecord(store: JobStore, jobId: string, record: DevServerRecord): string {
  const path = store.devServerPath(jobId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return path;
}

export function listTrackedDevServerJobIds(store: JobStore): string[] {
  if (!existsSync(store.jobsDir)) return [];
  const ids: string[] = [];
  for (const name of readdirSync(store.jobsDir)) {
    if (name.endsWith(".json")) continue;
    if (existsSync(join(store.jobsDir, name, "dev-server.json"))) {
      ids.push(name);
    }
  }
  return ids.sort();
}

/**
 * Spawn a child in its own process group with stdio redirected to `logPath`.
 * The child is `unref()`'d so it survives after the parent (acpx / pueue worker) exits.
 */
export function spawnDetachedProcess(
  command: string,
  args: string[],
  options: SpawnDetachedOptions,
): SpawnDetachedResult {
  mkdirSync(dirname(options.logPath), { recursive: true });
  const fd = openSync(options.logPath, "a");
  try {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: ["ignore", fd, fd],
    });
    child.unref();
    const pid = child.pid;
    if (pid === undefined) {
      throw new AxiError(`Failed to spawn detached process: ${command}`, "RUNTIME_ERROR");
    }
    return { pid, pgid: pid };
  } finally {
    try {
      closeSync(fd);
    } catch {
      // fd already closed
    }
  }
}

export function startDetachedDevServer(options: StartDetachedDevServerOptions): DevServerRecord {
  const url = options.url.trim();
  if (!isValidDevUrl(url)) {
    throw new AxiError(
      `Invalid --url "${options.url}": expected an http(s) localhost/dev URL`,
      "VALIDATION_ERROR",
      ["crew-axi dev-start c-1 --url http://localhost:5173 -- npm run dev"],
    );
  }

  const existing = readDevServerRecord(options.store, options.jobId);
  if (existing && !existing.stopped_at && processMatchesTrackedGroup(existing.pid, existing.pgid)) {
    throw new AxiError(
      `A tracked dev server is already running for job "${options.jobId}" (pid ${existing.pid})`,
      "VALIDATION_ERROR",
      [`crew-axi dev-stop ${options.jobId}`],
    );
  }

  const args = options.args ?? [];
  const cwd = resolve(options.cwd);
  const spawned = spawnDetachedProcess(options.command, args, {
    cwd,
    logPath: options.store.devLogPath(options.jobId),
    env: options.env,
  });
  const now = options.now ?? (() => new Date());
  const record: DevServerRecord = {
    pid: spawned.pid,
    pgid: spawned.pgid,
    url,
    cwd,
    started_at: now().toISOString(),
    ttl_minutes: options.ttlMinutes ?? DEFAULT_DEV_TTL_MINUTES,
    command: [options.command, ...args],
    status: options.status ?? "starting",
  };
  if (options.port !== undefined) record.port = options.port;
  if (options.init_ran) record.init_ran = true;
  writeDevServerRecord(options.store, options.jobId, record);
  return record;
}

async function probeHttp(url: string, timeoutMs: number): Promise<boolean> {
  const attempt = async (method: "HEAD" | "GET"): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      await fetch(url, {
        method,
        signal: controller.signal,
        redirect: "manual",
      });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
  if (await attempt("HEAD")) return true;
  return attempt("GET");
}

/**
 * Process liveness (`kill(pid, 0)`) plus optional HTTP readiness.
 * HTTP uses HEAD then GET, each with a short abort timeout — never hangs.
 */
export async function probeDevServer(options: {
  pid?: number;
  pgid?: number;
  url?: string;
  timeoutMs?: number;
}): Promise<DevServerProbe> {
  const timeoutMs = options.timeoutMs ?? DEV_PROBE_TIMEOUT_MS;
  const out: DevServerProbe = { alive: false };

  if (options.pid !== undefined) {
    const pidAlive = isPidAlive(options.pid);
    out.pid_alive =
      options.pgid !== undefined ? processMatchesTrackedGroup(options.pid, options.pgid) : pidAlive;
  }

  if (options.url) {
    out.http_ok = await probeHttp(options.url, timeoutMs);
  }

  const pidOk = options.pid === undefined ? true : Boolean(out.pid_alive);
  const httpOk = options.url === undefined ? true : Boolean(out.http_ok);
  out.alive = pidOk && httpOk;
  return out;
}

export async function collectDevLiveness(
  job: JobRecord,
  store: JobStore,
  extras?: { dev_url?: string; dev_pid?: number },
): Promise<{ dev_url?: string; dev_pid?: number; dev_alive?: boolean }> {
  const root = findDeliveryRoot(job, store) ?? job;
  const tracked = readDevServerRecord(store, root.id);
  const version = resolveDeliveryVersion(store, root);
  const delivery = version ? tryReadDeliveryRecord(store, root.id, version) : undefined;

  const url = tracked?.url ?? extras?.dev_url ?? delivery?.dev_url;
  const pid = tracked?.pid ?? extras?.dev_pid ?? delivery?.dev_pid;
  const pgid = tracked?.pgid;

  if (!url && pid === undefined) return {};

  const probe = await probeDevServer({
    pid,
    pgid,
    url,
  });
  const out: { dev_url?: string; dev_pid?: number; dev_alive?: boolean } = {
    dev_alive: probe.alive,
  };
  if (url) out.dev_url = url;
  if (pid !== undefined) out.dev_pid = pid;
  return out;
}

function signalProcessGroup(pgid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop a process group that crew-axi itself tracked.
 * SIGTERM, then SIGKILL after `graceMs`. Never signals an unconfirmed PID.
 * Does not run git, and does not touch unrelated PIDs.
 */
export async function stopTrackedProcessGroup(
  pid: number,
  pgid: number,
  options?: { graceMs?: number },
): Promise<boolean> {
  if (!isPidAlive(pid) && !isProcessGroupAlive(pgid)) {
    return true;
  }
  const livePgid = isPidAlive(pid) ? readPgid(pid) : undefined;
  if (livePgid !== undefined && livePgid !== pgid) {
    return false;
  }

  signalProcessGroup(pgid, "SIGTERM");
  const graceMs = options?.graceMs ?? DEV_STOP_GRACE_MS;
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid) && !isProcessGroupAlive(pgid)) return true;
    await sleep(Math.min(40, Math.max(10, deadline - Date.now())));
  }

  const liveAfter = isPidAlive(pid) ? readPgid(pid) : undefined;
  if (liveAfter !== undefined && liveAfter !== pgid) {
    return false;
  }
  if (isPidAlive(pid) || isProcessGroupAlive(pgid)) {
    signalProcessGroup(pgid, "SIGKILL");
    await sleep(40);
  }
  return !isPidAlive(pid) && !isProcessGroupAlive(pgid);
}

export function isDevServerExpired(
  record: DevServerRecord,
  now: Date = new Date(),
): boolean {
  if (record.stopped_at) return false;
  const started = Date.parse(record.started_at);
  if (!Number.isFinite(started)) return false;
  return now.getTime() >= started + record.ttl_minutes * 60_000;
}

/**
 * Resolve the tracked preview for an SOP job.
 * Tracking source of truth is `dev-server.json`. `delivery.json` `dev_pid` is
 * accepted only when it matches that record — never as a standalone kill target.
 */
export function resolveTrackedDevServer(
  job: JobRecord,
  store: JobStore,
): {
  root: JobRecord;
  record?: DevServerRecord;
  deliveryPid?: number;
  deliveryUrl?: string;
  tracked: boolean;
} {
  const root = findDeliveryRoot(job, store) ?? job;
  const record = readDevServerRecord(store, root.id);
  const version = resolveDeliveryVersion(store, root);
  const delivery = version ? tryReadDeliveryRecord(store, root.id, version) : undefined;
  const deliveryPid =
    typeof delivery?.dev_pid === "number" && isPositiveInt(delivery.dev_pid)
      ? delivery.dev_pid
      : undefined;
  const deliveryUrl = delivery?.dev_url;

  if (!record || record.stopped_at) {
    return { root, record, deliveryPid, deliveryUrl, tracked: false };
  }
  return { root, record, deliveryPid, deliveryUrl, tracked: true };
}

export async function stopDevServerRecord(
  store: JobStore,
  jobId: string,
  record: DevServerRecord,
  options?: {
    now?: () => Date;
    graceMs?: number;
    status?: Extract<DevLifecycleStatus, "stopped" | "idle_stopped" | "failed">;
    error?: string;
  },
): Promise<boolean> {
  const stopped = await stopTrackedProcessGroup(record.pid, record.pgid, {
    graceMs: options?.graceMs,
  });
  const now = options?.now ?? (() => new Date());
  const next: DevServerRecord = {
    ...record,
    stopped_at: now().toISOString(),
    status: options?.status ?? "stopped",
  };
  if (options?.error) next.error = options.error;
  writeDevServerRecord(store, jobId, next);
  return stopped || !isPidAlive(record.pid);
}

/**
 * Slice 5 hook replacement: stop the tracked preview on accept.
 * Only the PID/PGID in `dev-server.json` is signaled, and only when
 * `delivery.json` either omits `dev_pid` or it matches that record.
 */
export async function stopTrackedDevServerForJob(
  job: JobRecord,
  store: JobStore,
  options?: { now?: () => Date; graceMs?: number; requireDeliveryMatch?: boolean },
): Promise<StopDevServerResult> {
  const requireDeliveryMatch = options?.requireDeliveryMatch !== false;
  const resolved = resolveTrackedDevServer(job, store);
  const { record } = resolved;
  const result: StopDevServerResult = {
    tracked: resolved.tracked,
    stopped: false,
  };
  if (record) {
    result.dev_pid = record.pid;
    result.pgid = record.pgid;
    result.dev_url = record.url;
  }
  if (result.dev_url === undefined && resolved.deliveryUrl) {
    result.dev_url = resolved.deliveryUrl;
  }
  if (result.dev_pid === undefined && resolved.deliveryPid !== undefined) {
    result.dev_pid = resolved.deliveryPid;
  }

  if (!resolved.tracked || !record) {
    result.reason = "not_tracked";
    return result;
  }
  if (
    requireDeliveryMatch &&
    resolved.deliveryPid !== undefined &&
    resolved.deliveryPid !== record.pid
  ) {
    result.tracked = false;
    result.reason = "pid_mismatch";
    return result;
  }

  result.stopped = await stopDevServerRecord(store, resolved.root.id, record, options);
  return result;
}

/**
 * Idle TTL cleanup. Stops expired *tracked* previews only.
 * Never runs git, never discards working-tree changes, never kills untracked PIDs.
 */
export async function cleanupExpiredDevServers(
  store: JobStore,
  options?: { now?: () => Date; graceMs?: number; jobIds?: string[] },
): Promise<CleanupExpiredResult> {
  const now = options?.now ?? (() => new Date());
  const ids = options?.jobIds ?? listTrackedDevServerJobIds(store);
  const stopped: string[] = [];
  const skipped: string[] = [];
  for (const jobId of ids) {
    const record = readDevServerRecord(store, jobId);
    if (!record || record.stopped_at) {
      skipped.push(jobId);
      continue;
    }
    if (!isDevServerExpired(record, now())) {
      skipped.push(jobId);
      continue;
    }
    const ok = await stopDevServerRecord(store, jobId, record, {
      now,
      graceMs: options?.graceMs,
      status: "idle_stopped",
    });
    if (ok) stopped.push(jobId);
    else skipped.push(jobId);
  }
  return { scanned: ids.length, stopped, skipped };
}

/**
 * Slice 5 compatibility helper: expose `dev_pid` / `dev_url` from the tracking
 * file (preferred) or the latest delivery record.
 */
export function peekAcceptedDevServer(
  job: JobRecord,
  store: JobStore,
): { dev_pid?: number; dev_url?: string; pgid?: number; tracked: boolean } {
  const resolved = resolveTrackedDevServer(job, store);
  const out: { dev_pid?: number; dev_url?: string; pgid?: number; tracked: boolean } = {
    tracked: resolved.tracked,
  };
  if (resolved.record) {
    out.dev_pid = resolved.record.pid;
    out.pgid = resolved.record.pgid;
    out.dev_url = resolved.record.url;
  } else if (resolved.deliveryPid !== undefined) {
    out.dev_pid = resolved.deliveryPid;
  }
  return out;
}
