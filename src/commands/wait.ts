import { AxiError } from "axi-sdk-js";
import { compactMultica } from "../config.js";
import {
  findDeliveryRoot,
  resolveDeliveryVersion,
  sopJobOutputFields,
  suggestedManagerActions,
  tryReadDeliveryRecord,
} from "../delivery.js";
import { formatDuration, makeExcerpt, type StructuredOutput } from "../format.js";
import { MulticaAdapter } from "../multica.js";
import {
  isMulticaJob,
  multicaJobOutputFields,
  syncMulticaJob,
} from "../multica-backend.js";
import { defaultNotify } from "../notify.js";
import { isTerminalStatus, type PueueStatusResponse } from "../pueue.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export interface ParsedWaitArgs {
  ids: string[];
  any: boolean;
  timeoutSec?: number;
  notifyCmd?: string;
}

export function parseWaitArgs(args: string[]): ParsedWaitArgs {
  const ids: string[] = [];
  let any = false;
  let timeoutSec: number | undefined;
  let notifyCmd: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--any") {
      any = true;
    } else if (token === "--all") {
      any = false;
    } else if (token === "--json") {
      // Handled by the CLI wrapper; accepted so direct callers don't fail.
    } else if (token === "--timeout") {
      const val = args[++i];
      const parsed = Number(val);
      if (!val || !Number.isFinite(parsed) || parsed <= 0) {
        throw new AxiError(
          `Invalid --timeout value "${val ?? ""}": expected positive seconds`,
          "VALIDATION_ERROR",
        );
      }
      timeoutSec = Math.floor(parsed);
    } else if (token === "--notify-cmd") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --notify-cmd", "VALIDATION_ERROR", [
          'crew-axi wait c-1 --notify-cmd "notify-send done"',
        ]);
      }
      notifyCmd = val;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for wait`, "VALIDATION_ERROR", [
        "crew-axi wait --help",
      ]);
    } else {
      ids.push(token);
    }
  }

  return { ids, any, timeoutSec, notifyCmd };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function waitResultRow(
  synced: JobRecord,
  ctx: AppContext,
): Record<string, unknown> {
  const outputText = ctx.store.readOutput(synced) ?? synced.error ?? "";
  const root = findDeliveryRoot(synced, ctx.store) ?? synced;
  const version = resolveDeliveryVersion(ctx.store, root);
  const record = version ? tryReadDeliveryRecord(ctx.store, root.id, version) : undefined;
  return {
    id: synced.id,
    tier: synced.tier,
    status: synced.status,
    duration: formatDuration(synced.started_at ?? synced.created_at, synced.ended_at),
    excerpt: makeExcerpt(outputText),
    ...sopJobOutputFields(root, { dev_url: record?.dev_url }),
    ...multicaJobOutputFields(root),
  };
}

export function notifyEnvForJob(job: JobRecord, ctx: AppContext): NodeJS.ProcessEnv {
  const root = findDeliveryRoot(job, ctx.store) ?? job;
  const version = resolveDeliveryVersion(ctx.store, root);
  return {
    CREW_JOB_ID: job.id,
    CREW_STATUS: job.status,
    CREW_DELIVERY_STATUS: root.delivery_status ?? "",
    CREW_DELIVERY_VERSION:
      version !== undefined ? String(version) : root.delivery_version !== undefined
        ? String(root.delivery_version)
        : "",
    CREW_INBOX_REQUIRED:
      root.inbox_required === undefined ? "" : root.inbox_required ? "true" : "false",
  };
}

export async function waitCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseWaitArgs(args);
  if (parsed.ids.length === 0) {
    throw new AxiError(
      "Missing job ID(s) to wait for.",
      "VALIDATION_ERROR",
      ["crew-axi", "crew-axi wait c-1"],
    );
  }

  const jobs: JobRecord[] = parsed.ids.map((id) => {
    const job = ctx.store.getJob(id);
    if (!job) {
      throw new AxiError(`Job "${id}" not found`, "VALIDATION_ERROR", [
        "crew-axi",
      ]);
    }
    return job;
  });

  const adapter = new MulticaAdapter({ exec: ctx.exec });
  const cfg = compactMultica(ctx.config.multica ?? { enabled: false });

  const refresh = async (pueueStatus?: PueueStatusResponse) => {
    const rows: JobRecord[] = [];
    for (const id of parsed.ids) {
      let latest = ctx.store.getJob(id)!;
      if (isMulticaJob(latest)) {
        try {
          latest = await syncMulticaJob(latest, ctx.store, adapter, cfg, ctx.now());
        } catch {
          // Keep last known state; wait loop will retry.
        }
      } else {
        latest = syncJobWithPueue(latest, pueueStatus, ctx.store);
      }
      rows.push(latest);
    }
    return rows;
  };

  const hasMultica = jobs.some(isMulticaJob);
  const deadline = parsed.timeoutSec
    ? Date.now() + parsed.timeoutSec * 1000
    : undefined;

  if (parsed.any && jobs.length > 1) {
    while (true) {
      const status = await ctx.pueue.status().catch(() => undefined);
      const refreshed = await refresh(status);
      if (refreshed.some((j) => isTerminalStatus(j.status))) {
        break;
      }
      if (deadline && Date.now() >= deadline) {
        throw new AxiError(
          `Timed out after ${parsed.timeoutSec}s waiting for any of: ${parsed.ids.join(", ")}`,
          "TIMEOUT",
          [`crew-axi wait --any ${parsed.ids.join(" ")}`],
        );
      }
      await sleep(300);
    }
  } else if (hasMultica) {
    while (true) {
      const status = await ctx.pueue.status().catch(() => undefined);
      const refreshed = await refresh(status);
      if (refreshed.every((j) => isTerminalStatus(j.status))) {
        break;
      }
      if (deadline && Date.now() >= deadline) {
        throw new AxiError(
          `Timed out after ${parsed.timeoutSec}s waiting for: ${parsed.ids.join(", ")}`,
          "TIMEOUT",
          [`crew-axi wait ${parsed.ids.join(" ")}`],
        );
      }
      await sleep(300);
    }
  } else {
    const pueueIds = jobs
      .filter((j) => !isTerminalStatus(j.status) && j.pueue_id !== undefined)
      .map((j) => j.pueue_id!);
    if (pueueIds.length > 0) {
      await ctx.pueue.wait(pueueIds, parsed.timeoutSec);
    }
  }

  const statusAfter = await ctx.pueue.status().catch(() => undefined);
  const syncedJobs = await refresh(statusAfter);
  const results = syncedJobs.map((synced) => waitResultRow(synced, ctx));

  const failedIds = results.filter((r) => r.status === "failed").map((r) => String(r.id));
  const doneIds = results.filter((r) => r.status === "done").map((r) => String(r.id));
  const pendingIds = results
    .filter((r) => !isTerminalStatus(r.status as JobRecord["status"]))
    .map((r) => String(r.id));

  const next: string[] = [];
  for (const job of syncedJobs) {
    if (job.sop_id && (job.delivery_status === "delivered" || job.delivery_status === "blocked")) {
      next.push(...suggestedManagerActions(job).slice(0, 2));
    }
  }
  for (const id of doneIds.slice(0, 3)) {
    const cmd = `crew-axi read ${id}`;
    if (!next.includes(cmd)) next.push(cmd);
  }
  for (const id of failedIds.slice(0, 2)) {
    const cmd = `crew-axi read ${id}`;
    if (!next.includes(cmd)) next.push(cmd);
  }
  if (pendingIds.length > 0) {
    next.push(`crew-axi wait ${pendingIds.join(" ")}`);
  }

  if (parsed.notifyCmd) {
    const notifyJob =
      parsed.any
        ? (syncedJobs.find((j) => isTerminalStatus(j.status)) ?? syncedJobs[0])
        : syncedJobs[0];
    const env = notifyEnvForJob(notifyJob, ctx);
    const notify = ctx.notify ?? defaultNotify;
    const notified = await notify(parsed.notifyCmd, env);
    if (notified.exitCode !== 0) {
      const detail = notified.stderr.trim() ? `: ${notified.stderr.trim()}` : "";
      process.stderr.write(
        `crew-axi: --notify-cmd exited ${notified.exitCode}${detail}\n`,
      );
    }
  }

  return {
    mode: parsed.any ? "any" : "all",
    results,
    next,
  };
}
