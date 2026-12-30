import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const ACPX_UPGRADE_CMD = "npm i -g acpx@latest";
export const ACPX_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface AcpxVersionCache {
  latest: string;
  checked_at: string;
}

export interface AcpxUpdateStatus {
  installed: string | null;
  latest: string | null;
  outdated: boolean;
  checked_at?: string;
  upgrade_cmd: string;
}

const MODEL_MISMATCH_RE =
  /(did not advertise that model|model_not_found|unknown model|unsupported model|invalid model|model\s+["'`]?[^\s"'`]+["'`]?\s+(?:not found|is not supported|unavailable)|not advertised)/i;

export function parseSemver(raw?: string | null): [number, number, number] | null {
  if (!raw) return null;
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(raw);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
  ];
}

export function normalizeVersion(raw?: string | null): string | null {
  const parsed = parseSemver(raw);
  return parsed ? `${parsed[0]}.${parsed[1]}.${parsed[2]}` : null;
}

export function isVersionOutdated(
  installed?: string | null,
  latest?: string | null,
): boolean {
  const a = parseSemver(installed);
  const b = parseSemver(latest);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return a[0] < b[0];
  if (a[1] !== b[1]) return a[1] < b[1];
  return a[2] < b[2];
}

export function getAcpxCachePath(homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".cache", "crew-axi", "acpx-version.json");
}

export function readAcpxVersionCache(homeDir?: string): AcpxVersionCache | null {
  const cachePath = getAcpxCachePath(homeDir);
  if (!existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<AcpxVersionCache>;
    if (typeof parsed.latest === "string" && typeof parsed.checked_at === "string") {
      const latest = normalizeVersion(parsed.latest);
      if (latest) return { latest, checked_at: parsed.checked_at };
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

export function writeAcpxVersionCache(
  latest: string,
  opts?: { homeDir?: string; now?: () => Date },
): AcpxVersionCache {
  const normalized = normalizeVersion(latest) ?? latest.trim();
  const entry: AcpxVersionCache = {
    latest: normalized,
    checked_at: (opts?.now ?? (() => new Date()))().toISOString(),
  };
  const cachePath = getAcpxCachePath(opts?.homeDir);
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
  } catch {
    // non-fatal cache write error
  }
  return entry;
}

export function isCacheFresh(
  cache: AcpxVersionCache | null,
  nowMs: number,
  ttlMs = ACPX_CACHE_TTL_MS,
): boolean {
  if (!cache) return false;
  const checkedMs = Date.parse(cache.checked_at);
  return Number.isFinite(checkedMs) && nowMs - checkedMs >= 0 && nowMs - checkedMs < ttlMs;
}

async function defaultFetchLatestAcpx(timeoutMs = 3500): Promise<string | null> {
  try {
    const res = await fetch("https://registry.npmjs.org/acpx/latest", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: unknown };
    return typeof data.version === "string" ? normalizeVersion(data.version) : null;
  } catch {
    return null;
  }
}

export interface CheckAcpxUpdateOptions {
  installedVersion?: string | null;
  homeDir?: string;
  forceRefresh?: boolean;
  /** Never hit the network synchronously; read local cache only. */
  cacheOnly?: boolean;
  /** Override registry lookup (primarily for unit tests). */
  fetchLatest?: () => Promise<string | null>;
  now?: () => Date;
  ttlMs?: number;
}

export async function checkAcpxUpdate(
  opts: CheckAcpxUpdateOptions,
): Promise<AcpxUpdateStatus> {
  const now = opts.now ?? (() => new Date());
  const installed = normalizeVersion(opts.installedVersion);
  const cached = readAcpxVersionCache(opts.homeDir);

  if (
    opts.cacheOnly ||
    (!opts.forceRefresh && isCacheFresh(cached, now().getTime(), opts.ttlMs))
  ) {
    const latest = cached?.latest ?? null;
    return {
      installed,
      latest,
      outdated: isVersionOutdated(installed, latest),
      checked_at: cached?.checked_at,
      upgrade_cmd: ACPX_UPGRADE_CMD,
    };
  }

  const fetcher = opts.fetchLatest ?? defaultFetchLatestAcpx;
  const fetched = await fetcher().catch(() => null);
  if (fetched) {
    const saved = writeAcpxVersionCache(fetched, { homeDir: opts.homeDir, now });
    return {
      installed,
      latest: saved.latest,
      outdated: isVersionOutdated(installed, saved.latest),
      checked_at: saved.checked_at,
      upgrade_cmd: ACPX_UPGRADE_CMD,
    };
  }

  const fallbackLatest = cached?.latest ?? null;
  return {
    installed,
    latest: fallbackLatest,
    outdated: isVersionOutdated(installed, fallbackLatest),
    checked_at: cached?.checked_at,
    upgrade_cmd: ACPX_UPGRADE_CMD,
  };
}

/**
 * Extract a concise error summary preferring the tail of stderr/stdout,
 * where actual runtime/adapter failure messages appear.
 */
export function extractErrorSummary(
  stderr: string,
  stdout: string,
  exitCode: number,
  maxChars = 400,
): string {
  const raw = stderr.trim() || stdout.trim() || `exit code ${exitCode}`;
  if (raw.length <= maxChars) return raw;

  const tailLen = Math.max(40, maxChars - 4);
  let tail = raw.slice(-tailLen);
  const firstNl = tail.indexOf("\n");
  if (firstNl > 0 && firstNl < Math.floor(tailLen * 0.45)) {
    tail = tail.slice(firstNl + 1);
  }
  return `...${tail.trimStart()}`;
}

export function diagnoseRouteError(
  errorText: string,
  updateStatus: AcpxUpdateStatus,
): string | null {
  if (!MODEL_MISMATCH_RE.test(errorText)) return null;
  if (updateStatus.outdated && updateStatus.installed && updateStatus.latest) {
    return `Hint: acpx ${updateStatus.installed} is behind ${updateStatus.latest} (older adapters may not support newer models). Run: ${updateStatus.upgrade_cmd}`;
  }
  if (updateStatus.installed) {
    return `Hint: current acpx (${updateStatus.installed}) adapter did not advertise this model. Run "${updateStatus.upgrade_cmd}" or pin a newer adapter in config.yaml agents.`;
  }
  return `Hint: model not advertised by adapter. Try "${updateStatus.upgrade_cmd}".`;
}
