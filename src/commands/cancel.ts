import { AxiError } from "axi-sdk-js";
import { resolveTierRoutes } from "../config.js";
import type { StructuredOutput } from "../format.js";
import { cancelMulticaJob, isMulticaJob } from "../multica-backend.js";
import { isTerminalStatus } from "../pueue.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export async function cancelCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const ids: string[] = [];
  for (const token of args) {
    if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for cancel`, "VALIDATION_ERROR", [
        "crew-axi cancel --help",
      ]);
    }
    ids.push(token);
  }

  if (ids.length === 0) {
    throw new AxiError("Missing job ID(s) to cancel.", "VALIDATION_ERROR", [
      "crew-axi",
      "crew-axi cancel c-1",
    ]);
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const results: Array<{ id: string; outcome: string }> = [];
  const toKillPueueIds: number[] = [];

  for (const id of ids) {
    const rawJob = ctx.store.getJob(id);
    if (!rawJob) {
      throw new AxiError(`Job "${id}" not found`, "VALIDATION_ERROR", [
        "crew-axi",
      ]);
    }
    const job = syncJobWithPueue(rawJob, pueueStatus, ctx.store);
    if (isTerminalStatus(job.status)) {
      results.push({ id, outcome: `already_finished (${job.status})` });
      continue;
    }

    if (isMulticaJob(job)) {
      await cancelMulticaJob(job, ctx).catch(() => undefined);
    }

    if (job.mode === "session" && job.session_name) {
      const routes = resolveTierRoutes(ctx.config, job.tier);
      if (routes[0]) {
        await ctx.acpx
          .cancel({
            route: routes[0],
            cwd: job.cwd,
            sessionName: job.session_name,
            customAgents: ctx.config.agents,
          })
          .catch(() => undefined);
      }
    }

    if (job.pueue_id !== undefined) {
      toKillPueueIds.push(job.pueue_id);
    }
    job.status = "killed";
    job.ended_at = ctx.now().toISOString();
    ctx.store.saveJob(job);
    results.push({ id, outcome: "cancelled" });
  }

  if (toKillPueueIds.length > 0) {
    await ctx.pueue.kill(toKillPueueIds);
  }

  return {
    cancelled: results,
    next: ["crew-axi"],
  };
}
