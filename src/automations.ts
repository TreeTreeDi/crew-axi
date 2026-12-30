import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { AxiError } from "axi-sdk-js";
import type { AppContext } from "./commands/context.js";
import { syncJobWithPueue } from "./commands/context.js";
import { spawnCommand } from "./commands/spawn.js";
import type { PueueStatusResponse } from "./pueue.js";
import type { JobStore } from "./store.js";
import type {
  AutomationRecord,
  AutomationRunOutcome,
  AutomationRunRecord,
} from "./types.js";

const MAX_RUN_HISTORY = 50;
const ATTENTION_RE = /(?:^|\n)\s*(?:ATTENTION\s*:|VERDICT\s*:\s*BLOCK|NEEDS_HUMAN\b)/i;

export function validateAutomationName(name: string): string {
  const clean = name.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(clean)) {
    throw new AxiError(
      `Invalid automation name "${name}": use letters, digits, ".", "_", or "-" (max 64 chars)`,
      "VALIDATION_ERROR",
    );
  }
  return clean;
}

export function parseIntervalSeconds(spec: string): number {
  const m = /^(\d+)\s*([smhd])$/i.exec(spec.trim());
  if (!m) {
    throw new AxiError(
      `Invalid interval "${spec}": expected e.g. 30s, 10m, 2h, 1d`,
      "VALIDATION_ERROR",
    );
  }
  const n = Number.parseInt(m[1], 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new AxiError(`Interval must be positive: "${spec}"`, "VALIDATION_ERROR");
  }
  const unit = m[2].toLowerCase();
  const mult = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86400;
  return n * mult;
}

export function parseMinutes(spec: string): number {
  const m = /^(\d+)\s*m?$/i.exec(spec.trim());
  if (!m) {
    throw new AxiError(
      `Invalid minutes value "${spec}": expected e.g. 15 or 15m`,
      "VALIDATION_ERROR",
    );
  }
  return Number.parseInt(m[1], 10);
}

export function detectAttention(output: string): boolean {
  return ATTENTION_RE.test(output);
}

function summarizeOutput(output: string, fallback: string): string {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return fallback;
  const attn = lines.find((l) => ATTENTION_RE.test(l));
  const picked = attn ?? lines[0];
  return picked.length > 180 ? `${picked.slice(0, 177)}...` : picked;
}

function plistLabel(name: string): string {
  return `com.crew-axi.auto.${name}`;
}

function plistPath(name: string, homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  return join(home, "Library", "LaunchAgents", `${plistLabel(name)}.plist`);
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildLaunchdPlist(record: AutomationRecord, selfBin: string[]): string {
  const label = plistLabel(record.name);
  const args = [...selfBin, "_tick", record.name];
  const interval = record.cadence
    ? parseIntervalSeconds(record.cadence.replace(/^\*\//, ""))
    : 600;
  const programArgs = args
    .map((a) => `    <string>${escapeXml(a)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs}
  </array>
  <key>StartInterval</key>
  <integer>${interval}</integer>
  <key>RunAtLoad</key>
  <false/>
</dict>
</plist>
`;
}

export async function installSystemTrigger(
  record: AutomationRecord,
  ctx: AppContext,
): Promise<void> {
  if (record.kind !== "schedule" || !record.enabled || record.tripped) return;
  if (process.env.CREW_AXI_NO_OS_SCHEDULER === "1") return;
  if (platform() === "darwin") {
    const file = plistPath(record.name);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, buildLaunchdPlist(record, ctx.selfBin), "utf8");
    await ctx.exec("launchctl", ["unload", file]).catch(() => undefined);
    await ctx.exec("launchctl", ["load", file]).catch(() => undefined);
  }
}

export async function uninstallSystemTrigger(
  name: string,
  ctx: AppContext,
): Promise<void> {
  if (process.env.CREW_AXI_NO_OS_SCHEDULER === "1") return;
  if (platform() === "darwin") {
    const file = plistPath(name);
    if (existsSync(file)) {
      await ctx.exec("launchctl", ["unload", file]).catch(() => undefined);
      rmSync(file, { force: true });
    }
  }
}

function appendRun(record: AutomationRecord, run: AutomationRunRecord): void {
  record.runs.push(run);
  if (record.runs.length > MAX_RUN_HISTORY) {
    record.runs = record.runs.slice(-MAX_RUN_HISTORY);
  }
  record.last_run_at = run.ts;
  record.last_outcome = run.outcome;
}

export function syncAutomationRecord(
  record: AutomationRecord,
  store: JobStore,
  pueueStatus?: PueueStatusResponse,
): AutomationRecord {
  let dirty = false;
  for (const run of record.runs) {
    if (run.outcome !== "running" || !run.job_id) continue;
    const jobRaw = store.getJob(run.job_id);
    if (!jobRaw) continue;
    const job = syncJobWithPueue(jobRaw, pueueStatus, store);
    if (job.status === "queued" || job.status === "running") continue;

    dirty = true;
    const startMs = job.started_at ? Date.parse(job.started_at) : Date.parse(job.created_at);
    const endMs = job.ended_at ? Date.parse(job.ended_at) : Date.now();
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      run.duration_sec = Math.round((endMs - startMs) / 1000);
    }

    if (job.status === "done") {
      const output = store.readOutput(job) ?? "";
      const needsAttn =
        record.notify === "always" ||
        (record.notify === "on-attention" && detectAttention(output));
      run.outcome = needsAttn ? "attention" : "quiet";
      run.acked = !needsAttn;
      run.summary = summarizeOutput(output, "Completed silently.");
      record.consecutive_failures = 0;
    } else {
      run.outcome = "failed";
      run.acked = false;
      run.summary = job.error
        ? job.error.slice(0, 180)
        : `Job ${job.id} ended with status ${job.status}.`;
      record.consecutive_failures += 1;
      if (record.consecutive_failures >= record.circuit_breaker_threshold) {
        record.tripped = true;
        record.enabled = false;
      }
    }
    record.last_outcome = run.outcome;
  }

  if (dirty) {
    record.updated_at = new Date().toISOString();
    store.saveAutomation(record);
  }
  return record;
}

export interface TickOptions {
  source: "schedule" | "hook" | "manual";
  skipPrecheck?: boolean;
  payload?: string;
}

export interface TickResult {
  name: string;
  outcome: AutomationRunOutcome;
  job_id?: string;
  summary: string;
}

export async function tickAutomation(
  name: string,
  ctx: AppContext,
  options: TickOptions,
): Promise<TickResult> {
  const existing = ctx.store.getAutomation(name);
  if (!existing) {
    throw new AxiError(`Automation "${name}" not found`, "VALIDATION_ERROR", [
      "crew-axi auto",
    ]);
  }

  let pueueStatus: PueueStatusResponse | undefined;
  try {
    pueueStatus = await ctx.pueue.status();
  } catch {
    pueueStatus = undefined;
  }
  const record = syncAutomationRecord(existing, ctx.store, pueueStatus);
  const nowIso = ctx.now().toISOString();
  const runId = `r-${Date.now().toString(36)}`;

  if (options.source !== "manual" && (!record.enabled || record.tripped)) {
    return {
      name: record.name,
      outcome: "skipped",
      summary: record.tripped ? "Skipped: circuit breaker tripped" : "Skipped: paused",
    };
  }

  // Single-flight guard: skip if last spawned job is still active
  if (record.last_job_id) {
    const prevRaw = ctx.store.getJob(record.last_job_id);
    if (prevRaw) {
      const prev = syncJobWithPueue(prevRaw, pueueStatus, ctx.store);
      if (prev.status === "queued" || prev.status === "running") {
        record.skipped_count += 1;
        const summary = `Skipped: previous job ${prev.id} still ${prev.status}`;
        appendRun(record, {
          id: runId,
          ts: nowIso,
          outcome: "skipped",
          trigger_source: options.source,
          summary,
          acked: true,
        });
        record.updated_at = nowIso;
        ctx.store.saveAutomation(record);
        return { name: record.name, outcome: "skipped", summary };
      }
    }
  }

  // Zero-token precheck gate
  if (record.precheck && !options.skipPrecheck) {
    const pre = await ctx.exec("sh", ["-lc", record.precheck], {
      cwd: record.cwd,
      timeoutMs: record.precheck_timeout * 1000,
    });
    if (pre.exitCode !== 0) {
      record.skipped_count += 1;
      const summary = `Precheck exit ${pre.exitCode} (0-token skipped)`;
      appendRun(record, {
        id: runId,
        ts: nowIso,
        outcome: "skipped",
        trigger_source: options.source,
        summary,
        acked: true,
      });
      record.updated_at = nowIso;
      ctx.store.saveAutomation(record);
      return { name: record.name, outcome: "skipped", summary };
    }
  }

  // Enqueue via standard spawnCommand so tier fallback, Pueue, and trace work identically
  const spawnArgs = ["--tier", record.tier, "--cwd", record.cwd];
  if (record.read_only) spawnArgs.push("--read-only");
  if (record.reuse_session) spawnArgs.push("--session");
  const fullPrompt = options.payload
    ? `${record.prompt}\n\nEvent payload:\n${options.payload}`
    : record.prompt;
  spawnArgs.push(fullPrompt);

  const spawned = await spawnCommand(spawnArgs, ctx);
  const jobId = typeof spawned.id === "string" ? spawned.id : undefined;

  record.triggered_count += 1;
  record.last_job_id = jobId;
  const summary = jobId ? `Dispatched job ${jobId}` : "Dispatched";
  appendRun(record, {
    id: runId,
    ts: nowIso,
    outcome: "running",
    trigger_source: options.source,
    job_id: jobId,
    summary,
    acked: true,
  });

  if (record.kind === "once") {
    record.enabled = false;
    await uninstallSystemTrigger(record.name, ctx);
  }

  record.updated_at = nowIso;
  ctx.store.saveAutomation(record);
  return { name: record.name, outcome: "running", job_id: jobId, summary };
}

export function computeAutomationOverview(items: AutomationRecord[]) {
  let skippedTotal = 0;
  let triggeredTotal = 0;
  let attentionCount = 0;
  for (const a of items) {
    skippedTotal += a.skipped_count;
    triggeredTotal += a.triggered_count;
    const hasOpenAttn = a.runs.some(
      (r) => (r.outcome === "attention" || r.outcome === "failed") && !r.acked,
    );
    if (hasOpenAttn || a.tripped) attentionCount += 1;
  }
  const total = skippedTotal + triggeredTotal;
  const savedPct = total > 0 ? Math.round((skippedTotal / total) * 100) : 0;
  return { skippedTotal, triggeredTotal, attentionCount, savedPct };
}
