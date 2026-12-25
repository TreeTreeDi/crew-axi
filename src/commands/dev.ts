import { AxiError } from "axi-sdk-js";
import { DEFAULT_DEV_TTL_MINUTES } from "../config.js";
import { findDeliveryRoot } from "../delivery.js";
import {
  readDevServerRecord,
  startDetachedDevServer,
  stopDevServerRecord,
} from "../dev-server.js";
import type { StructuredOutput } from "../format.js";
import { cleanupIdleDevServers, startProjectDevEnv } from "../project-env.js";
import type { AppContext } from "./context.js";

export interface ParsedDevStartArgs {
  id?: string;
  url?: string;
  cwd?: string;
  ttlMinutes?: number;
  auto: boolean;
  command?: string;
  args: string[];
}

export interface ParsedDevStopArgs {
  id?: string;
  expired: boolean;
}

export function parseDevStartArgs(args: string[]): ParsedDevStartArgs {
  const result: ParsedDevStartArgs = { args: [], auto: false };
  const commandParts: string[] = [];
  let seenDashDash = false;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (seenDashDash) {
      commandParts.push(token);
      continue;
    }
    if (token === "--") {
      seenDashDash = true;
      continue;
    }
    if (token === "--json") continue;
    if (token === "--url") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --url", "VALIDATION_ERROR", [
          "crew-axi dev-start c-1 --url http://localhost:5173 -- npm run dev",
        ]);
      }
      result.url = val;
    } else if (token === "--cwd" || token === "-C") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --cwd", "VALIDATION_ERROR");
      }
      result.cwd = val;
    } else if (token === "--ttl") {
      const val = args[++i];
      const parsed = Number(val);
      if (!val || !Number.isInteger(parsed) || parsed < 1) {
        throw new AxiError(
          `Invalid --ttl value "${val ?? ""}": expected a positive integer (minutes)`,
          "VALIDATION_ERROR",
        );
      }
      result.ttlMinutes = parsed;
    } else if (token === "--auto") {
      result.auto = true;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for dev-start`, "VALIDATION_ERROR", [
        "crew-axi dev-start --help",
      ]);
    } else if (!result.id) {
      result.id = token;
    } else {
      commandParts.push(token);
    }
  }

  if (commandParts.length > 0) {
    result.command = commandParts[0];
    result.args = commandParts.slice(1);
  }
  return result;
}

export function parseDevStopArgs(args: string[]): ParsedDevStopArgs {
  const result: ParsedDevStopArgs = { expired: false };
  for (const token of args) {
    if (token === "--json") continue;
    if (token === "--expired") {
      result.expired = true;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for dev-stop`, "VALIDATION_ERROR", [
        "crew-axi dev-stop --help",
      ]);
    } else if (!result.id) {
      result.id = token;
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for dev-stop`,
        "VALIDATION_ERROR",
        ["crew-axi dev-stop <id>", "crew-axi dev-stop --expired"],
      );
    }
  }
  return result;
}

function resolveSopRoot(id: string, ctx: AppContext) {
  const rawJob = ctx.store.getJob(id);
  if (!rawJob) {
    throw new AxiError(`Job "${id}" not found`, "VALIDATION_ERROR", ["crew-axi"]);
  }
  const root = findDeliveryRoot(rawJob, ctx.store);
  if (!root?.sop_id) {
    throw new AxiError(
      `Job "${id}" is not an SOP job and has no tracked dev server.`,
      "VALIDATION_ERROR",
      [`crew-axi read ${id}`],
    );
  }
  return { rawJob, root };
}

export async function devStartCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseDevStartArgs(args);
  if (!parsed.id) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi dev-start c-1 --auto",
      "crew-axi dev-start c-1 --url http://localhost:5173 -- npm run dev",
    ]);
  }

  const { root } = resolveSopRoot(parsed.id, ctx);

  if (parsed.auto) {
    const started = await startProjectDevEnv(root, ctx.store, {
      cwd: parsed.cwd,
      homeDir: ctx.homeDir,
      now: ctx.now,
      ttlMinutes: parsed.ttlMinutes,
    });
    if (!started.ok) {
      throw new AxiError(started.error, "RUNTIME_ERROR", [
        `crew-axi status ${root.id}`,
        `tail ${ctx.store.devLogPath(root.id)}`,
      ]);
    }
    return {
      id: root.id,
      pid: started.record.pid,
      pgid: started.record.pgid,
      url: started.url,
      port: started.port,
      cwd: started.record.cwd,
      started_at: started.record.started_at,
      ttl_minutes: started.record.ttl_minutes,
      status: started.record.status ?? "ready",
      reused: started.reused,
      log: ctx.store.devLogPath(root.id),
      next: [`crew-axi dev-stop ${root.id}`, `crew-axi status ${root.id}`],
    };
  }

  if (!parsed.url) {
    throw new AxiError("Missing --url (or pass --auto).", "VALIDATION_ERROR", [
      "crew-axi dev-start c-1 --auto",
      "crew-axi dev-start c-1 --url http://localhost:5173 -- npm run dev",
    ]);
  }
  if (!parsed.command) {
    throw new AxiError("Missing command. Pass it after `--`, or use --auto.", "VALIDATION_ERROR", [
      "crew-axi dev-start c-1 --auto",
      "crew-axi dev-start c-1 --url http://localhost:5173 -- npm run dev",
    ]);
  }

  const record = startDetachedDevServer({
    store: ctx.store,
    jobId: root.id,
    command: parsed.command,
    args: parsed.args,
    cwd: parsed.cwd ?? root.cwd,
    url: parsed.url,
    ttlMinutes: parsed.ttlMinutes ?? ctx.config.dev_ttl_minutes ?? DEFAULT_DEV_TTL_MINUTES,
    now: ctx.now,
    status: "ready",
  });

  return {
    id: root.id,
    pid: record.pid,
    pgid: record.pgid,
    url: record.url,
    cwd: record.cwd,
    started_at: record.started_at,
    ttl_minutes: record.ttl_minutes,
    status: record.status ?? "ready",
    log: ctx.store.devLogPath(root.id),
    next: [`crew-axi dev-stop ${root.id}`, `crew-axi status ${root.id}`],
  };
}

export async function devStopCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const parsed = parseDevStopArgs(args);
  if (parsed.expired && parsed.id) {
    throw new AxiError(
      "Pass either a job id or --expired, not both.",
      "VALIDATION_ERROR",
      ["crew-axi dev-stop c-1", "crew-axi dev-stop --expired"],
    );
  }
  if (parsed.expired) {
    return cleanupCommand([], ctx);
  }
  if (!parsed.id) {
    throw new AxiError("Missing job ID.", "VALIDATION_ERROR", [
      "crew-axi dev-stop c-1",
      "crew-axi dev-stop --expired",
    ]);
  }

  const { root } = resolveSopRoot(parsed.id, ctx);
  const record = readDevServerRecord(ctx.store, root.id);
  if (!record || record.stopped_at) {
    return {
      id: root.id,
      stopped: false,
      already_stopped: true,
    };
  }
  const stopped = await stopDevServerRecord(ctx.store, root.id, record, { now: ctx.now });
  return {
    id: root.id,
    stopped,
    pid: record.pid,
    pgid: record.pgid,
    url: record.url,
  };
}

export async function cleanupCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  for (const token of args) {
    if (token === "--json") continue;
    if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for cleanup`, "VALIDATION_ERROR", [
        "crew-axi cleanup --help",
      ]);
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for cleanup`,
        "VALIDATION_ERROR",
        ["crew-axi cleanup"],
      );
    }
  }
  const result = await cleanupIdleDevServers(ctx.store, {
    now: ctx.now,
    homeDir: ctx.homeDir,
  });
  return {
    scanned: result.scanned,
    stopped: result.stopped,
    skipped: result.skipped,
  };
}

