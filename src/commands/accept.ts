import { AxiError } from "axi-sdk-js";
import {
  peekAcceptedDevServer,
  suggestedManagerActions,
} from "../delivery.js";
import type { StructuredOutput } from "../format.js";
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

  if (job.delivery_status === "accepted") {
    const out: StructuredOutput = {
      id: job.id,
      delivery_status: "accepted",
      inbox_required: false,
      accepted_at: job.accepted_at ?? "",
      already_accepted: true,
      next: suggestedManagerActions(job),
    };
    if (job.accepted_note) out.accepted_note = job.accepted_note;
    return out;
  }

  const acceptedAt = ctx.now().toISOString();
  job.delivery_status = "accepted";
  job.accepted_at = acceptedAt;
  job.inbox_required = false;
  if (parsed.note) job.accepted_note = parsed.note;
  ctx.store.saveJob(job);

  // Slice 6: stop keepalive / kill delivery.dev_pid if still running.
  const dev = peekAcceptedDevServer(job, ctx.store);

  const out: StructuredOutput = {
    id: job.id,
    delivery_status: "accepted",
    inbox_required: false,
    accepted_at: acceptedAt,
    next: suggestedManagerActions(job),
  };
  if (job.accepted_note) out.accepted_note = job.accepted_note;
  if (dev.dev_pid !== undefined) out.dev_pid = dev.dev_pid;
  if (dev.dev_url) out.dev_url = dev.dev_url;
  return out;
}
