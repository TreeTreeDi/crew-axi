import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { AxiError } from "axi-sdk-js";
import { parseSopMarkdown, readJobSopSnapshot } from "./sops.js";
import type { JobStore } from "./store.js";
import type {
  DeliveryCheck,
  DeliveryCheckStatus,
  DeliveryRecord,
  DeliveryRecordStatus,
  DeliveryScreenshot,
  JobDeliveryStatus,
  JobRecord,
  SopDeliveryMode,
} from "./types.js";

export const DELIVERY_RECORD_STATUSES = ["ready", "blocked", "needs_decision"] as const;
export const DELIVERY_CHECK_STATUSES = ["pass", "fail", "skip"] as const;
export const JOB_DELIVERY_STATUSES = [
  "pending",
  "delivered",
  "validation_failed",
  "blocked",
  "revision_requested",
  "accepted",
] as const;

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const DEV_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "host.docker.internal"]);

export interface ValidateDeliveryOptions {
  /** Absolute path of `jobs/<id>/deliveries/v<N>/`. Screenshot paths must stay inside this or `cwd`. */
  versionDir: string;
  /** Job working directory; additional allowed root for screenshot files. */
  cwd?: string;
  /** When set, `delivery.version` must equal this number. */
  expectedVersion?: number;
}

export type ValidateDeliveryResult =
  | { ok: true; delivery: DeliveryRecord }
  | { ok: false; errors: string[] };

export interface AllocatedDelivery {
  version: number;
  versionDir: string;
  deliveryJsonPath: string;
}

function resolveRoot(path: string): string {
  const resolved = resolve(path);
  if (!existsSync(resolved)) return resolved;
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isPathInside(root: string, candidate: string): boolean {
  const resolvedRoot = resolveRoot(root);
  const resolvedCandidate = resolve(candidate);
  const rel = relative(resolvedRoot, resolvedCandidate);
  if (!rel || rel === "..") return false;
  if (rel.startsWith(`..${sep}`)) return false;
  return !rel.split(sep).includes("..");
}

function hasDotDotSegment(rawPath: string): boolean {
  return rawPath.split(/[\\/]/).includes("..");
}

function collectAllowedRoots(options: ValidateDeliveryOptions): string[] {
  const roots = [resolveRoot(options.versionDir)];
  if (options.cwd) {
    const cwd = resolveRoot(options.cwd);
    if (!roots.includes(cwd)) roots.push(cwd);
  }
  return roots;
}

function isInsideAnyRoot(roots: string[], candidate: string): boolean {
  return roots.some((root) => candidate === resolve(root) || isPathInside(root, candidate));
}

export function isValidDevUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (DEV_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local")) return true;
  return false;
}

function isIsoTimestamp(raw: string): boolean {
  if (!ISO_TIMESTAMP_RE.test(raw)) return false;
  return Number.isFinite(Date.parse(raw));
}

function asNonEmptyString(value: unknown, field: string, errors: string[]): string | undefined {
  if (typeof value !== "string") {
    errors.push(`${field} must be a string`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    errors.push(`${field} cannot be empty`);
    return undefined;
  }
  return trimmed;
}

function parseScreenshots(raw: unknown, errors: string[]): DeliveryScreenshot[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push("screenshots must be an array");
    return undefined;
  }
  const out: DeliveryScreenshot[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`screenshots[${index}] must be an object`);
      return;
    }
    const row = item as Record<string, unknown>;
    const path = asNonEmptyString(row.path, `screenshots[${index}].path`, errors);
    if (row.label !== undefined && typeof row.label !== "string") {
      errors.push(`screenshots[${index}].label must be a string when present`);
    }
    if (!path) return;
    const shot: DeliveryScreenshot = { path };
    if (typeof row.label === "string" && row.label.trim()) {
      shot.label = row.label.trim();
    }
    out.push(shot);
  });
  return out;
}

function parseChecks(raw: unknown, errors: string[]): DeliveryCheck[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push("checks must be an array");
    return undefined;
  }
  const out: DeliveryCheck[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`checks[${index}] must be an object`);
      return;
    }
    const row = item as Record<string, unknown>;
    const name = asNonEmptyString(row.name, `checks[${index}].name`, errors);
    if (typeof row.status !== "string" || !DELIVERY_CHECK_STATUSES.includes(row.status as DeliveryCheckStatus)) {
      errors.push(`checks[${index}].status must be "pass", "fail", or "skip"`);
    }
    if (row.detail !== undefined && typeof row.detail !== "string") {
      errors.push(`checks[${index}].detail must be a string when present`);
    }
    if (!name) return;
    if (typeof row.status !== "string" || !DELIVERY_CHECK_STATUSES.includes(row.status as DeliveryCheckStatus)) {
      return;
    }
    const check: DeliveryCheck = { name, status: row.status as DeliveryCheckStatus };
    if (typeof row.detail === "string" && row.detail.trim()) {
      check.detail = row.detail.trim();
    }
    out.push(check);
  });
  return out;
}

function resolveScreenshotFile(
  rawPath: string,
  options: ValidateDeliveryOptions,
  errors: string[],
  index: number,
): string | undefined {
  if (rawPath.includes("\0") || hasDotDotSegment(rawPath)) {
    errors.push(`screenshots[${index}].path escapes the delivery directory`);
    return undefined;
  }
  const versionDir = resolve(options.versionDir);
  const candidates: string[] = [];
  if (rawPath.startsWith("/")) {
    candidates.push(resolve(rawPath));
  } else {
    candidates.push(resolve(versionDir, rawPath));
    if (options.cwd) candidates.push(resolve(options.cwd, rawPath));
  }

  const roots = collectAllowedRoots(options);
  let found: string | undefined;
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      errors.push(`screenshots[${index}].path could not be resolved: ${rawPath}`);
      return undefined;
    }
    if (!isInsideAnyRoot(roots, real)) {
      errors.push(`screenshots[${index}].path escapes the delivery directory`);
      return undefined;
    }
    try {
      if (!statSync(real).isFile()) {
        errors.push(`screenshots[${index}].path is not a file`);
        return undefined;
      }
    } catch {
      errors.push(`screenshots[${index}].path is not a readable file`);
      return undefined;
    }
    found = real;
    break;
  }

  if (!found) {
    const absoluteEscape = rawPath.startsWith("/") && !isInsideAnyRoot(roots, resolve(rawPath));
    if (absoluteEscape || hasDotDotSegment(rawPath)) {
      errors.push(`screenshots[${index}].path escapes the delivery directory`);
    } else {
      errors.push(`screenshots[${index}].path does not exist`);
    }
    return undefined;
  }
  return found;
}

function requireFieldPresent(
  raw: Record<string, unknown>,
  key: string,
): boolean {
  const value = raw[key];
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

/**
 * Strictly validate a `delivery.json` payload against the snapshotted SOP `requires`.
 */
export function validateDelivery(
  delivery: unknown,
  sop: { requires: string[] },
  options: ValidateDeliveryOptions,
): ValidateDeliveryResult {
  const errors: string[] = [];
  if (!delivery || typeof delivery !== "object" || Array.isArray(delivery)) {
    return { ok: false, errors: ["delivery.json must be a JSON object"] };
  }
  const raw = delivery as Record<string, unknown>;

  if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) {
    errors.push("version must be a positive integer");
  } else if (options.expectedVersion !== undefined && raw.version !== options.expectedVersion) {
    errors.push(`version must be ${options.expectedVersion}`);
  }

  const summary = asNonEmptyString(raw.summary, "summary", errors);

  if (typeof raw.status !== "string" || !DELIVERY_RECORD_STATUSES.includes(raw.status as DeliveryRecordStatus)) {
    errors.push('status must be "ready", "blocked", or "needs_decision"');
  }

  if (raw.dev_url !== undefined) {
    if (typeof raw.dev_url !== "string" || !isValidDevUrl(raw.dev_url.trim())) {
      errors.push("dev_url must be an http(s) localhost/dev URL");
    }
  }

  if (raw.dev_pid !== undefined) {
    if (typeof raw.dev_pid !== "number" || !Number.isInteger(raw.dev_pid) || raw.dev_pid < 1) {
      errors.push("dev_pid must be a positive integer when present");
    }
  }

  const screenshots = parseScreenshots(raw.screenshots, errors);
  const checks = parseChecks(raw.checks, errors);

  if (raw.diff_stat !== undefined && typeof raw.diff_stat !== "string") {
    errors.push("diff_stat must be a string when present");
  }
  if (raw.notes !== undefined && typeof raw.notes !== "string") {
    errors.push("notes must be a string when present");
  }

  const createdAt = asNonEmptyString(raw.created_at, "created_at", errors);
  if (createdAt && !isIsoTimestamp(createdAt)) {
    errors.push("created_at must be an ISO-8601 timestamp");
  }

  const resolvedShots: string[] = [];
  if (screenshots) {
    screenshots.forEach((shot, index) => {
      const real = resolveScreenshotFile(shot.path, options, errors, index);
      if (real) resolvedShots.push(real);
    });
  }

  const requires = sop.requires ?? [];
  for (const req of requires) {
    if (req === "screenshots") {
      if (!screenshots || screenshots.length < 1 || resolvedShots.length < 1) {
        errors.push("SOP requires screenshots: at least one existing screenshot file");
      }
    } else if (req === "dev_url") {
      if (typeof raw.dev_url !== "string" || !raw.dev_url.trim() || !isValidDevUrl(raw.dev_url.trim())) {
        errors.push("SOP requires a valid http(s) localhost/dev URL in dev_url");
      }
    } else if (req === "checks" || req === "tests") {
      if (!checks || checks.length < 1) {
        errors.push(`SOP requires ${req}: delivery.checks must contain at least one check`);
      }
    } else if (req === "diff_stat") {
      if (typeof raw.diff_stat !== "string" || !raw.diff_stat.trim()) {
        errors.push("SOP requires a non-empty diff_stat");
      }
    } else if (!requireFieldPresent(raw, req)) {
      errors.push(`SOP requires "${req}" on delivery.json`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const record: DeliveryRecord = {
    version: raw.version as number,
    summary: summary as string,
    status: raw.status as DeliveryRecordStatus,
    created_at: createdAt as string,
  };
  if (typeof raw.dev_url === "string") record.dev_url = raw.dev_url.trim();
  if (typeof raw.dev_pid === "number") record.dev_pid = raw.dev_pid;
  if (screenshots && screenshots.length > 0) record.screenshots = screenshots;
  if (checks && checks.length > 0) record.checks = checks;
  if (typeof raw.diff_stat === "string") record.diff_stat = raw.diff_stat;
  if (typeof raw.notes === "string") record.notes = raw.notes;
  return { ok: true, delivery: record };
}

export function computeInboxRequired(
  mode: SopDeliveryMode,
  deliveryStatus: JobDeliveryStatus,
): boolean {
  if (mode === "direct") return false;
  if (deliveryStatus !== "delivered" && deliveryStatus !== "blocked") return false;
  if (mode === "inbox") return true;
  return deliveryStatus === "blocked";
}

export function nextDeliveryVersion(store: JobStore, jobId: string): number {
  const dir = store.deliveriesDir(jobId);
  if (!existsSync(dir)) return 1;
  let max = 0;
  for (const name of readdirSync(dir)) {
    const match = /^v(\d+)$/.exec(name);
    if (!match) continue;
    const n = Number.parseInt(match[1], 10);
    if (n > max) max = n;
  }
  return max + 1;
}

export function writeLatestPointer(store: JobStore, jobId: string, version: number): void {
  mkdirSync(store.deliveriesDir(jobId), { recursive: true });
  writeFileSync(store.latestDeliveryPointer(jobId), `v${version}\n`, "utf8");
}

export function readLatestPointer(store: JobStore, jobId: string): number | undefined {
  const file = store.latestDeliveryPointer(jobId);
  if (!existsSync(file)) return undefined;
  const match = /^v(\d+)\s*$/.exec(readFileSync(file, "utf8").trim());
  if (!match) return undefined;
  return Number.parseInt(match[1], 10);
}

/**
 * Create `jobs/<id>/deliveries/v<N>/` (plus screenshots/artifacts dirs) and point `latest` at it.
 */
export function allocateDeliveryVersion(
  store: JobStore,
  jobId: string,
  version?: number,
  options?: { updateLatest?: boolean },
): AllocatedDelivery {
  const next = version ?? nextDeliveryVersion(store, jobId);
  if (!Number.isInteger(next) || next < 1) {
    throw new AxiError(`Invalid delivery version "${next}"`, "VALIDATION_ERROR");
  }
  const versionDir = store.deliveryVersionDir(jobId, next);
  mkdirSync(join(versionDir, "screenshots"), { recursive: true });
  mkdirSync(join(versionDir, "artifacts"), { recursive: true });
  if (options?.updateLatest !== false) {
    writeLatestPointer(store, jobId, next);
  }
  return {
    version: next,
    versionDir,
    deliveryJsonPath: store.deliveryJsonPath(jobId, next),
  };
}

/**
 * Walk `parent_job_id` to the original SOP job that owns `deliveries/`.
 * Returns undefined when neither this job nor its ancestors are SOP jobs.
 */
export function findDeliveryRoot(job: JobRecord, store: JobStore): JobRecord | undefined {
  let current = job;
  const seen = new Set<string>([job.id]);
  while (current.parent_job_id) {
    if (seen.has(current.parent_job_id)) break;
    const parent = store.getJob(current.parent_job_id);
    if (!parent) break;
    seen.add(parent.id);
    current = parent;
  }
  if (current.sop_id) return current;
  return job.sop_id ? job : undefined;
}

export function tryReadDeliveryRecord(
  store: JobStore,
  jobId: string,
  version: number,
): DeliveryRecord | undefined {
  const path = store.deliveryJsonPath(jobId, version);
  if (!existsSync(path)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as DeliveryRecord;
  } catch {
    return undefined;
  }
}

export function resolveDeliveryVersion(
  store: JobStore,
  job: JobRecord,
  requested?: number,
): number | undefined {
  if (requested !== undefined) return requested;
  return readLatestPointer(store, job.id) ?? job.delivery_version;
}

export function suggestedManagerActions(job: JobRecord, followUpId?: string): string[] {
  const id = job.id;
  switch (job.delivery_status) {
    case "pending":
    case "revision_requested":
      return [`crew-axi wait ${followUpId ?? id}`];
    case "delivered":
    case "blocked":
      return [
        `crew-axi accept ${id}`,
        `crew-axi revise ${id} "<feedback>"`,
        `crew-axi delivery ${id}`,
        `crew-axi read ${id}`,
      ];
    case "validation_failed":
      return [`crew-axi revise ${id} "<feedback>"`, `crew-axi read ${id}`];
    case "accepted":
      return [`crew-axi read ${id}`];
    default:
      return job.sop_id ? [`crew-axi wait ${id}`] : [];
  }
}

/**
 * Slice 6 placeholder: expose `dev_pid` / `dev_url` from the latest delivery
 * so accept can record them. Does not kill the process.
 */
export function sopJobOutputFields(
  job: JobRecord,
  extras?: { dev_url?: string },
): Record<string, unknown> {
  if (!job.sop_id) return {};
  const out: Record<string, unknown> = { sop_id: job.sop_id };
  if (job.sop_name) out.sop_name = job.sop_name;
  if (job.sop_delivery_mode) out.sop_delivery_mode = job.sop_delivery_mode;
  if (job.delivery_status) out.delivery_status = job.delivery_status;
  if (job.delivery_version !== undefined) out.delivery_version = job.delivery_version;
  if (job.inbox_required !== undefined) out.inbox_required = job.inbox_required;
  if (job.delivery_errors && job.delivery_errors.length > 0) {
    out.delivery_errors = job.delivery_errors;
  }
  if (extras?.dev_url) out.dev_url = extras.dev_url;
  return out;
}

export function peekAcceptedDevServer(
  job: JobRecord,
  store: JobStore,
): { dev_pid?: number; dev_url?: string } {
  const version = resolveDeliveryVersion(store, job);
  if (!version) return {};
  const record = tryReadDeliveryRecord(store, job.id, version);
  if (!record) return {};
  const out: { dev_pid?: number; dev_url?: string } = {};
  if (typeof record.dev_pid === "number") out.dev_pid = record.dev_pid;
  if (record.dev_url) out.dev_url = record.dev_url;
  return out;
}

function uniqueDest(dir: string, fileName: string): string {
  const base = basename(fileName);
  const dest = join(dir, base);
  if (!existsSync(dest)) return dest;
  const ext = extname(base);
  const stem = basename(base, ext);
  let n = 2;
  while (existsSync(join(dir, `${stem}-${n}${ext}`))) n += 1;
  return join(dir, `${stem}-${n}${ext}`);
}

function toPosixRelative(from: string, to: string): string {
  return relative(from, to).split(sep).join("/");
}

function materializeScreenshots(
  delivery: DeliveryRecord,
  versionDir: string,
  cwd: string | undefined,
  jsonPath: string,
): DeliveryRecord {
  if (!delivery.screenshots || delivery.screenshots.length === 0) return delivery;
  const destDir = join(versionDir, "screenshots");
  mkdirSync(destDir, { recursive: true });
  const rewritten: DeliveryScreenshot[] = delivery.screenshots.map((shot) => {
    const resolved = shot.path.startsWith("/")
      ? resolve(shot.path)
      : existsSync(resolve(versionDir, shot.path))
        ? resolve(versionDir, shot.path)
        : resolve(cwd ?? versionDir, shot.path);
    let real = resolved;
    try {
      real = realpathSync(resolved);
    } catch {
      return shot;
    }
    if (isPathInside(versionDir, real) || real.startsWith(`${resolve(versionDir)}${sep}`)) {
      return { ...shot, path: toPosixRelative(versionDir, real) };
    }
    const dest = uniqueDest(destDir, real);
    copyFileSync(real, dest);
    return { ...shot, path: toPosixRelative(versionDir, dest) };
  });
  const next: DeliveryRecord = { ...delivery, screenshots: rewritten };
  writeFileSync(jsonPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

function failDelivery(job: JobRecord, errors: string[]): JobRecord {
  job.delivery_status = "validation_failed";
  job.delivery_errors = errors;
  job.inbox_required = false;
  return job;
}

function jobDeliveryStatusFromRecord(status: DeliveryRecordStatus): JobDeliveryStatus {
  return status === "ready" ? "delivered" : "blocked";
}

/**
 * After execution `status === "done"` on an SOP job: read `delivery.json` for the
 * current version, strictly validate it, and set dual-status fields on the job.
 * No-op for non-SOP jobs.
 */
export function applyDeliveryOutcome(job: JobRecord, store: JobStore): JobRecord {
  if (!job.sop_id) return job;

  const version = job.delivery_version ?? 1;
  job.delivery_version = version;

  const snapshot = readJobSopSnapshot(job.id, store);
  if (!snapshot) {
    return failDelivery(job, ["SOP snapshot is missing"]);
  }

  let requires: string[] = [];
  try {
    requires = parseSopMarkdown(snapshot).requires;
  } catch {
    return failDelivery(job, ["SOP snapshot is malformed"]);
  }

  const jsonPath = store.deliveryJsonPath(job.id, version);
  if (!existsSync(jsonPath)) {
    return failDelivery(job, ["delivery.json is missing"]);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return failDelivery(job, ["delivery.json is not valid JSON"]);
  }

  const versionDir = store.deliveryVersionDir(job.id, version);
  const result = validateDelivery(parsed, { requires }, {
    versionDir,
    cwd: job.cwd,
    expectedVersion: version,
  });

  if (!result.ok) {
    return failDelivery(job, result.errors);
  }

  materializeScreenshots(result.delivery, versionDir, job.cwd, jsonPath);

  const deliveryStatus = jobDeliveryStatusFromRecord(result.delivery.status);
  const mode: SopDeliveryMode = job.sop_delivery_mode ?? "direct";
  job.delivery_status = deliveryStatus;
  job.delivery_errors = undefined;
  job.inbox_required = computeInboxRequired(mode, deliveryStatus);
  writeLatestPointer(store, job.id, version);
  return job;
}

export interface DeliveryVersionView {
  version: number;
  delivery: DeliveryRecord | null;
  errors?: string[];
}

export interface JobDeliveriesView {
  job_id: string;
  latest_version: number | null;
  versions: DeliveryVersionView[];
}

export type DeliveryAssetResult =
  | { ok: true; filePath: string; mime: string }
  | { ok: false; status: 400 | 403 | 404; error: string };

/** Raster images plus plain text. SVG is excluded (scriptable). */
export const DELIVERY_ASSET_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
};

function listDeliveryVersionsOnDisk(store: JobStore, jobId: string): number[] {
  const dir = store.deliveriesDir(jobId);
  if (!existsSync(dir)) return [];
  const versions: number[] = [];
  for (const name of readdirSync(dir)) {
    const match = /^v(\d+)$/.exec(name);
    if (!match) continue;
    const n = Number.parseInt(match[1], 10);
    if (Number.isInteger(n) && n >= 1) versions.push(n);
  }
  return versions.sort((a, b) => a - b);
}

function sopRequiresForJob(job: JobRecord, store: JobStore): string[] {
  const snapshot = readJobSopSnapshot(job.id, store);
  if (!snapshot) return [];
  try {
    return parseSopMarkdown(snapshot).requires;
  } catch {
    return [];
  }
}

function coerceDeliveryForDisplay(
  raw: Record<string, unknown>,
  version: number,
): DeliveryRecord | null {
  const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
  const status = raw.status;
  if (
    !summary ||
    typeof status !== "string" ||
    !DELIVERY_RECORD_STATUSES.includes(status as DeliveryRecordStatus)
  ) {
    return null;
  }
  const createdAt = typeof raw.created_at === "string" ? raw.created_at : "";
  const record: DeliveryRecord = {
    version: typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 1
      ? raw.version
      : version,
    summary,
    status: status as DeliveryRecordStatus,
    created_at: createdAt || "1970-01-01T00:00:00.000Z",
  };
  if (typeof raw.dev_url === "string" && raw.dev_url.trim()) {
    record.dev_url = raw.dev_url.trim();
  }
  if (typeof raw.dev_pid === "number" && Number.isInteger(raw.dev_pid) && raw.dev_pid >= 1) {
    record.dev_pid = raw.dev_pid;
  }
  const shotErrors: string[] = [];
  const checkErrors: string[] = [];
  const screenshots = parseScreenshots(raw.screenshots, shotErrors);
  const checks = parseChecks(raw.checks, checkErrors);
  if (screenshots && screenshots.length > 0) record.screenshots = screenshots;
  if (checks && checks.length > 0) record.checks = checks;
  if (typeof raw.diff_stat === "string") record.diff_stat = raw.diff_stat;
  if (typeof raw.notes === "string") record.notes = raw.notes;
  return record;
}

function readDeliveryVersionView(
  job: JobRecord,
  store: JobStore,
  version: number,
  requires: string[],
): DeliveryVersionView {
  const jsonPath = store.deliveryJsonPath(job.id, version);
  if (!existsSync(jsonPath)) {
    return { version, delivery: null, errors: ["delivery.json is missing"] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    return { version, delivery: null, errors: ["delivery.json is not valid JSON"] };
  }

  const versionDir = store.deliveryVersionDir(job.id, version);
  const result = validateDelivery(parsed, { requires }, {
    versionDir,
    cwd: job.cwd,
    expectedVersion: version,
  });
  if (result.ok) {
    return { version, delivery: result.delivery };
  }

  const raw =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  return {
    version,
    delivery: raw ? coerceDeliveryForDisplay(raw, version) : null,
    errors: result.errors,
  };
}

/**
 * List every `v<N>` delivery for a job, with parsed records and validation errors.
 * Missing deliveries directory → empty list (not an error).
 */
export function listJobDeliveries(job: JobRecord, store: JobStore): JobDeliveriesView {
  const versions = listDeliveryVersionsOnDisk(store, job.id);
  const pointer = readLatestPointer(store, job.id);
  const latest =
    pointer ??
    (versions.length > 0 ? versions[versions.length - 1] : null) ??
    (typeof job.delivery_version === "number" ? job.delivery_version : null);
  if (versions.length === 0) {
    return { job_id: job.id, latest_version: latest, versions: [] };
  }
  const requires = sopRequiresForJob(job, store);
  return {
    job_id: job.id,
    latest_version: latest,
    versions: versions.map((version) => readDeliveryVersionView(job, store, version, requires)),
  };
}

function assetMimeForPath(filePath: string): string | undefined {
  return DELIVERY_ASSET_MIME[extname(filePath).toLowerCase()];
}

/**
 * Resolve a screenshot/artifact path for the Delivery tab.
 * Canonical realpath; rejects `..`, symlink escape, and paths outside the
 * version directory or job cwd. MIME is allowlisted (image/text only).
 */
export function resolveDeliveryAsset(
  job: JobRecord,
  store: JobStore,
  version: number,
  rawPath: string,
): DeliveryAssetResult {
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, status: 400, error: "Invalid delivery version" };
  }
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return { ok: false, status: 400, error: "Missing asset path" };
  }
  const trimmed = rawPath.trim();
  if (trimmed.includes("\0") || hasDotDotSegment(trimmed)) {
    return { ok: false, status: 400, error: "Asset path is not allowed" };
  }

  let versionDir: string;
  try {
    versionDir = store.deliveryVersionDir(job.id, version);
  } catch (err) {
    if (err instanceof AxiError) {
      return { ok: false, status: 400, error: err.message };
    }
    throw err;
  }
  if (!existsSync(versionDir)) {
    return { ok: false, status: 404, error: "Delivery version not found" };
  }

  const candidates: string[] = [];
  if (trimmed.startsWith("/")) {
    candidates.push(resolve(trimmed));
  } else {
    candidates.push(resolve(versionDir, trimmed));
    if (job.cwd) candidates.push(resolve(job.cwd, trimmed));
  }

  const roots = collectAllowedRoots({ versionDir, cwd: job.cwd });
  let sawEscape = false;
  let sawForbiddenMime = false;

  for (const candidate of candidates) {
    if (!existsSync(candidate)) {
      if (trimmed.startsWith("/") && !isInsideAnyRoot(roots, resolve(trimmed))) {
        sawEscape = true;
      }
      continue;
    }
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      return { ok: false, status: 403, error: "Asset path could not be resolved" };
    }
    if (!isInsideAnyRoot(roots, real)) {
      sawEscape = true;
      continue;
    }
    try {
      if (!statSync(real).isFile()) {
        return { ok: false, status: 400, error: "Asset path is not a file" };
      }
    } catch {
      return { ok: false, status: 403, error: "Asset is not readable" };
    }
    const mime = assetMimeForPath(real);
    if (!mime) {
      sawForbiddenMime = true;
      continue;
    }
    return { ok: true, filePath: real, mime };
  }

  if (sawEscape) {
    return { ok: false, status: 403, error: "Asset path escapes the delivery directory" };
  }
  if (sawForbiddenMime) {
    return { ok: false, status: 403, error: "Asset type is not allowed" };
  }
  if (trimmed.startsWith("/") && !isInsideAnyRoot(roots, resolve(trimmed))) {
    return { ok: false, status: 403, error: "Asset path escapes the delivery directory" };
  }
  return { ok: false, status: 404, error: "Asset not found" };
}

export const DELIVERY_JSON_SCHEMA_PROMPT = `{
  "version": <positive integer matching this delivery version>,
  "summary": "<non-empty string>",
  "status": "ready" | "blocked" | "needs_decision",
  "dev_url": "<optional http(s) localhost/dev URL>",
  "dev_pid": <optional positive integer>,
  "screenshots": [{ "path": "<file under the delivery version directory or job cwd>", "label": "<optional>" }],
  "checks": [{ "name": "<string>", "status": "pass" | "fail" | "skip", "detail": "<optional>" }],
  "diff_stat": "<optional string>",
  "notes": "<optional string>",
  "created_at": "<ISO-8601 timestamp>"
}`;
