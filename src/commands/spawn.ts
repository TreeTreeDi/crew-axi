import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { inferVendor, parseRoute, resolveTierRoutes } from "../config.js";
import type { StructuredOutput } from "../format.js";
import type { JobRecord } from "../types.js";
import type { AppContext } from "./context.js";

export interface ParsedSpawnArgs {
  tier?: string;
  cwd?: string;
  session: boolean;
  readOnly: boolean;
  timeout?: number;
  file?: string;
  excludeVendors: string[];
  judgeRefs: string[];
  prompt?: string;
}

export function parseSpawnArgs(args: string[]): ParsedSpawnArgs {
  const result: ParsedSpawnArgs = {
    session: false,
    readOnly: false,
    excludeVendors: [],
    judgeRefs: [],
  };
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--tier" || token === "-t") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --tier", "VALIDATION_ERROR", [
          'crew-axi spawn --tier med "Your prompt"',
        ]);
      }
      result.tier = val;
    } else if (token === "--cwd" || token === "-C") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --cwd", "VALIDATION_ERROR");
      }
      result.cwd = val;
    } else if (token === "--session" || token === "-s") {
      result.session = true;
    } else if (token === "--read-only") {
      result.readOnly = true;
    } else if (token === "--timeout") {
      const val = args[++i];
      const parsed = Number(val);
      if (!val || !Number.isFinite(parsed) || parsed <= 0) {
        throw new AxiError(
          `Invalid --timeout value "${val ?? ""}": expected positive seconds`,
          "VALIDATION_ERROR",
        );
      }
      result.timeout = Math.floor(parsed);
    } else if (token === "--file" || token === "-f") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --file", "VALIDATION_ERROR");
      }
      result.file = val;
    } else if (token === "--exclude-vendor") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --exclude-vendor", "VALIDATION_ERROR");
      }
      for (const v of val.split(",")) {
        const clean = v.trim().toLowerCase();
        if (clean) result.excludeVendors.push(clean);
      }
    } else if (token === "--judge") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --judge", "VALIDATION_ERROR");
      }
      for (const ref of val.split(",")) {
        const clean = ref.trim();
        if (clean) result.judgeRefs.push(clean);
      }
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for spawn`, "VALIDATION_ERROR", [
        "crew-axi spawn --help",
      ]);
    } else {
      positionals.push(token);
    }
  }

  if (positionals.length > 0) {
    result.prompt = positionals.join(" ");
  }
  return result;
}

export async function spawnCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseSpawnArgs(args);

  if (!parsed.tier) {
    const tiers = Object.keys(ctx.config.tiers).join(", ");
    throw new AxiError(
      `Missing required flag --tier. Available tiers: ${tiers}`,
      "VALIDATION_ERROR",
      ['crew-axi spawn --tier low "Summarize git status"'],
    );
  }

  const excludeSet = new Set<string>(parsed.excludeVendors);
  for (const ref of parsed.judgeRefs) {
    const batchJobs = ref.startsWith("b-") ? ctx.store.listJobsByBatch(ref) : [];
    const targets = batchJobs.length > 0 ? batchJobs : [ctx.store.getJob(ref)].filter(Boolean);
    if (targets.length === 0) {
      throw new AxiError(
        `Unknown --judge reference "${ref}": no matching batch or job found`,
        "VALIDATION_ERROR",
      );
    }
    for (const tj of targets) {
      if (!tj) continue;
      const routeStr = tj.used_route ?? tj.pinned_route;
      if (routeStr) {
        excludeSet.add(inferVendor(parseRoute(routeStr)));
      }
    }
  }
  const excludeVendors = [...excludeSet];

  // Validate tier exists and at least one route remains after vendor exclusion
  const candidateRoutes = resolveTierRoutes(ctx.config, parsed.tier, excludeVendors);

  let prompt = parsed.prompt?.trim() ?? "";
  if (parsed.file) {
    const filePath = resolve(ctx.cwd, parsed.file);
    if (!existsSync(filePath)) {
      throw new AxiError(
        `Prompt file not found: ${filePath}`,
        "VALIDATION_ERROR",
      );
    }
    prompt = readFileSync(filePath, "utf8").trim();
  }
  if (!prompt) {
    throw new AxiError(
      'Missing prompt text. Pass a prompt string or --file <path>.',
      "VALIDATION_ERROR",
      [`crew-axi spawn --tier ${parsed.tier} "Describe the task"`],
    );
  }

  const jobCwd = resolve(ctx.cwd, parsed.cwd ?? ".");
  const timeout = parsed.timeout ?? ctx.config.default_timeout;
  const mode = parsed.session ? "session" : "exec";

  // Ensure pueue daemon is alive and group exists before allocating job id
  await ctx.pueue.ensureGroup(ctx.config.group, ctx.config.parallel);

  const id = ctx.store.nextJobId();
  const promptPath = ctx.store.writePrompt(id, prompt);
  const outputPath = ctx.store.outputPath(id);
  const sessionName = parsed.session ? `crew-${id}` : undefined;

  const job: JobRecord = {
    id,
    tier: parsed.tier,
    prompt,
    prompt_path: promptPath,
    output_path: outputPath,
    cwd: jobCwd,
    mode,
    read_only: parsed.readOnly,
    timeout,
    session_name: sessionName,
    exclude_vendors: excludeVendors.length > 0 ? excludeVendors : undefined,
    created_at: ctx.now().toISOString(),
    status: "queued",
    attempts: [],
  };
  ctx.store.saveJob(job);

  const pueueId = await ctx.pueue.add({
    group: ctx.config.group,
    cwd: jobCwd,
    label: `${id}:${parsed.tier}`,
    command: [...ctx.selfBin, "_run", id],
  });

  job.pueue_id = pueueId;
  ctx.store.saveJob(job);

  const out: StructuredOutput = {
    id,
    tier: parsed.tier,
    mode,
    status: "queued",
  };
  if (parsed.readOnly) out.read_only = true;
  if (sessionName) out.session = sessionName;
  if (excludeVendors.length > 0) {
    out.excluded_vendors = excludeVendors;
    out.eligible_routes = candidateRoutes.map((r) => r.raw);
  }
  out.next = [`crew-axi wait ${id}`];
  return out;
}
