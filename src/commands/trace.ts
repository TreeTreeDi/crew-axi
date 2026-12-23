import { AxiError } from "axi-sdk-js";
import { formatDuration, type StructuredOutput } from "../format.js";
import { isTerminalStatus } from "../pueue.js";
import { summarizeTrace } from "../trace.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

function trimTail(text: string | undefined, maxLen: number): string | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= maxLen) return cleaned;
  return `…${cleaned.slice(-maxLen)}`;
}

export async function traceCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let targetId: string | undefined;
  let limit = 8;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--limit" || token === "-n") {
      const raw = args[++i];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed <= 0 || parsed > 50) {
        throw new AxiError(
          `Invalid --limit value "${raw ?? ""}": expected integer between 1 and 50`,
          "VALIDATION_ERROR",
        );
      }
      limit = parsed;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for trace`, "VALIDATION_ERROR", [
        "crew-axi trace --help",
      ]);
    } else if (!targetId) {
      targetId = token;
    }
  }

  if (!targetId) {
    throw new AxiError(
      "Missing job ID. Usage: crew-axi trace <id> [--limit <N>]",
      "VALIDATION_ERROR",
      ["crew-axi", "crew-axi trace c-1"],
    );
  }

  const rawJob = ctx.store.getJob(targetId);
  if (!rawJob) {
    throw new AxiError(`Job "${targetId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const job = syncJobWithPueue(rawJob, pueueStatus, ctx.store);
  const trace = summarizeTrace(ctx.store.readTrace(job.id));
  const steerable = job.mode === "session" && Boolean(job.session_name);
  const active = !isTerminalStatus(job.status);

  const recentSteps = trace.steps.slice(-limit).map((st) => {
    const entry: Record<string, string> = {
      status: st.status,
      title: st.title,
    };
    if (st.detail && st.detail.trim() && !st.title.includes(st.detail.trim())) {
      entry.detail = st.detail.trim();
    }
    return entry;
  });

  const next: string[] = [];
  if (active) {
    next.push(`crew-axi wait ${job.id} --timeout 300`);
    if (steerable) {
      next.push(`crew-axi steer ${job.id} --interrupt "Stop digging and summarize now"`);
    }
    next.push(`crew-axi cancel ${job.id}`);
  } else {
    next.push(`crew-axi read ${job.id}`);
  }

  const out: StructuredOutput = {
    id: job.id,
    status: job.status,
    tier: job.tier,
    mode: job.mode,
    steerable,
    duration: formatDuration(job.started_at ?? job.created_at, job.ended_at),
    route: trace.currentRoute ?? job.used_route ?? "-",
    event_count: trace.eventCount,
    total_steps: trace.steps.length,
    recent_steps: recentSteps,
  };

  if (trace.plan.length > 0) {
    out.plan = trace.plan;
  }
  const thought = trimTail(trace.thought, 280);
  if (thought) {
    out.latest_thought = thought;
  }
  const output = trimTail(trace.message, 320);
  if (output) {
    out.latest_output = output;
  }
  if (trace.errors.length > 0) {
    out.errors = trace.errors;
  }
  out.next = next;

  return out;
}
