import {
  computeAutomationOverview,
  syncAutomationRecord,
} from "../automations.js";
import { truncatePrompt, type StructuredOutput } from "../format.js";
import { tryReconcileMulticaJobs } from "../multica-backend.js";
import type { PueueStatusResponse } from "../pueue.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export async function homeCommand(
  _args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let pueueStatus: PueueStatusResponse | undefined;
  let daemonState: "running" | "unreachable" = "running";
  try {
    pueueStatus = await ctx.pueue.status();
  } catch {
    daemonState = "unreachable";
  }

  await tryReconcileMulticaJobs(ctx);

  const jobs = ctx.store
    .listJobs()
    .map((j) => syncJobWithPueue(j, pueueStatus, ctx.store));

  const counts = {
    running: 0,
    queued: 0,
    done: 0,
    failed: 0,
    killed: 0,
  };
  for (const job of jobs) {
    counts[job.status] = (counts[job.status] ?? 0) + 1;
  }

  const groupParallel =
    pueueStatus?.groups[ctx.config.group]?.parallel_tasks ?? ctx.config.parallel;

  const activeJobs = jobs.filter(
    (j) => j.status === "running" || j.status === "queued",
  );
  const recentDone = jobs
    .filter((j) => j.status === "done" || j.status === "failed")
    .slice(0, 5);

  const visibleJobs =
    activeJobs.length > 0 ? activeJobs.slice(0, 12) : recentDone;

  const next: string[] = [];
  if (daemonState === "unreachable") {
    next.push("crew-axi doctor");
  }
  if (activeJobs.length > 0) {
    const ids = activeJobs.slice(0, 6).map((j) => j.id).join(" ");
    next.push(`crew-axi wait ${ids}`);
  }
  if (recentDone.length > 0) {
    next.push(`crew-axi read ${recentDone[0].id}`);
  }
  if (jobs.length === 0) {
    const defaultTier = Object.keys(ctx.config.tiers)[0] ?? "low";
    next.push(`crew-axi spawn --tier ${defaultTier} "Describe your task"`);
    next.push("crew-axi doctor");
  }

  const out: StructuredOutput = {
    queue: `${ctx.config.group} (parallel=${groupParallel}, daemon=${daemonState})`,
    tiers: Object.keys(ctx.config.tiers),
    counts: `running=${counts.running}, queued=${counts.queued}, done=${counts.done}, failed=${counts.failed}`,
  };

  const automations = ctx.store
    .listAutomations()
    .map((a) => syncAutomationRecord(a, ctx.store, pueueStatus));
  if (automations.length > 0) {
    const ov = computeAutomationOverview(automations);
    out.automations = `${automations.filter((a) => a.enabled && !a.tripped).length}/${automations.length} active (attention=${ov.attentionCount}, saved=${ov.savedPct}%)`;
  }

  if (visibleJobs.length === 0) {
    out.jobs = [];
    out.empty = "No jobs yet. Spawn a subagent task to get started.";
  } else {
    out.jobs = visibleJobs.map((j) => ({
      id: j.id,
      tier: j.tier,
      status: j.status,
      prompt: truncatePrompt(j.prompt),
    }));
  }

  out.next = next;
  return out;
}
