import { AxiError } from "axi-sdk-js";
import { applyDeliveryOutcome } from "../delivery.js";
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

  if (job.sop_id && job.status === "done") {
    applyDeliveryOutcome(job, ctx.store);
    ctx.store.saveJob(job);
  }

  const out: StructuredOutput = {
    id: job.id,
    status: job.status,
    used_route: job.used_route ?? "",
    attempts: job.attempts.length,
  };
  if (job.sop_id) {
    out.delivery_status = job.delivery_status ?? "";
    out.delivery_version = job.delivery_version ?? "";
    if (job.delivery_errors) out.delivery_errors = job.delivery_errors;
    if (job.inbox_required !== undefined) out.inbox_required = job.inbox_required;
  }
  return out;
}
