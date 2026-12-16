import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { isTerminalStatus } from "../pueue.js";
import type { StructuredOutput } from "../format.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";

export async function steerCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let targetId: string | undefined;
  let file: string | undefined;
  let interrupt = false;
  const promptParts: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--file" || token === "-f") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --file", "VALIDATION_ERROR");
      }
      file = val;
    } else if (token === "--interrupt") {
      interrupt = true;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for steer`, "VALIDATION_ERROR", [
        "crew-axi steer --help",
      ]);
    } else if (!targetId) {
      targetId = token;
    } else {
      promptParts.push(token);
    }
  }

  if (!targetId) {
    throw new AxiError(
      'Missing job ID. Usage: crew-axi steer <id> "<prompt>"',
      "VALIDATION_ERROR",
      ['crew-axi steer c-1 "Change the approach"'],
    );
  }

  const rawParent = ctx.store.getJob(targetId);
  if (!rawParent) {
    throw new AxiError(`Job "${targetId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  const pueueStatus = await ctx.pueue.status().catch(() => undefined);
  const parent = syncJobWithPueue(rawParent, pueueStatus, ctx.store);

  if (parent.mode !== "session" || !parent.session_name) {
    throw new AxiError(
      `Job "${targetId}" was spawned in stateless exec mode and does not support steer.`,
      "VALIDATION_ERROR",
      ["Re-run with --session to enable steer", `crew-axi cancel ${targetId}`],
    );
  }

  let prompt = promptParts.join(" ").trim();
  if (file) {
    const filePath = resolve(ctx.cwd, file);
    if (!existsSync(filePath)) {
      throw new AxiError(`Prompt file not found: ${filePath}`, "VALIDATION_ERROR");
    }
    prompt = readFileSync(filePath, "utf8").trim();
  }
  if (!prompt) {
    throw new AxiError(
      "Missing steer prompt text.",
      "VALIDATION_ERROR",
      [`crew-axi steer ${targetId} "Change the remaining work"`],
    );
  }

  if (interrupt && !isTerminalStatus(parent.status) && parent.pueue_id !== undefined) {
    // Stop the in-flight pueue task so the runner cannot fall back to another
    // agent after acpx cancel. The follow-up job continues on the same session.
    await ctx.pueue.kill([parent.pueue_id]);
    parent.status = "killed";
    parent.ended_at = ctx.now().toISOString();
    ctx.store.saveJob(parent);
  }

  await ctx.pueue.ensureGroup(ctx.config.group, ctx.config.parallel);

  const id = ctx.store.nextJobId();
  const promptPath = ctx.store.writePrompt(id, prompt);
  const outputPath = ctx.store.outputPath(id);

  const child: JobRecord = {
    id,
    tier: parent.tier,
    prompt,
    prompt_path: promptPath,
    output_path: outputPath,
    cwd: parent.cwd,
    mode: "session",
    read_only: parent.read_only,
    timeout: parent.timeout,
    session_name: parent.session_name,
    parent_job_id: parent.id,
    kind: "steer",
    interrupt,
    used_route: parent.used_route,
    created_at: ctx.now().toISOString(),
    status: "queued",
    attempts: [],
  };
  ctx.store.saveJob(child);

  const pueueId = await ctx.pueue.add({
    group: ctx.config.group,
    cwd: parent.cwd,
    label: `${id}:${parent.tier}:steer`,
    command: [...ctx.selfBin, "_run", id],
  });

  child.pueue_id = pueueId;
  ctx.store.saveJob(child);

  const out: StructuredOutput = {
    id,
    parent_id: parent.id,
    session: parent.session_name,
    tier: parent.tier,
    status: "queued",
    interrupt,
    next: [`crew-axi wait ${id}`, `crew-axi read ${id}`],
  };
  return out;
}
