import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import {
  inferVendor,
  parseRoute,
  parseRouteListString,
  resolveGroupRoutes,
} from "../config.js";
import { formatDuration, truncateOutput, type StructuredOutput } from "../format.js";
import type { PueueStatusResponse } from "../pueue.js";
import type { JobRecord, RouteSpec } from "../types.js";
import type { AppContext } from "./context.js";
import { syncJobWithPueue } from "./context.js";
import { waitCommand } from "./wait.js";

export async function fanoutCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let groupName: string | undefined;
  let routesRaw: string | undefined;
  let cwd = ctx.cwd;
  let readOnly = false;
  let session = false;
  let timeout: number | undefined;
  let file: string | undefined;
  let waitAll = false;
  let waitTimeout: string | undefined;
  const excludeVendors: string[] = [];
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (tok === "--group" || tok === "-g") {
      groupName = args[++i];
    } else if (tok === "--routes" || tok === "-r") {
      routesRaw = args[++i];
    } else if (tok === "--cwd" || tok === "-C") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --cwd", "VALIDATION_ERROR");
      cwd = resolve(ctx.cwd, v);
    } else if (tok === "--read-only") {
      readOnly = true;
    } else if (tok === "--session" || tok === "-s") {
      session = true;
    } else if (tok === "--timeout") {
      const v = Number(args[++i]);
      if (!Number.isFinite(v) || v <= 0) {
        throw new AxiError("Invalid --timeout value", "VALIDATION_ERROR");
      }
      timeout = Math.floor(v);
    } else if (tok === "--file" || tok === "-f") {
      file = args[++i];
    } else if (tok === "--exclude-vendor") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --exclude-vendor", "VALIDATION_ERROR");
      for (const item of v.split(",")) {
        const clean = item.trim().toLowerCase();
        if (clean) excludeVendors.push(clean);
      }
    } else if (tok === "--wait") {
      waitAll = true;
    } else if (tok === "--wait-timeout") {
      waitTimeout = args[++i];
    } else if (tok.startsWith("-")) {
      throw new AxiError(`Unknown flag "${tok}" for fanout`, "VALIDATION_ERROR", [
        "crew-axi fanout --help",
      ]);
    } else {
      positionals.push(tok);
    }
  }

  let routes: RouteSpec[];
  if (groupName) {
    routes = resolveGroupRoutes(ctx.config, groupName, excludeVendors);
  } else if (routesRaw) {
    const list = parseRouteListString(routesRaw).map((r) => parseRoute(r));
    const banned = new Set(excludeVendors);
    routes =
      banned.size > 0
        ? list.filter((r) => !banned.has(inferVendor(r)) && !banned.has(r.agent.toLowerCase()))
        : list;
    if (routes.length === 0) {
      throw new AxiError(
        "No routes left after applying --exclude-vendor",
        "VALIDATION_ERROR",
      );
    }
  } else {
    throw new AxiError(
      'Missing --group <name> or --routes "<r1, r2>"',
      "VALIDATION_ERROR",
      ['crew-axi fanout --routes "codex:gpt-5.4, grok-build:grok-4.6?fast=true" "Propose a design"'],
    );
  }

  let prompt = positionals.join(" ").trim();
  if (file) {
    const filePath = resolve(ctx.cwd, file);
    if (!existsSync(filePath)) {
      throw new AxiError(`Prompt file not found: ${filePath}`, "VALIDATION_ERROR");
    }
    prompt = readFileSync(filePath, "utf8").trim();
  }
  if (!prompt) {
    throw new AxiError("Missing prompt text for fanout", "VALIDATION_ERROR");
  }

  await ctx.pueue.ensureGroup(ctx.config.group, ctx.config.parallel);

  const batchId = ctx.store.nextBatchId();
  const mode = session ? "session" : "exec";
  const jobTimeout = timeout ?? ctx.config.default_timeout;
  const createdJobs: Array<{ id: string; route: string; vendor: string; status: string }> = [];
  const vendorsUsed = new Set<string>();

  for (const route of routes) {
    const id = ctx.store.nextJobId();
    const promptPath = ctx.store.writePrompt(id, prompt);
    const outputPath = ctx.store.outputPath(id);
    const sessionName = session ? `crew-${id}` : undefined;
    const vendor = inferVendor(route);
    vendorsUsed.add(vendor);

    const job: JobRecord = {
      id,
      tier: groupName ? `group:${groupName}` : "fanout",
      prompt,
      prompt_path: promptPath,
      output_path: outputPath,
      cwd,
      mode,
      read_only: readOnly,
      timeout: jobTimeout,
      session_name: sessionName,
      batch_id: batchId,
      pinned_route: route.raw,
      created_at: ctx.now().toISOString(),
      status: "queued",
      attempts: [],
    };
    ctx.store.saveJob(job);

    const pueueId = await ctx.pueue.add({
      group: ctx.config.group,
      cwd,
      label: `${id}:${batchId}:${vendor}`,
      command: [...ctx.selfBin, "_run", id],
    });
    job.pueue_id = pueueId;
    ctx.store.saveJob(job);
    createdJobs.push({ id, route: route.raw, vendor, status: "queued" });
  }

  if (waitAll) {
    const waitArgs = createdJobs.map((j) => j.id);
    if (waitTimeout) waitArgs.push("--timeout", waitTimeout);
    await waitCommand(waitArgs, ctx);
    return collectCommand([batchId], ctx);
  }

  const vendorList = [...vendorsUsed];
  const idsStr = createdJobs.map((j) => j.id).join(" ");
  return {
    batch_id: batchId,
    group: groupName ?? "inline",
    count: createdJobs.length,
    vendors: vendorList,
    jobs: createdJobs,
    next: [
      `crew-axi wait ${idsStr}`,
      `crew-axi collect ${batchId}`,
      `crew-axi spawn --tier med --read-only --judge ${batchId} "Compare and critique the proposals"`,
    ],
  };
}

export async function collectCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  let full = false;
  const refs: string[] = [];
  for (const tok of args) {
    if (tok === "--full") full = true;
    else if (tok.startsWith("-")) {
      throw new AxiError(`Unknown flag "${tok}" for collect`, "VALIDATION_ERROR");
    } else {
      refs.push(tok);
    }
  }
  if (refs.length === 0) {
    throw new AxiError(
      "Usage: crew-axi collect <batch_id | job_id...> [--full]",
      "VALIDATION_ERROR",
    );
  }

  let pueueStatus: PueueStatusResponse | undefined;
  try {
    pueueStatus = await ctx.pueue.status();
  } catch {
    pueueStatus = undefined;
  }

  const jobs: JobRecord[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const batch = ref.startsWith("b-") ? ctx.store.listJobsByBatch(ref) : [];
    const list = batch.length > 0 ? batch : [ctx.store.getJob(ref)].filter(Boolean);
    for (const j of list) {
      if (!j || seen.has(j.id)) continue;
      seen.add(j.id);
      jobs.push(syncJobWithPueue(j, pueueStatus, ctx.store));
    }
  }

  if (jobs.length === 0) {
    throw new AxiError(`No jobs found for ${refs.join(", ")}`, "VALIDATION_ERROR");
  }

  const vendors = new Set<string>();
  const submissions = jobs.map((j) => {
    const routeStr = j.used_route ?? j.pinned_route ?? j.tier;
    const vendor = j.used_route || j.pinned_route ? inferVendor(parseRoute(routeStr)) : "unknown";
    if (vendor !== "unknown") vendors.add(vendor);
    const rawOut = ctx.store.readOutput(j) ?? j.error ?? "";
    const outInfo = truncateOutput(rawOut, j.id, full);
    return {
      id: j.id,
      route: routeStr,
      vendor,
      status: j.status,
      duration: formatDuration(j.started_at, j.ended_at),
      output_path: j.output_path,
      truncated: outInfo.truncated,
      output: outInfo.content,
    };
  });

  const pending = jobs.filter((j) => j.status === "queued" || j.status === "running");
  const next: string[] = [];
  if (pending.length > 0) {
    next.push(`crew-axi wait ${pending.map((j) => j.id).join(" ")}`);
  }
  const primaryRef = refs[0];
  if (vendors.size > 0) {
    next.push(
      `crew-axi spawn --tier med --read-only --judge ${primaryRef} "Review and compare submissions in ${primaryRef}"`,
    );
  }
  if (!full && submissions.some((s) => s.truncated)) {
    next.push(`crew-axi collect ${refs.join(" ")} --full`);
  }

  return {
    batch: primaryRef.startsWith("b-") ? primaryRef : undefined,
    count: submissions.length,
    done: jobs.filter((j) => j.status === "done").length,
    pending: pending.length,
    failed: jobs.filter((j) => j.status === "failed" || j.status === "killed").length,
    vendors: [...vendors],
    submissions,
    next,
  };
}
