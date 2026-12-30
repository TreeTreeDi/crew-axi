import { AxiError } from "axi-sdk-js";
import {
  allocateDeliveryVersion,
  DELIVERY_JSON_SCHEMA_PROMPT,
  suggestedManagerActions,
} from "../delivery.js";
import type { StructuredOutput } from "../format.js";
import { isMulticaJob, reviseMulticaJob } from "../multica-backend.js";
import { getDevStatus } from "../project-env.js";
import { readJobSopSnapshot } from "../sops.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";
import { enqueueFollowUpJob } from "./send.js";

export interface ParsedReviseArgs {
  id?: string;
  feedback?: string;
}

export function parseReviseArgs(args: string[]): ParsedReviseArgs {
  let id: string | undefined;
  const feedbackParts: string[] = [];
  for (const token of args) {
    if (token === "--json") continue;
    if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for revise`, "VALIDATION_ERROR", [
        "crew-axi revise --help",
      ]);
    }
    if (!id) {
      id = token;
    } else {
      feedbackParts.push(token);
    }
  }
  return { id, feedback: feedbackParts.join(" ").trim() || undefined };
}

export function buildRevisionPrompt(opts: {
  feedback: string;
  jsonPath: string;
  version: number;
  versionDir: string;
  session: boolean;
  sopSnapshot?: string;
}): string {
  const schema = `Expected JSON schema for \`delivery.json\` (version ${opts.version}):

\`\`\`json
${DELIVERY_JSON_SCHEMA_PROMPT}
\`\`\``;

  const deliveryBlock = `## Revision

Manager feedback:
${opts.feedback.trim()}

Write the updated delivery record to this exact file:
\`${opts.jsonPath}\`

Put screenshots and other artifacts under \`${opts.versionDir}\`. Paths in delivery.json must stay inside that version directory or the job working directory — no path traversal.

${schema}`;

  if (opts.session) {
    return `${deliveryBlock}

Apply the feedback, then rewrite delivery.json at the path above.`;
  }

  const snapshot = opts.sopSnapshot?.trim()
    ? `## SOP snapshot

${opts.sopSnapshot.trim()}

`
    : "";

  return `${snapshot}${deliveryBlock}

Apply the feedback against the original task, then rewrite delivery.json at the path above.
`;
}

function assertRevisable(job: JobRecord): void {
  if (!job.sop_id) {
    throw new AxiError(
      `Job "${job.id}" is not an SOP job and cannot be revised.`,
      "VALIDATION_ERROR",
      [`crew-axi send ${job.id} "Follow-up prompt"`],
    );
  }
  if (job.delivery_status === "accepted") {
    throw new AxiError(
      `Job "${job.id}" is already accepted and cannot be revised.`,
      "VALIDATION_ERROR",
      [`crew-axi delivery ${job.id}`],
    );
  }
}

export async function reviseCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseReviseArgs(args);
  if (!parsed.id) {
    throw new AxiError(
      'Missing job ID. Usage: crew-axi revise <id> "<feedback>"',
      "VALIDATION_ERROR",
      ['crew-axi revise c-1 "Fix the padding on the toggle"'],
    );
  }
  if (!parsed.feedback) {
    throw new AxiError(
      "Missing revision feedback text.",
      "VALIDATION_ERROR",
      [`crew-axi revise ${parsed.id} "Describe what to change"`],
    );
  }

  const rawJob = ctx.store.getJob(parsed.id);
  if (!rawJob) {
    throw new AxiError(`Job "${parsed.id}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const job = isMulticaJob(rawJob)
    ? rawJob
    : syncJobWithPueue(rawJob, pueueStatus, ctx.store);
  assertRevisable(job);

  if (isMulticaJob(job)) {
    return reviseMulticaJob(job, parsed.feedback, ctx);
  }

  const allocated = allocateDeliveryVersion(ctx.store, job.id, undefined, {
    updateLatest: false,
  });

  job.delivery_status = "revision_requested";
  job.delivery_version = allocated.version;
  job.revision_feedback = parsed.feedback;
  job.inbox_required = false;
  job.delivery_errors = undefined;
  ctx.store.saveJob(job);

  const prompt = buildRevisionPrompt({
    feedback: parsed.feedback,
    jsonPath: allocated.deliveryJsonPath,
    version: allocated.version,
    versionDir: allocated.versionDir,
    session: job.mode === "session" && Boolean(job.session_name),
    sopSnapshot: readJobSopSnapshot(job.id, ctx.store),
  });

  const child = await enqueueFollowUpJob(job, prompt, ctx, {
    kind: "revise",
    copySop: true,
  });

  const out: StructuredOutput = {
    id: child.id,
    parent_id: job.id,
    status: "queued",
    delivery_status: job.delivery_status,
    delivery_version: allocated.version,
    delivery_path: allocated.deliveryJsonPath,
    inbox_required: false,
    next: suggestedManagerActions(job, child.id),
  };
  if (job.session_name) out.session = job.session_name;
  if (job.sop_id) out.sop_id = job.sop_id;
  const dev = await getDevStatus(job, ctx.store, { homeDir: ctx.homeDir });
  if (dev.dev_alive) {
    out.dev_reused = true;
    if (dev.url) out.dev_url = dev.url;
    if (dev.pid !== undefined) out.dev_pid = dev.pid;
  } else if (dev.restartable) {
    out.dev_restartable = true;
  }
  return out;
}
