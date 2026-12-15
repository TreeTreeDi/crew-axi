import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import type { StructuredOutput } from "../format.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";

export async function sendCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let targetId: string | undefined;
  let file: string | undefined;
  const promptParts: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--file" || token === "-f") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --file", "VALIDATION_ERROR");
      }
      file = val;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for send`, "VALIDATION_ERROR", [
        "crew-axi send --help",
      ]);
    } else if (!targetId) {
      targetId = token;
    } else {
      promptParts.push(token);
    }
  }

  if (!targetId) {
    throw new AxiError(
      'Missing job ID. Usage: crew-axi send <id> "<prompt>"',
      "VALIDATION_ERROR",
      ['crew-axi send c-1 "Now add unit tests"'],
    );
  }

  const parent = ctx.store.getJob(targetId);
  if (!parent) {
    throw new AxiError(`Job "${targetId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  if (parent.mode !== "session" || !parent.session_name) {
    throw new AxiError(
      `Job "${targetId}" was spawned in stateless exec mode and does not support follow-up turns.`,
      "VALIDATION_ERROR",
      [
        `crew-axi spawn --tier ${parent.tier} --session "Start a persistent session"`,
      ],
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
      "Missing follow-up prompt text.",
      "VALIDATION_ERROR",
      [`crew-axi send ${targetId} "Continue with step 2"`],
    );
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
    created_at: ctx.now().toISOString(),
    status: "queued",
    attempts: [],
  };
  ctx.store.saveJob(child);

  const pueueId = await ctx.pueue.add({
    group: ctx.config.group,
    cwd: parent.cwd,
    label: `${id}:${parent.tier}:send`,
    command: [...ctx.selfBin, "_run", id],
  });

  child.pueue_id = pueueId;
  ctx.store.saveJob(child);

  return {
    id,
    parent_id: parent.id,
    session: parent.session_name,
    tier: parent.tier,
    status: "queued",
    next: [`crew-axi wait ${id}`],
  };
}
