import { AxiError } from "axi-sdk-js";
import { compactMultica } from "../config.js";
import {
  resolveDeliveryVersion,
  sopJobOutputFields,
  suggestedManagerActions,
  tryReadDeliveryRecord,
} from "../delivery.js";
import { collectDevLiveness } from "../dev-server.js";
import { formatDuration, type StructuredOutput } from "../format.js";
import { MulticaAdapter } from "../multica.js";
import {
  isMulticaJob,
  multicaJobOutputFields,
  syncMulticaJob,
} from "../multica-backend.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export async function statusCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let jobId: string | undefined;
  for (const token of args) {
    if (token === "--json") continue;
    if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for status`, "VALIDATION_ERROR", [
        "crew-axi status --help",
      ]);
    }
    if (!jobId) {
      jobId = token;
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for status`,
        "VALIDATION_ERROR",
        ["crew-axi status <id>"],
      );
    }
  }

  if (!jobId) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi status c-1",
    ]);
  }

  const rawJob = ctx.store.getJob(jobId);
  if (!rawJob) {
    throw new AxiError(`Job "${jobId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  let job = rawJob;
  if (isMulticaJob(job)) {
    const adapter = new MulticaAdapter({ exec: ctx.exec });
    const cfg = compactMultica(ctx.config.multica ?? { enabled: false });
    job = await syncMulticaJob(job, ctx.store, adapter, cfg, ctx.now());
  } else {
    const pueueStatus = await ctx.pueue.status().catch(() => undefined);
    job = syncJobWithPueue(job, pueueStatus, ctx.store);
  }
  const version = resolveDeliveryVersion(ctx.store, job);
  const record = version ? tryReadDeliveryRecord(ctx.store, job.id, version) : undefined;
  const live = await collectDevLiveness(job, ctx.store, {
    dev_url: record?.dev_url,
    dev_pid: record?.dev_pid,
  });

  const out: StructuredOutput = {
    id: job.id,
    tier: job.tier,
    mode: job.mode,
    status: job.status,
    duration: formatDuration(job.started_at ?? job.created_at, job.ended_at),
    ...sopJobOutputFields(job, { dev_url: live.dev_url ?? record?.dev_url }),
    ...multicaJobOutputFields(job),
    ...live,
  };
  if (job.session_name) out.session = job.session_name;
  if (job.used_route) out.used_route = job.used_route;
  const next = suggestedManagerActions(job);
  if (next.length > 0) out.next = next;
  else if (job.status === "queued" || job.status === "running") {
    out.next = [`crew-axi wait ${job.id}`];
  } else {
    out.next = [`crew-axi read ${job.id}`];
  }
  return out;
}
