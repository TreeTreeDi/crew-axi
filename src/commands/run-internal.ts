import { AxiError } from "axi-sdk-js";
import type { StructuredOutput } from "../format.js";
import { runJobWithFallback } from "../runner.js";
import type { AppContext } from "./context.js";

export async function runInternalCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const jobId = args[0];
  if (!jobId) {
    throw new AxiError(
      "Missing job_id for internal _run command",
      "VALIDATION_ERROR",
    );
  }
  const job = await runJobWithFallback(jobId, {
    store: ctx.store,
    acpx: ctx.acpx,
    config: ctx.config,
    now: ctx.now,
  });
  return {
    id: job.id,
    status: job.status,
    used_route: job.used_route ?? "",
    attempts: job.attempts.length,
  };
}
