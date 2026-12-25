import { existsSync } from "node:fs";
import { AxiError } from "axi-sdk-js";
import {
  resolveDeliveryVersion,
  sopJobOutputFields,
  suggestedManagerActions,
  tryReadDeliveryRecord,
} from "../delivery.js";
import { collectDevLiveness } from "../dev-server.js";
import type { StructuredOutput } from "../format.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export interface ParsedDeliveryArgs {
  id?: string;
  version?: number;
}

export function parseDeliveryArgs(args: string[]): ParsedDeliveryArgs {
  const result: ParsedDeliveryArgs = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--json") {
      continue;
    }
    if (token === "--version") {
      const val = args[++i];
      const parsed = Number(val);
      if (!val || !Number.isInteger(parsed) || parsed < 1) {
        throw new AxiError(
          `Invalid --version value "${val ?? ""}": expected a positive integer`,
          "VALIDATION_ERROR",
          ["crew-axi delivery c-1 --version 1"],
        );
      }
      result.version = parsed;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for delivery`, "VALIDATION_ERROR", [
        "crew-axi delivery --help",
      ]);
    } else if (!result.id) {
      result.id = token;
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for delivery`,
        "VALIDATION_ERROR",
        ["crew-axi delivery <id> [--version <N>]"],
      );
    }
  }
  return result;
}

export async function deliveryCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseDeliveryArgs(args);
  if (!parsed.id) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi delivery c-1",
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
      `Job "${parsed.id}" is not an SOP job and has no delivery record.`,
      "VALIDATION_ERROR",
      [`crew-axi read ${parsed.id}`],
    );
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const job = syncJobWithPueue(rawJob, pueueStatus, ctx.store);

  const version = resolveDeliveryVersion(ctx.store, job, parsed.version);
  if (parsed.version !== undefined && version !== undefined) {
    const jsonPath = ctx.store.deliveryJsonPath(job.id, version);
    if (!existsSync(jsonPath)) {
      throw new AxiError(
        `Delivery version v${version} not found for job "${job.id}"`,
        "NOT_FOUND",
        [`crew-axi delivery ${job.id}`],
      );
    }
  }

  const record = version ? tryReadDeliveryRecord(ctx.store, job.id, version) : undefined;
  let parseError: string | undefined;
  if (version && !record && existsSync(ctx.store.deliveryJsonPath(job.id, version))) {
    parseError = "delivery.json is not valid JSON";
  }
  const live = await collectDevLiveness(job, ctx.store, {
    dev_url: record?.dev_url,
    dev_pid: record?.dev_pid,
  });

  const out: StructuredOutput = {
    id: job.id,
    status: job.status,
    ...sopJobOutputFields(job, { dev_url: live.dev_url ?? record?.dev_url }),
    ...live,
  };
  if (version !== undefined) out.delivery_version = version;
  if (record) {
    out.delivery = record;
    if (record.screenshots) out.screenshots = record.screenshots;
    if (record.checks) out.checks = record.checks;
    if (record.diff_stat !== undefined) out.diff_stat = record.diff_stat;
    if (record.dev_url) out.dev_url = record.dev_url;
  } else if (parseError) {
    out.delivery_errors = [parseError];
  } else if (!version) {
    out.delivery = null;
  } else if (!existsSync(ctx.store.deliveryJsonPath(job.id, version))) {
    out.delivery = null;
  }

  out.next = suggestedManagerActions(job);
  return out;
}
