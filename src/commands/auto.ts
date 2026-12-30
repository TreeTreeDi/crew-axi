import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import {
  computeAutomationOverview,
  installSystemTrigger,
  parseIntervalSeconds,
  parseMinutes,
  syncAutomationRecord,
  tickAutomation,
  uninstallSystemTrigger,
  validateAutomationName,
} from "../automations.js";
import { resolveTierRoutes } from "../config.js";
import type { StructuredOutput } from "../format.js";
import type { PueueStatusResponse } from "../pueue.js";
import type {
  AutomationKind,
  AutomationNotify,
  AutomationRecord,
} from "../types.js";
import type { AppContext } from "./context.js";

const VALID_NOTIFY: AutomationNotify[] = [
  "on-attention",
  "on-error",
  "always",
  "never",
];

async function loadSyncedAutomations(ctx: AppContext): Promise<AutomationRecord[]> {
  let pueueStatus: PueueStatusResponse | undefined;
  try {
    pueueStatus = await ctx.pueue.status();
  } catch {
    pueueStatus = undefined;
  }
  return ctx.store
    .listAutomations()
    .map((a) => syncAutomationRecord(a, ctx.store, pueueStatus));
}

async function listAutomationsCmd(ctx: AppContext): Promise<StructuredOutput> {
  const items = await loadSyncedAutomations(ctx);
  const overview = computeAutomationOverview(items);
  const out: StructuredOutput = {
    count: items.length,
    attention: overview.attentionCount,
    zero_token_saved: `${overview.savedPct}% (${overview.skippedTotal}/${overview.skippedTotal + overview.triggeredTotal})`,
    automations: items.map((a) => ({
      name: a.name,
      trigger: a.kind === "schedule" ? a.cadence ?? a.cron ?? "schedule" : a.kind,
      tier: a.tier,
      state: a.tripped ? "tripped" : a.enabled ? "active" : "paused",
      skipped: a.skipped_count,
      triggered: a.triggered_count,
      last: a.last_outcome ?? "-",
    })),
  };
  if (items.length === 0) {
    out.empty =
      'No automations configured. Example: crew-axi auto create ci-watch --every 10m --tier low --precheck "cmd" "Prompt"';
  }
  out.next =
    items.length > 0
      ? [`crew-axi auto run ${items[0].name}`, `crew-axi auto runs ${items[0].name}`]
      : ['crew-axi auto create ci-watch --every 10m --tier low "Inspect failing CI"'];
  return out;
}

async function createAutomationCmd(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const nameRaw = args[0];
  if (!nameRaw || nameRaw.startsWith("-")) {
    throw new AxiError(
      'Missing automation name. Usage: crew-axi auto create <name> (--every 10m | --hook | --once --by +20m) --tier <t> "<prompt>"',
      "VALIDATION_ERROR",
    );
  }
  const name = validateAutomationName(nameRaw);
  let kind: AutomationKind | undefined;
  let cadence: string | undefined;
  let cron: string | undefined;
  let onceBy: string | undefined;
  let tier: string | undefined;
  let cwd = ctx.cwd;
  let readOnly = true;
  let reuseSession = false;
  let precheck: string | undefined;
  let precheckTimeout = 30;
  let missedGrace = 15;
  let notify: AutomationNotify = "on-attention";
  let onAttention: string | undefined;
  let file: string | undefined;
  const positionals: string[] = [];

  for (let i = 1; i < args.length; i++) {
    const tok = args[i];
    if (tok === "--every") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --every", "VALIDATION_ERROR");
      parseIntervalSeconds(v);
      kind = "schedule";
      cadence = `*/${v}`;
    } else if (tok === "--cron") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --cron", "VALIDATION_ERROR");
      kind = "schedule";
      cron = v;
      cadence = v;
    } else if (tok === "--hook") {
      kind = "hook";
    } else if (tok === "--once") {
      kind = "once";
    } else if (tok === "--by") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --by", "VALIDATION_ERROR");
      onceBy = v;
    } else if (tok === "--tier" || tok === "-t") {
      tier = args[++i];
    } else if (tok === "--cwd" || tok === "-C") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --cwd", "VALIDATION_ERROR");
      cwd = resolve(ctx.cwd, v);
    } else if (tok === "--allow-write") {
      readOnly = false;
    } else if (tok === "--read-only") {
      readOnly = true;
    } else if (tok === "--reuse-session") {
      reuseSession = true;
    } else if (tok === "--precheck") {
      precheck = args[++i];
    } else if (tok === "--precheck-timeout") {
      const v = Number(args[++i]);
      if (!Number.isFinite(v) || v <= 0) {
        throw new AxiError("Invalid --precheck-timeout", "VALIDATION_ERROR");
      }
      precheckTimeout = Math.floor(v);
    } else if (tok === "--missed-grace") {
      const v = args[++i];
      if (!v) throw new AxiError("Missing value for --missed-grace", "VALIDATION_ERROR");
      missedGrace = parseMinutes(v);
    } else if (tok === "--notify") {
      const v = args[++i] as AutomationNotify | undefined;
      if (!v || !VALID_NOTIFY.includes(v)) {
        throw new AxiError(
          `Invalid --notify "${v ?? ""}": expected ${VALID_NOTIFY.join(" | ")}`,
          "VALIDATION_ERROR",
        );
      }
      notify = v;
    } else if (tok === "--on-attention") {
      onAttention = args[++i];
    } else if (tok === "--file" || tok === "-f") {
      file = args[++i];
    } else if (tok.startsWith("-")) {
      throw new AxiError(`Unknown flag "${tok}" for auto create`, "VALIDATION_ERROR");
    } else {
      positionals.push(tok);
    }
  }

  if (!kind) {
    throw new AxiError(
      "Missing trigger type: specify --every <dur>, --cron <expr>, --hook, or --once",
      "VALIDATION_ERROR",
    );
  }
  if (!tier) {
    throw new AxiError(
      `Missing --tier. Available: ${Object.keys(ctx.config.tiers).join(", ")}`,
      "VALIDATION_ERROR",
    );
  }
  resolveTierRoutes(ctx.config, tier);

  let prompt = positionals.join(" ").trim();
  if (file) {
    const filePath = resolve(ctx.cwd, file);
    if (!existsSync(filePath)) {
      throw new AxiError(`Prompt file not found: ${filePath}`, "VALIDATION_ERROR");
    }
    prompt = readFileSync(filePath, "utf8").trim();
  }
  if (!prompt) {
    throw new AxiError("Missing prompt text for automation", "VALIDATION_ERROR");
  }

  const nowIso = ctx.now().toISOString();
  const record: AutomationRecord = {
    name,
    kind,
    cadence,
    cron,
    once_by: onceBy,
    tier,
    prompt,
    cwd,
    read_only: readOnly,
    reuse_session: reuseSession,
    precheck,
    precheck_timeout: precheckTimeout,
    missed_grace_minutes: missedGrace,
    notify,
    on_attention: onAttention,
    enabled: true,
    circuit_breaker_threshold: 3,
    consecutive_failures: 0,
    tripped: false,
    skipped_count: 0,
    triggered_count: 0,
    created_at: nowIso,
    updated_at: nowIso,
    runs: [],
  };

  ctx.store.saveAutomation(record);
  await installSystemTrigger(record, ctx);

  return {
    name: record.name,
    kind: record.kind,
    trigger: record.cadence ?? record.once_by ?? "hook",
    tier: record.tier,
    read_only: record.read_only,
    precheck: record.precheck ?? "none",
    status: "active",
    next: [`crew-axi auto run ${record.name}`, "crew-axi auto"],
  };
}

export async function autoCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const sub = args[0];
  if (!sub || sub === "list" || sub === "ls") {
    return listAutomationsCmd(ctx);
  }
  if (sub === "create" || sub === "add") {
    return createAutomationCmd(args.slice(1), ctx);
  }

  const name = args[1];
  if (!name) {
    throw new AxiError(`Missing automation name for "auto ${sub}"`, "VALIDATION_ERROR");
  }

  if (sub === "run") {
    const res = await tickAutomation(name, ctx, {
      source: "manual",
      skipPrecheck: true,
    });
    return {
      ...res,
      next: res.job_id ? [`crew-axi trace ${res.job_id}`, `crew-axi wait ${res.job_id}`] : ["crew-axi auto"],
    };
  }

  if (sub === "fire") {
    let payload: string | undefined;
    for (let i = 2; i < args.length; i++) {
      if (args[i] === "--payload") payload = args[++i];
    }
    const res = await tickAutomation(name, ctx, { source: "hook", payload });
    return {
      ...res,
      next: res.job_id ? [`crew-axi wait ${res.job_id}`] : ["crew-axi auto"],
    };
  }

  if (sub === "pause" || sub === "resume") {
    const rec = ctx.store.getAutomation(name);
    if (!rec) throw new AxiError(`Automation "${name}" not found`, "VALIDATION_ERROR");
    rec.enabled = sub === "resume";
    if (sub === "resume") {
      rec.tripped = false;
      rec.consecutive_failures = 0;
    }
    rec.updated_at = ctx.now().toISOString();
    ctx.store.saveAutomation(rec);
    if (rec.enabled) await installSystemTrigger(rec, ctx);
    else await uninstallSystemTrigger(rec.name, ctx);
    return { name: rec.name, state: rec.enabled ? "active" : "paused", next: ["crew-axi auto"] };
  }

  if (sub === "ack") {
    const rec = ctx.store.getAutomation(name);
    if (!rec) throw new AxiError(`Automation "${name}" not found`, "VALIDATION_ERROR");
    for (const r of rec.runs) r.acked = true;
    rec.updated_at = ctx.now().toISOString();
    ctx.store.saveAutomation(rec);
    return { name: rec.name, acked: true, next: ["crew-axi auto"] };
  }

  if (sub === "rm" || sub === "remove") {
    await uninstallSystemTrigger(name, ctx);
    const deleted = ctx.store.deleteAutomation(name);
    return { name, removed: deleted, next: ["crew-axi auto"] };
  }

  if (sub === "runs") {
    const recRaw = ctx.store.getAutomation(name);
    if (!recRaw) throw new AxiError(`Automation "${name}" not found`, "VALIDATION_ERROR");
    const rec = syncAutomationRecord(recRaw, ctx.store);
    let limit = 16;
    for (let i = 2; i < args.length; i++) {
      if (args[i] === "--limit") {
        const v = Number(args[++i]);
        if (Number.isFinite(v) && v > 0) limit = Math.min(50, Math.floor(v));
      }
    }
    const recent = rec.runs.slice(-limit).reverse();
    return {
      name: rec.name,
      total_runs: rec.runs.length,
      runs: recent.map((r) => ({
        ts: r.ts,
        outcome: r.outcome,
        job: r.job_id ?? "-",
        summary: r.summary,
      })),
      next: recent.find((r) => r.job_id)
        ? [`crew-axi read ${recent.find((r) => r.job_id)!.job_id}`]
        : [`crew-axi auto run ${rec.name}`],
    };
  }

  throw new AxiError(
    `Unknown auto subcommand "${sub}". Use: list, create, run, fire, pause, resume, ack, runs, rm`,
    "VALIDATION_ERROR",
  );
}

export async function tickInternalCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const name = args[0];
  if (!name) {
    throw new AxiError("Usage: crew-axi _tick <name>", "VALIDATION_ERROR");
  }
  const res = await tickAutomation(name, ctx, { source: "schedule" });
  return { ...res };
}
