import { createServer } from "node:net";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { AxiError } from "axi-sdk-js";
import { DEFAULT_DEV_TTL_MINUTES } from "./config.js";
import { findDeliveryRoot, isValidDevUrl } from "./delivery.js";
import {
  isPidAlive,
  listTrackedDevServerJobIds,
  probeDevServer,
  processMatchesTrackedGroup,
  readDevServerRecord,
  cleanupExpiredDevServers,
  startDetachedDevServer,
  stopDevServerRecord,
  writeDevServerRecord,
  type DevServerRecord,
} from "./dev-server.js";
import { defaultExec } from "./exec.js";
import type { JobStore } from "./store.js";
import type {
  DevCleanupPolicy,
  DevLifecycleStatus,
  JobRecord,
} from "./types.js";

export const DEFAULT_READINESS_PATH = "/";
export const DEFAULT_READINESS_TIMEOUT_MS = 30_000;
export const DEFAULT_PREVIEW_URL_TEMPLATE = "http://127.0.0.1:${PORT}";
export const DEFAULT_CLEANUP_POLICY: DevCleanupPolicy = "stop_on_accept";
export const DEV_LOG_TAIL_BYTES = 8192;
export const DEV_READY_POLL_MS = 200;
export const DEV_HTTP_PROBE_MS = 1500;

const CLEANUP_POLICIES = new Set<DevCleanupPolicy>([
  "stop_on_accept",
  "idle_ttl",
  "manual",
]);

const reservedPorts = new Set<number>();
let allocateChain: Promise<unknown> = Promise.resolve();

function enqueueExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = allocateChain.then(fn, fn);
  allocateChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export interface ResolvedProjectEnv {
  project_root: string;
  cwd: string;
  init_cmd?: string;
  dev_cmd?: string;
  port_range?: [number, number];
  preview_url: string;
  readiness_path: string;
  readiness_timeout_ms: number;
  idle_ttl_minutes: number;
  cleanup_policy: DevCleanupPolicy;
  source: {
    env_file?: string;
    global_file?: string;
    package_json?: string;
    fallback: "env.yaml" | "projects.yaml" | "package.json" | "defaults";
  };
}

export interface ResolveProjectEnvOptions {
  cwd?: string;
  homeDir?: string;
  globalProjectsPath?: string;
}

export interface AllocateFreePortOptions {
  range?: [number, number];
  host?: string;
  exclude?: Iterable<number>;
}

export interface WaitForDevReadyOptions {
  url: string;
  pid?: number;
  pgid?: number;
  timeoutMs?: number;
  intervalMs?: number;
  probeTimeoutMs?: number;
}

export type WaitForDevReadyResult =
  | { ok: true; status: number }
  | {
      ok: false;
      reason: "timeout" | "exited";
      last_status?: number;
    };

export interface StartProjectDevEnvOptions {
  cwd?: string;
  homeDir?: string;
  now?: () => Date;
  skipInit?: boolean;
  reuseIfAlive?: boolean;
  ttlMinutes?: number;
  envConfig?: ResolvedProjectEnv;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
}

export type StartProjectDevEnvResult =
  | {
      ok: true;
      record: DevServerRecord;
      url: string;
      port: number;
      reused: boolean;
      init_ran: boolean;
    }
  | {
      ok: false;
      error: string;
      reason: "exited" | "timeout" | "init_failed" | "no_command";
      log_tail?: string;
      status: "failed";
    };

export interface DevStatusPayload {
  id: string;
  status: DevLifecycleStatus;
  dev_alive: boolean;
  url?: string;
  pid?: number;
  pgid?: number;
  port?: number;
  log_tail?: string;
  restartable: boolean;
  error?: string;
}

function canonicalPath(input: string): string {
  const resolved = resolve(input);
  if (!existsSync(resolved)) return resolved;
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function portFromUrl(raw: string): number | undefined {
  try {
    const url = new URL(raw);
    if (url.port) {
      const n = Number.parseInt(url.port, 10);
      return n > 0 && n <= 65535 ? n : undefined;
    }
    if (url.protocol === "http:") return 80;
    if (url.protocol === "https:") return 443;
    return undefined;
  } catch {
    return undefined;
  }
}

export function applyPortTemplate(template: string, port: number): string {
  return template.replaceAll("${PORT}", String(port)).replaceAll("$PORT", String(port));
}

export function joinPreviewUrl(previewUrl: string, readinessPath: string): string {
  const path = readinessPath.trim() || DEFAULT_READINESS_PATH;
  try {
    const base = previewUrl.endsWith("/") ? previewUrl : `${previewUrl}/`;
    return new URL(path.replace(/^\//, ""), base).toString();
  } catch {
    return `${previewUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
  }
}

export function getGlobalProjectsPath(homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".config", "crew-axi", "projects.yaml");
}

function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, ".crew-axi", "env.yaml"))) return current;
    if (existsSync(join(current, "package.json"))) return current;
    if (existsSync(join(current, ".crew-axi.yaml"))) return current;
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(startDir);
    current = parent;
  }
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function parsePortRange(raw: unknown, filePath?: string): [number, number] | undefined {
  if (raw == null) return undefined;
  const where = filePath ? ` in ${filePath}` : "";
  if (!Array.isArray(raw) || raw.length !== 2) {
    throw new AxiError(
      `Invalid "port_range"${where}: expected [min, max]`,
      "VALIDATION_ERROR",
      ["Example: port_range: [4100, 4999]"],
    );
  }
  const min = raw[0];
  const max = raw[1];
  if (!isPositiveInt(min) || !isPositiveInt(max) || min > max || max > 65535) {
    throw new AxiError(
      `Invalid "port_range"${where}: expected integers 1..65535 with min <= max`,
      "VALIDATION_ERROR",
      ["Example: port_range: [4100, 4999]"],
    );
  }
  return [min, max];
}

function parseCleanupPolicy(raw: unknown, filePath?: string): DevCleanupPolicy | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "string" || !CLEANUP_POLICIES.has(raw as DevCleanupPolicy)) {
    const where = filePath ? ` in ${filePath}` : "";
    throw new AxiError(
      `Invalid "cleanup_policy"${where}: expected stop_on_accept | idle_ttl | manual`,
      "VALIDATION_ERROR",
    );
  }
  return raw as DevCleanupPolicy;
}

function parsePositiveIntField(
  raw: unknown,
  field: string,
  filePath?: string,
): number | undefined {
  if (raw == null) return undefined;
  if (!isPositiveInt(raw)) {
    const where = filePath ? ` in ${filePath}` : "";
    throw new AxiError(
      `Invalid "${field}"${where}: expected a positive integer`,
      "VALIDATION_ERROR",
    );
  }
  return raw;
}

interface RawEnvFields {
  cwd?: string;
  init_cmd?: string;
  dev_cmd?: string;
  port_range?: [number, number];
  preview_url?: string;
  readiness_path?: string;
  readiness_timeout_ms?: number;
  idle_ttl_minutes?: number;
  cleanup_policy?: DevCleanupPolicy;
}

function parseEnvFields(raw: unknown, filePath: string): RawEnvFields {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AxiError(
      `Invalid env config at ${filePath}: expected a YAML mapping`,
      "VALIDATION_ERROR",
    );
  }
  const row = raw as Record<string, unknown>;
  const out: RawEnvFields = {};
  const cwd = asNonEmptyString(row.cwd);
  if (cwd) out.cwd = cwd;
  const initCmd = asNonEmptyString(row.init_cmd);
  if (initCmd) out.init_cmd = initCmd;
  const devCmd = asNonEmptyString(row.dev_cmd);
  if (devCmd) out.dev_cmd = devCmd;
  const range = parsePortRange(row.port_range, filePath);
  if (range) out.port_range = range;
  const preview = asNonEmptyString(row.preview_url);
  if (preview) out.preview_url = preview;
  const readiness = asNonEmptyString(row.readiness_path);
  if (readiness) out.readiness_path = readiness;
  const timeout = parsePositiveIntField(row.readiness_timeout_ms, "readiness_timeout_ms", filePath);
  if (timeout) out.readiness_timeout_ms = timeout;
  const ttl = parsePositiveIntField(row.idle_ttl_minutes, "idle_ttl_minutes", filePath);
  if (ttl) out.idle_ttl_minutes = ttl;
  const policy = parseCleanupPolicy(row.cleanup_policy, filePath);
  if (policy) out.cleanup_policy = policy;
  return out;
}

function readYamlMapping(path: string): unknown {
  const parsed = parseYaml(readFileSync(path, "utf8"));
  return parsed ?? {};
}

function detectPackageJsonCommand(projectRoot: string): { cmd?: string; path?: string } {
  const pkgPath = join(projectRoot, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const raw = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    const scripts = raw.scripts ?? {};
    if (typeof scripts.dev === "string" && scripts.dev.trim()) {
      return { cmd: "npm run dev", path: pkgPath };
    }
    if (typeof scripts.start === "string" && scripts.start.trim()) {
      return { cmd: "npm start", path: pkgPath };
    }
    return { path: pkgPath };
  } catch {
    return { path: pkgPath };
  }
}

function lookupGlobalProject(
  projectRoot: string,
  globalPath: string,
): RawEnvFields | undefined {
  if (!existsSync(globalPath)) return undefined;
  const parsed = readYamlMapping(globalPath);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AxiError(
      `Invalid env config at ${globalPath}: expected a YAML mapping`,
      "VALIDATION_ERROR",
    );
  }
  const root = parsed as Record<string, unknown>;
  const table =
    root.projects && typeof root.projects === "object" && !Array.isArray(root.projects)
      ? (root.projects as Record<string, unknown>)
      : root;
  const canonical = canonicalPath(projectRoot);
  for (const [key, value] of Object.entries(table)) {
    if (key === "projects") continue;
    if (canonicalPath(key) === canonical) {
      return parseEnvFields(value, globalPath);
    }
  }
  return undefined;
}

function mergeEnv(
  projectRoot: string,
  layers: Array<{ fields: RawEnvFields; source?: string }>,
): Omit<ResolvedProjectEnv, "source" | "fallback"> & {
  fieldsFrom: RawEnvFields;
} {
  const merged: RawEnvFields = {};
  for (const layer of layers) {
    Object.assign(merged, layer.fields);
  }
  const cwdRaw = merged.cwd?.trim();
  const cwd = cwdRaw
    ? resolve(projectRoot, cwdRaw)
    : projectRoot;
  const preview = merged.preview_url?.trim() || DEFAULT_PREVIEW_URL_TEMPLATE;
  return {
    project_root: projectRoot,
    cwd,
    init_cmd: merged.init_cmd,
    dev_cmd: merged.dev_cmd,
    port_range: merged.port_range,
    preview_url: preview,
    readiness_path: merged.readiness_path?.trim() || DEFAULT_READINESS_PATH,
    readiness_timeout_ms: merged.readiness_timeout_ms ?? DEFAULT_READINESS_TIMEOUT_MS,
    idle_ttl_minutes: merged.idle_ttl_minutes ?? DEFAULT_DEV_TTL_MINUTES,
    cleanup_policy: merged.cleanup_policy ?? DEFAULT_CLEANUP_POLICY,
    fieldsFrom: merged,
  };
}

export function resolveProjectEnv(options?: ResolveProjectEnvOptions): ResolvedProjectEnv {
  const start = resolve(options?.cwd ?? process.cwd());
  const projectRoot = findProjectRoot(start);
  const envFile = join(projectRoot, ".crew-axi", "env.yaml");
  const globalPath = options?.globalProjectsPath ?? getGlobalProjectsPath(options?.homeDir);

  const layers: Array<{ fields: RawEnvFields; source?: string }> = [];
  const source: ResolvedProjectEnv["source"] = { fallback: "defaults" };

  const globalFields = lookupGlobalProject(projectRoot, globalPath);
  if (globalFields) {
    layers.push({ fields: globalFields, source: globalPath });
    source.global_file = globalPath;
    source.fallback = "projects.yaml";
  }

  if (existsSync(envFile)) {
    layers.push({ fields: parseEnvFields(readYamlMapping(envFile), envFile), source: envFile });
    source.env_file = envFile;
    source.fallback = "env.yaml";
  }

  const pkg = detectPackageJsonCommand(projectRoot);
  if (pkg.path) source.package_json = pkg.path;
  const hasDevCmd = layers.some((layer) => layer.fields.dev_cmd);
  if (!hasDevCmd && pkg.cmd) {
    layers.push({ fields: { dev_cmd: pkg.cmd }, source: pkg.path });
    if (source.fallback === "defaults" || source.fallback === "projects.yaml") {
      source.fallback = source.env_file ? "env.yaml" : "package.json";
    }
  }

  const merged = mergeEnv(projectRoot, layers);
  return {
    project_root: merged.project_root,
    cwd: merged.cwd,
    init_cmd: merged.init_cmd,
    dev_cmd: merged.dev_cmd,
    port_range: merged.port_range,
    preview_url: merged.preview_url,
    readiness_path: merged.readiness_path,
    readiness_timeout_ms: merged.readiness_timeout_ms,
    idle_ttl_minutes: merged.idle_ttl_minutes,
    cleanup_policy: merged.cleanup_policy,
    source,
  };
}

export function listTrackedDevPorts(store: JobStore, exceptJobId?: string): Set<number> {
  const ports = new Set<number>();
  for (const jobId of listTrackedDevServerJobIds(store)) {
    if (exceptJobId && jobId === exceptJobId) continue;
    const rec = readDevServerRecord(store, jobId);
    if (!rec || rec.stopped_at) continue;
    if (rec.status === "idle_stopped" || rec.status === "stopped" || rec.status === "failed") {
      continue;
    }
    const port = rec.port ?? portFromUrl(rec.url);
    if (port) ports.add(port);
  }
  return ports;
}

function tryListen(port: number, host: string): Promise<boolean> {
  return new Promise((resolveListen) => {
    const server = createServer();
    server.once("error", () => resolveListen(false));
    server.listen(port, host, () => {
      server.close(() => resolveListen(true));
    });
  });
}

function listenEphemeral(host: string): Promise<number> {
  return new Promise((resolveListen, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else resolveListen(port);
      });
    });
  });
}

export function releaseAllocatedPort(port: number): void {
  reservedPorts.delete(port);
}

export function allocateFreePort(
  store: JobStore,
  options?: AllocateFreePortOptions & { exceptJobId?: string; prefer?: number },
): Promise<number> {
  return enqueueExclusive(async () => {
    const host = options?.host ?? "127.0.0.1";
    const used = listTrackedDevPorts(store, options?.exceptJobId);
    for (const extra of options?.exclude ?? []) used.add(extra);
    for (const reserved of reservedPorts) used.add(reserved);

    const claim = (port: number): number => {
      reservedPorts.add(port);
      return port;
    };

    const prefer = options?.prefer;
    if (
      prefer &&
      prefer > 0 &&
      prefer <= 65535 &&
      !used.has(prefer) &&
      (!options?.range || (prefer >= options.range[0] && prefer <= options.range[1]))
    ) {
      if (await tryListen(prefer, host)) return claim(prefer);
    }

    if (options?.range) {
      const [min, max] = options.range;
      for (let port = min; port <= max; port++) {
        if (used.has(port)) continue;
        if (await tryListen(port, host)) return claim(port);
      }
      throw new AxiError(
        `No free TCP port in range ${min}-${max}`,
        "RUNTIME_ERROR",
      );
    }

    for (let attempt = 0; attempt < 64; attempt++) {
      const port = await listenEphemeral(host);
      if (!used.has(port) && !reservedPorts.has(port)) {
        if (await tryListen(port, host)) return claim(port);
      }
    }
    throw new AxiError("Failed to allocate a free TCP port", "RUNTIME_ERROR");
  });
}

export async function fetchHttpStatus(
  url: string,
  timeoutMs = DEV_HTTP_PROBE_MS,
): Promise<number | undefined> {
  const attempt = async (method: "HEAD" | "GET"): Promise<number | undefined> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        signal: controller.signal,
        redirect: "manual",
      });
      return res.status;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
  const head = await attempt("HEAD");
  if (head !== undefined) return head;
  return attempt("GET");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export async function waitForDevReady(
  options: WaitForDevReadyOptions,
): Promise<WaitForDevReadyResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEV_READY_POLL_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? DEV_HTTP_PROBE_MS;
  const deadline = Date.now() + timeoutMs;
  let lastStatus: number | undefined;

  while (Date.now() < deadline) {
    if (options.pid !== undefined && !isPidAlive(options.pid)) {
      return { ok: false, reason: "exited", last_status: lastStatus };
    }
    if (
      options.pid !== undefined &&
      options.pgid !== undefined &&
      !processMatchesTrackedGroup(options.pid, options.pgid)
    ) {
      return { ok: false, reason: "exited", last_status: lastStatus };
    }

    lastStatus = await fetchHttpStatus(options.url, probeTimeoutMs);
    if (lastStatus !== undefined && lastStatus < 500) {
      return { ok: true, status: lastStatus };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }

  if (options.pid !== undefined && !isPidAlive(options.pid)) {
    return { ok: false, reason: "exited", last_status: lastStatus };
  }
  return { ok: false, reason: "timeout", last_status: lastStatus };
}

export function readDevLogTail(
  store: JobStore,
  jobId: string,
  maxBytes = DEV_LOG_TAIL_BYTES,
): string {
  const path = store.devLogPath(jobId);
  if (!existsSync(path)) return "";
  const buf = readFileSync(path);
  if (buf.length <= maxBytes) return buf.toString("utf8");
  return buf.subarray(buf.length - maxBytes).toString("utf8");
}

function appendDevLog(store: JobStore, jobId: string, chunk: string): void {
  const path = store.devLogPath(jobId);
  mkdirSync(dirname(path), { recursive: true });
  const prev = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  writeFileSync(path, Buffer.concat([prev, Buffer.from(chunk, "utf8")]));
}

function recordIsRestartable(record: DevServerRecord | undefined, env: ResolvedProjectEnv): boolean {
  if (record?.command && record.command.length > 0) return true;
  return Boolean(env.dev_cmd);
}

function syncJobDevStatus(store: JobStore, job: JobRecord, status: DevLifecycleStatus): void {
  const root = findDeliveryRoot(job, store) ?? job;
  if (root.dev_status === status) return;
  root.dev_status = status;
  store.saveJob(root);
}

async function recordIsLive(record: DevServerRecord): Promise<boolean> {
  if (record.stopped_at) return false;
  if (record.status === "idle_stopped" || record.status === "stopped" || record.status === "failed") {
    return false;
  }
  const probe = await probeDevServer({
    pid: record.pid,
    pgid: record.pgid,
    url: record.url,
  });
  if (probe.pid_alive && probe.http_ok) return true;
  if (probe.pid_alive && record.status === "starting") return true;
  return Boolean(probe.pid_alive);
}

async function runInitCmd(
  cmd: string,
  store: JobStore,
  jobId: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<{ ok: true } | { ok: false; error: string; log_tail: string }> {
  const result = await defaultExec("/bin/sh", ["-c", cmd], {
    cwd,
    env,
    timeoutMs: 5 * 60_000,
  });
  const blob = [result.stdout, result.stderr].filter(Boolean).join("\n");
  if (blob) appendDevLog(store, jobId, `${blob.endsWith("\n") ? blob : `${blob}\n`}`);
  if (result.exitCode !== 0) {
    return {
      ok: false,
      error: `init_cmd exited ${result.exitCode}${result.stderr ? `: ${result.stderr.trim()}` : ""}`,
      log_tail: readDevLogTail(store, jobId),
    };
  }
  return { ok: true };
}

function failResult(
  error: string,
  reason: Exclude<StartProjectDevEnvResult, { ok: true }>["reason"],
  logTail?: string,
): StartProjectDevEnvResult {
  const out: StartProjectDevEnvResult = {
    ok: false,
    error,
    reason,
    status: "failed",
  };
  if (logTail) out.log_tail = logTail;
  return out;
}

export async function startProjectDevEnv(
  job: JobRecord,
  store: JobStore,
  options?: StartProjectDevEnvOptions,
): Promise<StartProjectDevEnvResult> {
  const root = findDeliveryRoot(job, store) ?? job;
  const env =
    options?.envConfig ??
    resolveProjectEnv({
      cwd: options?.cwd ?? root.cwd,
      homeDir: options?.homeDir,
    });
  const cwd = resolve(options?.cwd ?? env.cwd);
  const now = options?.now ?? (() => new Date());

  if (!env.dev_cmd) {
    return failResult(
      `No dev_cmd configured for ${env.project_root}. Add .crew-axi/env.yaml or a package.json scripts.dev / scripts.start.`,
      "no_command",
    );
  }

  const existing = readDevServerRecord(store, root.id);
  if (options?.reuseIfAlive !== false && existing && (await recordIsLive(existing))) {
    if (existing.status === "starting") {
      const ready = await waitForDevReady({
        url: joinPreviewUrl(existing.url, env.readiness_path),
        pid: existing.pid,
        pgid: existing.pgid,
        timeoutMs: env.readiness_timeout_ms,
        intervalMs: options?.probeIntervalMs,
        probeTimeoutMs: options?.probeTimeoutMs,
      });
      if (ready.ok) {
        const live: DevServerRecord = { ...existing, status: "ready", error: undefined };
        writeDevServerRecord(store, root.id, live);
        syncJobDevStatus(store, root, "ready");
        return {
          ok: true,
          record: live,
          url: live.url,
          port: live.port ?? portFromUrl(live.url) ?? 0,
          reused: true,
          init_ran: Boolean(live.init_ran),
        };
      }
    } else {
      const port = existing.port ?? portFromUrl(existing.url) ?? 0;
      syncJobDevStatus(store, root, existing.status ?? "ready");
      return {
        ok: true,
        record: existing,
        url: existing.url,
        port,
        reused: true,
        init_ran: Boolean(existing.init_ran),
      };
    }
  }

  const port = await allocateFreePort(store, {
    range: env.port_range,
    exceptJobId: root.id,
    prefer: existing?.port ?? portFromUrl(existing?.url ?? ""),
  });
  const url = applyPortTemplate(env.preview_url, port);
  if (!isValidDevUrl(url)) {
    releaseAllocatedPort(port);
    return failResult(
      `Resolved preview URL "${url}" is not a valid localhost/dev URL`,
      "no_command",
    );
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    CREW_DEV_PORT: String(port),
    CREW_JOB_ID: root.id,
  };

  let initRan = Boolean(existing?.init_ran);
  if (env.init_cmd && !options?.skipInit && !initRan) {
    syncJobDevStatus(store, root, "starting");
    const init = await runInitCmd(env.init_cmd, store, root.id, cwd, childEnv);
    if (!init.ok) {
      releaseAllocatedPort(port);
      syncJobDevStatus(store, root, "failed");
      return failResult(init.error, "init_failed", init.log_tail);
    }
    initRan = true;
  }

  const expandedCmd = applyPortTemplate(env.dev_cmd, port);
  let record: DevServerRecord;
  try {
    record = startDetachedDevServer({
      store,
      jobId: root.id,
      command: "/bin/sh",
      args: ["-c", expandedCmd],
      cwd,
      url,
      ttlMinutes: options?.ttlMinutes ?? env.idle_ttl_minutes,
      now,
      env: childEnv,
      status: "starting",
      port,
      init_ran: initRan,
    });
  } catch (err) {
    releaseAllocatedPort(port);
    const message = err instanceof Error ? err.message : String(err);
    syncJobDevStatus(store, root, "failed");
    return failResult(message, "exited", readDevLogTail(store, root.id));
  }

  syncJobDevStatus(store, root, "starting");
  const probeUrl = joinPreviewUrl(url, env.readiness_path);
  const ready = await waitForDevReady({
    url: probeUrl,
    pid: record.pid,
    pgid: record.pgid,
    timeoutMs: env.readiness_timeout_ms,
    intervalMs: options?.probeIntervalMs,
    probeTimeoutMs: options?.probeTimeoutMs,
  });

  if (!ready.ok) {
    const logTail = readDevLogTail(store, root.id);
    const error =
      ready.reason === "exited"
        ? `dev_cmd exited before becoming ready${logTail ? `\n${logTail.trim()}` : ""}`
        : `Timed out waiting for HTTP < 500 at ${probeUrl} after ${env.readiness_timeout_ms}ms`;
    await stopDevServerRecord(store, root.id, record, {
      now,
      status: "failed",
      error,
    });
    releaseAllocatedPort(port);
    syncJobDevStatus(store, root, "failed");
    return failResult(error, ready.reason, logTail);
  }

  const live: DevServerRecord = {
    ...record,
    status: "ready",
  };
  delete live.error;
  writeDevServerRecord(store, root.id, live);
  syncJobDevStatus(store, root, "ready");
  return {
    ok: true,
    record: live,
    url: live.url,
    port,
    reused: false,
    init_ran: initRan,
  };
}

export async function restartProjectDevEnv(
  job: JobRecord,
  store: JobStore,
  options?: StartProjectDevEnvOptions,
): Promise<StartProjectDevEnvResult> {
  const root = findDeliveryRoot(job, store) ?? job;
  const existing = readDevServerRecord(store, root.id);
  if (existing && !existing.stopped_at && isPidAlive(existing.pid)) {
    await stopDevServerRecord(store, root.id, existing, {
      now: options?.now,
      status: "stopped",
    });
    const port = existing.port ?? portFromUrl(existing.url);
    if (port) releaseAllocatedPort(port);
  }
  return startProjectDevEnv(root, store, {
    ...options,
    reuseIfAlive: false,
    skipInit: options?.skipInit ?? Boolean(existing?.init_ran),
  });
}

export function shouldAutoStopDevServer(policy: DevCleanupPolicy, event: "accept" | "defer" | "ttl"): boolean {
  if (policy === "manual") return false;
  if (event === "accept") return policy === "stop_on_accept" || policy === "idle_ttl";
  if (event === "defer" || event === "ttl") return true;
  return false;
}

export async function idleStopDevServerForJob(
  job: JobRecord,
  store: JobStore,
  options?: { now?: () => Date; homeDir?: string; event?: "defer" | "ttl" },
): Promise<{ stopped: boolean; skipped?: string }> {
  const root = findDeliveryRoot(job, store) ?? job;
  const record = readDevServerRecord(store, root.id);
  if (!record || record.stopped_at) return { stopped: false, skipped: "not_running" };
  const env = resolveProjectEnv({ cwd: root.cwd, homeDir: options?.homeDir });
  if (!shouldAutoStopDevServer(env.cleanup_policy, options?.event ?? "defer")) {
    return { stopped: false, skipped: "manual" };
  }
  const stopped = await stopDevServerRecord(store, root.id, record, {
    now: options?.now,
    status: "idle_stopped",
  });
  const port = record.port ?? portFromUrl(record.url);
  if (port) releaseAllocatedPort(port);
  if (stopped) syncJobDevStatus(store, root, "idle_stopped");
  return { stopped };
}

export async function getDevStatus(
  job: JobRecord,
  store: JobStore,
  options?: { homeDir?: string },
): Promise<DevStatusPayload> {
  const root = findDeliveryRoot(job, store) ?? job;
  const record = readDevServerRecord(store, root.id);
  const env = resolveProjectEnv({ cwd: root.cwd, homeDir: options?.homeDir });
  const logTail = readDevLogTail(store, root.id);
  const restartable = recordIsRestartable(record, env);

  if (!record) {
    const out: DevStatusPayload = {
      id: root.id,
      status: root.dev_status ?? "stopped",
      dev_alive: false,
      restartable,
    };
    if (logTail) out.log_tail = logTail;
    return out;
  }

  const httpStatus =
    record.stopped_at || record.status === "failed"
      ? undefined
      : await fetchHttpStatus(joinPreviewUrl(record.url, env.readiness_path));
  const pidAlive =
    !record.stopped_at &&
    processMatchesTrackedGroup(record.pid, record.pgid);
  const httpOk = httpStatus !== undefined && httpStatus < 500;
  const alive = pidAlive && httpOk;
  let status: DevLifecycleStatus = record.status ?? (record.stopped_at ? "stopped" : "ready");
  if (!record.stopped_at && !pidAlive && status !== "failed") {
    status = "failed";
  }

  const out: DevStatusPayload = {
    id: root.id,
    status,
    dev_alive: alive,
    url: record.url,
    pid: record.pid,
    pgid: record.pgid,
    restartable,
  };
  if (record.port) out.port = record.port;
  else {
    const parsed = portFromUrl(record.url);
    if (parsed) out.port = parsed;
  }
  if (logTail) out.log_tail = logTail;
  if (record.error) out.error = record.error;
  return out;
}

export async function cleanupIdleDevServers(
  store: JobStore,
  options?: { now?: () => Date; graceMs?: number; homeDir?: string },
): Promise<{ scanned: number; stopped: string[]; skipped: string[] }> {
  const ids = listTrackedDevServerJobIds(store);
  const eligible: string[] = [];
  const skipped: string[] = [];
  for (const jobId of ids) {
    const job = store.getJob(jobId);
    if (!job) {
      eligible.push(jobId);
      continue;
    }
    const env = resolveProjectEnv({ cwd: job.cwd, homeDir: options?.homeDir });
    if (!shouldAutoStopDevServer(env.cleanup_policy, "ttl")) {
      skipped.push(jobId);
      continue;
    }
    eligible.push(jobId);
  }
  const result = await cleanupExpiredDevServers(store, {
    now: options?.now,
    graceMs: options?.graceMs,
    jobIds: eligible,
  });
  for (const id of result.stopped) {
    const job = store.getJob(id);
    if (job) syncJobDevStatus(store, job, "idle_stopped");
    const rec = readDevServerRecord(store, id);
    const port = rec?.port ?? (rec ? portFromUrl(rec.url) : undefined);
    if (port) releaseAllocatedPort(port);
  }
  return {
    scanned: ids.length,
    stopped: result.stopped,
    skipped: [...skipped, ...result.skipped],
  };
}
