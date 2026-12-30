import { AxiError } from "axi-sdk-js";
import { suggestedManagerActions } from "../delivery.js";
import { stopTrackedDevServerForJob } from "../dev-server.js";
import type { StructuredOutput } from "../format.js";
import { acceptMulticaIssue, isMulticaJob } from "../multica-backend.js";
import { resolveProjectEnv, shouldAutoStopDevServer } from "../project-env.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export interface ParsedAcceptArgs {
  id?: string;
  note?: string;
}

export function parseAcceptArgs(args: string[]): ParsedAcceptArgs {
  const result: ParsedAcceptArgs = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--json") continue;
    if (token === "--note") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --note", "VALIDATION_ERROR", [
          'crew-axi accept c-1 --note "Looks good"',
        ]);
      }
      result.note = val;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for accept`, "VALIDATION_ERROR", [
        "crew-axi accept --help",
      ]);
    } else if (!result.id) {
      result.id = token;
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for accept`,
        "VALIDATION_ERROR",
        ["crew-axi accept <id> [--note \"<text>\"]"],
      );
    }
  }
  return result;
}

export async function acceptCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseAcceptArgs(args);
  if (!parsed.id) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi accept c-1",
    ]);
  }

  const rawJob = ctx.store.getJob(parsed.id);
  if (!rawJob) {
    throw new AxiError(`Job "${parsed.id}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  if (!rawJob.sop_id) {
    throw new AxiError(
      `Job "${parsed.id}" is not an SOP job and cannot be accepted.`,
      "VALIDATION_ERROR",
      [`crew-axi read ${parsed.id}`],
    );
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const job = syncJobWithPueue(rawJob, pueueStatus, ctx.store);

  const applyStop = async (target: typeof job): Promise<StructuredOutput> => {
    const env = resolveProjectEnv({ cwd: target.cwd, homeDir: ctx.homeDir });
    const out: StructuredOutput = {
      id: target.id,
      delivery_status: "accepted",
      inbox_required: false,
      accepted_at: target.accepted_at ?? "",
      next: suggestedManagerActions(target),
    };
    if (target.accepted_note) out.accepted_note = target.accepted_note;
    if (!shouldAutoStopDevServer(env.cleanup_policy, "accept")) {
      return out;
    }
    const stop = await stopTrackedDevServerForJob(target, ctx.store, { now: ctx.now });
    if (stop.dev_pid !== undefined) out.dev_pid = stop.dev_pid;
    if (stop.dev_url) out.dev_url = stop.dev_url;
    if (stop.stopped) {
      out.dev_stopped = true;
      target.dev_status = "stopped";
      ctx.store.saveJob(target);
    }
    return out;
  };

  if (job.delivery_status === "accepted") {
    const out = await applyStop(job);
    out.already_accepted = true;
    return out;
  }

  const acceptedAt = ctx.now().toISOString();
  job.delivery_status = "accepted";
  job.accepted_at = acceptedAt;
  job.inbox_required = false;
  if (parsed.note) job.accepted_note = parsed.note;
  ctx.store.saveJob(job);

  if (isMulticaJob(job)) {
    await acceptMulticaIssue(job, ctx).catch(() => undefined);
  }

  return applyStop(job);
}
