import { AxiError } from "axi-sdk-js";
import { sopJobOutputFields, tryReadDeliveryRecord, resolveDeliveryVersion } from "../delivery.js";
import { formatDuration, truncateOutput, type StructuredOutput } from "../format.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export async function readCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let full = false;
  let jobId: string | undefined;

  for (const token of args) {
    if (token === "--full") {
      full = true;
    } else if (token === "--json") {
      // Handled by the CLI wrapper; accepted so direct callers don't fail.
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for read`, "VALIDATION_ERROR", [
        "crew-axi read --help",
      ]);
    } else if (!jobId) {
      jobId = token;
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for read`,
        "VALIDATION_ERROR",
        ["crew-axi read <id> [--full]"],
      );
    }
  }

  if (!jobId) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi",
      "crew-axi read c-1",
    ]);
  }

  const rawJob = ctx.store.getJob(jobId);
  if (!rawJob) {
    throw new AxiError(`Job "${jobId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const job = syncJobWithPueue(rawJob, pueueStatus, ctx.store);

  let rawOutput = ctx.store.readOutput(job);
  if (rawOutput === undefined && job.pueue_id !== undefined) {
    rawOutput = await ctx.pueue.log(job.pueue_id, full).catch(() => "");
  }
  rawOutput = rawOutput ?? job.error ?? "";

  const formatted = truncateOutput(rawOutput, job.id, full);

  const out: StructuredOutput = {
    id: job.id,
    tier: job.tier,
    mode: job.mode,
    status: job.status,
    duration: formatDuration(job.started_at ?? job.created_at, job.ended_at),
  };

  if (job.used_route) out.used_route = job.used_route;
  if (job.attempts.length > 1) {
    out.fallback_attempts = job.attempts.length;
  }
  if (job.session_name) out.session = job.session_name;

  const version = resolveDeliveryVersion(ctx.store, job);
  const record = version ? tryReadDeliveryRecord(ctx.store, job.id, version) : undefined;
  Object.assign(out, sopJobOutputFields(job, { dev_url: record?.dev_url }));

  if (!rawOutput.trim()) {
    out.output =
      job.status === "queued" || job.status === "running"
        ? "(no output yet; job is still in progress)"
        : "(empty output)";
  } else {
    out.output = formatted.content;
  }

  if (formatted.truncated && formatted.hint) {
    out.truncated = formatted.hint;
  }

  const next: string[] = [];
  if (formatted.truncated) {
    next.push(`crew-axi read ${job.id} --full`);
  }
  if (job.status === "queued" || job.status === "running") {
    next.push(`crew-axi wait ${job.id}`);
  }
  if (job.mode === "session" && job.status === "done") {
    next.push(`crew-axi send ${job.id} "Follow-up prompt"`);
  }
  if (job.delivery_status === "delivered" || job.delivery_status === "blocked") {
    next.push(`crew-axi delivery ${job.id}`);
    next.push(`crew-axi accept ${job.id}`);
  }
  if (next.length > 0) out.next = next;

  return out;
}
