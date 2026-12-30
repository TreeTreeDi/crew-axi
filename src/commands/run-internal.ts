import { AxiError } from "axi-sdk-js";
import { applyDeliveryOutcome, findDeliveryRoot } from "../delivery.js";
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
    homeDir: ctx.homeDir,
    now: ctx.now,
  });

  const root = findDeliveryRoot(job, ctx.store);
  const shouldValidate =
    job.status === "done" &&
    Boolean(root?.sop_id) &&
    (job.id === root!.id || job.kind === "revise");

  if (shouldValidate && root) {
    applyDeliveryOutcome(root, ctx.store);
    ctx.store.saveJob(root);
  }

  const deliveryJob = shouldValidate && root ? root : job;
  const out: StructuredOutput = {
    id: job.id,
    status: job.status,
    used_route: job.used_route ?? "",
    attempts: job.attempts.length,
  };
  if (deliveryJob.sop_id) {
    out.delivery_status = deliveryJob.delivery_status ?? "";
    out.delivery_version = deliveryJob.delivery_version ?? "";
    if (deliveryJob.delivery_errors) out.delivery_errors = deliveryJob.delivery_errors;
    if (deliveryJob.inbox_required !== undefined) out.inbox_required = deliveryJob.inbox_required;
  }
  return out;
}
