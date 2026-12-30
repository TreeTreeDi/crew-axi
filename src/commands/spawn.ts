import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { inferVendor, parseRoute, resolveTierRoutes } from "../config.js";
import {
  allocateDeliveryVersion,
  DELIVERY_JSON_SCHEMA_PROMPT,
} from "../delivery.js";
import type { StructuredOutput } from "../format.js";
import {
  multicaJobOutputFields,
  resolveSpawnBackend,
  spawnMulticaJob,
} from "../multica-backend.js";
import {
  getSop,
  listSops,
  parseDeliveryMode,
  snapshotSopForJob,
  type ResolvedSop,
} from "../sops.js";
import type { ExecutionBackend, JobRecord, SopDeliveryMode } from "../types.js";
import type { AppContext } from "./context.js";

export interface SopDeliveryPromptTarget {
  jsonPath: string;
  version: number;
  versionDir: string;
  jobId?: string;
}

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
  sop?: string;
  deliveryMode?: SopDeliveryMode;
  backend?: ExecutionBackend;
}

const SOP_RED_LINES = [
  "Never auto `git push`, merge branches, or deploy to production without explicit authorization.",
  "Do not recursively call `crew-axi`.",
] as const;

const DELIVERY_EXPECTATIONS: Record<SopDeliveryMode, string> = {
  direct: "Return the result to the Manager. Do not enter Inbox.",
  inbox: "When delivery is ready for human review, enter Inbox (include required artifacts).",
  on_demand: "Enter Inbox only when blocked or a human decision is required.",
};

export function injectSopIntoPrompt(
  userPrompt: string,
  sop: Pick<ResolvedSop, "id" | "name" | "description" | "body" | "requires">,
  deliveryMode: SopDeliveryMode,
  target: SopDeliveryPromptTarget,
): string {
  const requiresLine =
    sop.requires.length > 0
      ? sop.requires.map((item) => `- ${item}`).join("\n")
      : "- (none)";
  const redLines = SOP_RED_LINES.map((line) => `- ${line}`).join("\n");
  const description = sop.description.trim()
    ? `${sop.description.trim()}\n\n`
    : "";

  return `# SOP: ${sop.name} (\`${sop.id}\`)

${description}Follow this standing operating procedure for the entire job.

${sop.body.trim()}

## Required artifacts

${requiresLine}

## Delivery

delivery_mode: ${deliveryMode}
${DELIVERY_EXPECTATIONS[deliveryMode]}

Write the delivery record to this exact file when the job is complete:
\`${target.jsonPath}\`

Put screenshots and other artifacts under \`${target.versionDir}\` (for example \`${target.versionDir}/screenshots/\`). Paths in delivery.json must stay inside that version directory or the job working directory — no path traversal.
${
  target.jobId && sop.requires.includes("dev_url")
    ? `
## Dev server keepalive

If you start a local preview, use the detached helper so it survives after this worker exits. Prefer project env auto-start (port isolation + readiness probe):

\`crew-axi dev-start ${target.jobId} --auto\`

Or start a command explicitly:

\`crew-axi dev-start ${target.jobId} --url http://localhost:<port> -- <command>\`

Stop it with \`crew-axi dev-stop ${target.jobId}\` or by accepting the delivery. Do not start a foreground server that dies with this process. Record \`dev_url\` (and \`dev_pid\` if known) in delivery.json. Only record a URL after it actually responds.
`
    : ""
}

Expected JSON schema for \`delivery.json\` (version ${target.version}):

\`\`\`json
${DELIVERY_JSON_SCHEMA_PROMPT}
\`\`\`

Red lines:
${redLines}

## Task

${userPrompt.trim()}
`;
}

export function parseSpawnArgs(args: string[]): ParsedSpawnArgs {
  const result: ParsedSpawnArgs = {
    session: false,
    readOnly: false,
    excludeVendors: [],
    judgeRefs: [],
  };
  const positionals: string[] = [];
  let sessionOverride: boolean | undefined;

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
      sessionOverride = true;
    } else if (token === "--no-session") {
      sessionOverride = false;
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
    } else if (token === "--sop") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --sop", "VALIDATION_ERROR", [
          'crew-axi spawn --sop development --tier med "Your prompt"',
        ]);
      }
      result.sop = val;
    } else if (token === "--json") {
      // Handled by the CLI wrapper; accepted so direct callers don't fail.
    } else if (token === "--delivery-mode") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --delivery-mode", "VALIDATION_ERROR", [
          "Expected direct, inbox, or on_demand",
        ]);
      }
      result.deliveryMode = parseDeliveryMode(val, []);
    } else if (token === "--backend") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --backend", "VALIDATION_ERROR", [
          "Expected local or multica",
        ]);
      }
      if (val !== "local" && val !== "multica") {
        throw new AxiError(
          `Invalid --backend "${val}": expected local or multica`,
          "VALIDATION_ERROR",
          ["crew-axi spawn --backend local --tier low \"Your prompt\""],
        );
      }
      result.backend = val;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for spawn`, "VALIDATION_ERROR", [
        "crew-axi spawn --help",
      ]);
    } else {
      positionals.push(token);
    }
  }

  if (result.deliveryMode && !result.sop) {
    throw new AxiError(
      "--delivery-mode requires --sop",
      "VALIDATION_ERROR",
      [
        'crew-axi spawn --sop development --delivery-mode inbox --tier med "Your prompt"',
      ],
    );
  }

  if (sessionOverride !== undefined) {
    result.session = sessionOverride;
  } else if (result.sop) {
    // SOP jobs default to a persistent session so later revise rounds can reuse it.
    result.session = true;
  }

  if (positionals.length > 0) {
    result.prompt = positionals.join(" ");
  }
  return result;
}

function sopPathOptions(ctx: AppContext) {
  return { homeDir: ctx.homeDir, cwd: ctx.cwd };
}

function resolveSpawnSop(id: string, ctx: AppContext): ResolvedSop {
  const options = sopPathOptions(ctx);
  try {
    return getSop(id, options);
  } catch (err) {
    if (err instanceof AxiError && err.code === "NOT_FOUND") {
      const available = listSops(options)
        .map((item) => item.id)
        .join(", ");
      throw new AxiError(
        available
          ? `SOP "${id}" not found. Available: ${available}`
          : `SOP "${id}" not found`,
        "VALIDATION_ERROR",
        [
          "Project SOPs: .crew-axi/sops/<id>.md (overrides global)",
          "Global SOPs: ~/.config/crew-axi/sops/<id>.md",
        ],
      );
    }
    throw err;
  }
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

  // Resolve SOP before allocating a job id so a missing id does not burn a counter.
  // Never consult config.default_sop — that is display-only unless --sop is passed.
  const sop = parsed.sop ? resolveSpawnSop(parsed.sop, ctx) : undefined;
  const deliveryMode = parsed.deliveryMode ?? sop?.delivery_mode;

  const jobCwd = resolve(ctx.cwd, parsed.cwd ?? ".");
  const timeout = parsed.timeout ?? ctx.config.default_timeout;
  const backend = resolveSpawnBackend(parsed.backend, ctx.config);
  const mode = parsed.session ? "session" : "exec";
  const userPrompt = prompt;

  if (backend !== "multica") {
    // Ensure pueue daemon is alive and group exists before allocating job id
    await ctx.pueue.ensureGroup(ctx.config.group, ctx.config.parallel);
  }

  const id = ctx.store.nextJobId();
  let snapshotPath: string | undefined;
  let delivery: ReturnType<typeof allocateDeliveryVersion> | undefined;
  if (sop && deliveryMode) {
    const snap = snapshotSopForJob(sop.id, id, ctx.store, {
      ...sopPathOptions(ctx),
      deliveryMode,
    });
    delivery = allocateDeliveryVersion(ctx.store, id, 1);
    prompt = injectSopIntoPrompt(prompt, snap.sop, deliveryMode, {
      jsonPath: delivery.deliveryJsonPath,
      version: delivery.version,
      versionDir: delivery.versionDir,
      jobId: id,
    });
    snapshotPath = snap.path;
  }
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
  if (sop && deliveryMode && delivery) {
    job.sop_id = sop.id;
    job.sop_name = sop.name;
    job.sop_delivery_mode = deliveryMode;
    job.delivery_status = "pending";
    job.delivery_version = delivery.version;
    job.inbox_required = false;
  }
  ctx.store.saveJob(job);

  if (backend === "multica") {
    await spawnMulticaJob(job, ctx, userPrompt);
    const latest = ctx.store.getJob(id) ?? job;
    const out: StructuredOutput = {
      id,
      tier: parsed.tier,
      mode,
      status: latest.status,
      backend: "multica",
      ...multicaJobOutputFields(latest),
    };
    if (parsed.readOnly) out.read_only = true;
    if (sop && deliveryMode && delivery) {
      out.sop = sop.id;
      out.sop_name = sop.name;
      out.delivery_mode = deliveryMode;
      out.delivery_status = latest.delivery_status ?? "pending";
      out.delivery_version = latest.delivery_version ?? delivery.version;
      out.delivery_path = delivery.deliveryJsonPath;
      if (snapshotPath) out.sop_snapshot = snapshotPath;
    }
    out.next = [`crew-axi wait ${id}`, `crew-axi sync ${id}`];
    return out;
  }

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
  if (sop && deliveryMode && delivery) {
    out.sop = sop.id;
    out.sop_name = sop.name;
    out.delivery_mode = deliveryMode;
    out.delivery_status = "pending";
    out.delivery_version = delivery.version;
    out.delivery_path = delivery.deliveryJsonPath;
    if (snapshotPath) out.sop_snapshot = snapshotPath;
  }
  out.next = [`crew-axi wait ${id}`];
  return out;
}
