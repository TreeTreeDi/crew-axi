import { AxiError } from "axi-sdk-js";
import { formatDuration, makeExcerpt, type StructuredOutput } from "../format.js";
import { isTerminalStatus } from "../pueue.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export interface ParsedWaitArgs {
  ids: string[];
  any: boolean;
  timeoutSec?: number;
}

export function parseWaitArgs(args: string[]): ParsedWaitArgs {
  const ids: string[] = [];
  let any = false;
  let timeoutSec: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--any") {
      any = true;
    } else if (token === "--all") {
      any = false;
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
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for wait`, "VALIDATION_ERROR", [
        "crew-axi wait --help",
      ]);
    } else {
      ids.push(token);
    }
  }

  return { ids, any, timeoutSec };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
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

  if (parsed.any && jobs.length > 1) {
    // Poll pueue status until any of the target jobs reaches a terminal status
    const deadline = parsed.timeoutSec
      ? Date.now() + parsed.timeoutSec * 1000
      : undefined;
    while (true) {
      const status = await ctx.pueue.status();
      const refreshed = parsed.ids.map((id) => {
        const latest = ctx.store.getJob(id)!;
        return syncJobWithPueue(latest, status, ctx.store);
      });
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
  } else {
    // Default (--all): delegate directly to zero-token blocking `pueue wait`
    const pueueIds = jobs
      .filter((j) => !isTerminalStatus(j.status) && j.pueue_id !== undefined)
      .map((j) => j.pueue_id!);
    if (pueueIds.length > 0) {
      await ctx.pueue.wait(pueueIds, parsed.timeoutSec);
    }
  }

  const statusAfter = await ctx.pueue.status().catch(() => undefined);
  const results = parsed.ids.map((id) => {
    const latest = ctx.store.getJob(id)!;
    const synced = syncJobWithPueue(latest, statusAfter, ctx.store);
    const outputText = ctx.store.readOutput(synced) ?? synced.error ?? "";
    return {
      id: synced.id,
      tier: synced.tier,
      status: synced.status,
      duration: formatDuration(synced.started_at ?? synced.created_at, synced.ended_at),
      excerpt: makeExcerpt(outputText),
    };
  });

  const failedIds = results.filter((r) => r.status === "failed").map((r) => r.id);
  const doneIds = results.filter((r) => r.status === "done").map((r) => r.id);
  const pendingIds = results
    .filter((r) => !isTerminalStatus(r.status))
    .map((r) => r.id);

  const next: string[] = [];
  for (const id of doneIds.slice(0, 3)) {
    next.push(`crew-axi read ${id}`);
  }
  for (const id of failedIds.slice(0, 2)) {
    next.push(`crew-axi read ${id}`);
  }
  if (pendingIds.length > 0) {
    next.push(`crew-axi wait ${pendingIds.join(" ")}`);
  }

  return {
    mode: parsed.any ? "any" : "all",
    results,
    next,
  };
}
