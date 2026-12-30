import { writeSync } from "node:fs";
import { AxiError } from "axi-sdk-js";
import { AcpxClient } from "./acpx.js";
import {
  checkAcpxUpdate,
  diagnoseRouteError,
  extractErrorSummary,
} from "./acpx-update.js";
import { parseRoute, resolveTierRoutes } from "./config.js";
import { JobStore } from "./store.js";
import type { AttemptRecord, CrewConfig, JobRecord, RouteSpec } from "./types.js";

/** Unbuffered stdout so `pueue log` shows status lines while the job is still running. */
export function defaultRunnerLog(line: string): void {
  writeSync(1, `${line}\n`);
}

export interface RunnerDeps {
  store: JobStore;
  acpx: AcpxClient;
  config: CrewConfig;
  homeDir?: string;
  now?: () => Date;
  log?: (line: string) => void;
}

async function maybeDiagnoseFailure(
  rawText: string,
  deps: RunnerDeps,
): Promise<string | null> {
  if (!rawText) return null;
  const acpxVer =
    typeof deps.acpx.version === "function"
      ? await deps.acpx.version().catch(() => ({ installed: false as const, version: undefined }))
      : { installed: false as const, version: undefined };
  const status = await checkAcpxUpdate({
    installedVersion: acpxVer.version ?? null,
    homeDir: deps.homeDir,
    cacheOnly: true,
    now: deps.now,
  });
  return diagnoseRouteError(rawText, status);
}

function resolveSteerRoute(job: JobRecord, config: CrewConfig): RouteSpec {
  if (job.used_route) return parseRoute(job.used_route);
  const route = resolveTierRoutes(config, job.tier)[0];
  if (!route) {
    throw new AxiError(
      `Tier "${job.tier}" has no routes to steer with`,
      "VALIDATION_ERROR",
      ["crew-axi config show"],
    );
  }
  return route;
}

async function runSteerJob(
  job: JobRecord,
  deps: RunnerDeps,
  now: () => Date,
  emit: (line: string) => void,
): Promise<JobRecord> {
  const route = resolveSteerRoute(job, deps.config);
  const startDate = now();
  emit(
    `[crew-axi] ${job.id} steer${job.interrupt ? " --interrupt" : ""} session=${job.session_name} route=${route.raw}`,
  );
  deps.store.appendTrace(job.id, {
    ts: startDate.toISOString(),
    kind: "route_start",
    route: route.raw,
    attempt: 1,
    total: 1,
  });
  const res = await deps.acpx.steerSession({
    route,
    cwd: job.cwd,
    readOnly: job.read_only,
    timeoutSec: job.timeout,
    sessionName: job.session_name ?? "default",
    promptFile: job.prompt_path,
    interrupt: job.interrupt === true,
    customAgents: deps.config.agents,
  });
  const endDate = now();
  const elapsedSec = Math.max(
    0,
    Math.round((endDate.getTime() - startDate.getTime()) / 1000),
  );
  const attempt: AttemptRecord = {
    route: route.raw,
    agent: route.agent,
    model: route.model,
    effort: route.effort,
    started_at: startDate.toISOString(),
    ended_at: endDate.toISOString(),
    exit_code: res.exitCode,
    ok: res.exitCode === 0,
  };

  if (res.exitCode === 0) {
    job.attempts.push(attempt);
    job.used_route = route.raw;
    job.status = "done";
    job.ended_at = attempt.ended_at;
    const cleanOutput = res.stdout.trim();
    deps.store.writeOutput(job.id, cleanOutput);
    deps.store.saveJob(job);
    deps.store.appendTrace(job.id, {
      ts: attempt.ended_at,
      kind: "done",
      route: route.raw,
      elapsedSec,
    });
    emit(
      `[crew-axi] ${job.id} done in ${elapsedSec}s (route=${route.raw}, bytes=${Buffer.byteLength(cleanOutput, "utf8")})`,
    );
    return job;
  }

  const reason = extractErrorSummary(res.stderr, res.stdout, res.exitCode, 400);
  const diagHint = await maybeDiagnoseFailure(`${res.stderr}\n${res.stdout}`, deps);
  attempt.error = reason;
  job.attempts.push(attempt);
  job.status = "failed";
  job.ended_at = attempt.ended_at;
  job.error = diagHint ? `${reason}\n${diagHint}` : reason;
  deps.store.writeOutput(job.id, job.error);
  deps.store.saveJob(job);
  deps.store.appendTrace(job.id, {
    ts: attempt.ended_at,
    kind: "error",
    message: `${route.raw}: ${attempt.error}`,
  });
  emit(
    `[crew-axi] ${job.id} failed in ${elapsedSec}s (route=${route.raw}, exit=${res.exitCode}): ${attempt.error.replace(/\s+/g, " ").slice(0, 160)}`,
  );
  throw new AxiError(job.error, "ALL_ROUTES_FAILED", [
    ...(diagHint ? [diagHint] : []),
    `crew-axi read ${job.id}`,
    "crew-axi doctor",
  ]);
}

export async function runJobWithFallback(
  jobId: string,
  deps: RunnerDeps,
): Promise<JobRecord> {
  const now = deps.now ?? (() => new Date());
  const emit = deps.log ?? defaultRunnerLog;
  const job = deps.store.getJob(jobId);
  if (!job) {
    throw new AxiError(`Job "${jobId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  if (job.kind === "steer") {
    job.status = "running";
    job.started_at = now().toISOString();
    job.attempts = [];
    job.error = undefined;
    deps.store.saveJob(job);
    emit(
      `[crew-axi] ${job.id} start tier=${job.tier} mode=${job.mode} routes=1 cwd=${job.cwd}`,
    );
    return runSteerJob(job, deps, now, emit);
  }

  const routes = job.pinned_route
    ? [parseRoute(job.pinned_route)]
    : resolveTierRoutes(deps.config, job.tier, job.exclude_vendors);
  job.status = "running";
  job.started_at = now().toISOString();
  job.attempts = [];
  job.error = undefined;
  deps.store.saveJob(job);

  emit(
    `[crew-axi] ${job.id} start tier=${job.tier} mode=${job.mode} routes=${routes.length} cwd=${job.cwd}`,
  );

  const errors: string[] = [];

  for (let idx = 0; idx < routes.length; idx++) {
    const route = routes[idx];
    const startDate = now();
    const attemptStart = startDate.toISOString();
    emit(
      `[crew-axi] ${job.id} try ${idx + 1}/${routes.length}: ${route.raw}`,
    );
    deps.store.appendTrace(job.id, {
      ts: attemptStart,
      kind: "route_start",
      route: route.raw,
      attempt: idx + 1,
      total: routes.length,
    });
    const res = await deps.acpx.run({
      route,
      cwd: job.cwd,
      mode: job.mode,
      readOnly: job.read_only,
      timeoutSec: job.timeout,
      promptFile: job.prompt_path,
      sessionName: job.session_name,
      customAgents: deps.config.agents,
      onTraceEvent: (ev) => deps.store.appendTrace(job.id, ev),
    });
    const endDate = now();
    const attemptEnd = endDate.toISOString();
    const elapsedSec = Math.max(
      0,
      Math.round((endDate.getTime() - startDate.getTime()) / 1000),
    );

    const attempt: AttemptRecord = {
      route: route.raw,
      agent: route.agent,
      model: route.model,
      effort: route.effort,
      started_at: attemptStart,
      ended_at: attemptEnd,
      exit_code: res.exitCode,
      ok: res.exitCode === 0,
    };

    if (res.exitCode === 0) {
      job.attempts.push(attempt);
      job.used_route = route.raw;
      job.status = "done";
      job.ended_at = attemptEnd;
      const cleanOutput = res.stdout.trim();
      deps.store.writeOutput(job.id, cleanOutput);
      deps.store.saveJob(job);
      deps.store.appendTrace(job.id, {
        ts: attemptEnd,
        kind: "done",
        route: route.raw,
        elapsedSec,
      });
      emit(
        `[crew-axi] ${job.id} done in ${elapsedSec}s (route=${route.raw}, bytes=${Buffer.byteLength(cleanOutput, "utf8")})`,
      );
      return job;
    }

    const reason = extractErrorSummary(res.stderr, res.stdout, res.exitCode, 400);
    attempt.error = reason;
    job.attempts.push(attempt);
    errors.push(`${route.raw}: ${attempt.error}`);
    deps.store.saveJob(job);
    deps.store.appendTrace(job.id, {
      ts: attemptEnd,
      kind: "error",
      message: `${route.raw}: ${attempt.error}`,
    });
    emit(
      `[crew-axi] ${job.id} failed in ${elapsedSec}s (route=${route.raw}, exit=${res.exitCode}): ${attempt.error.replace(/\s+/g, " ").slice(0, 160)}`,
    );
  }

  const combinedErrors = errors.join(" | ");
  const diagHint = await maybeDiagnoseFailure(combinedErrors, deps);
  job.status = "failed";
  job.ended_at = now().toISOString();
  job.error = `All ${routes.length} routes failed for tier "${job.tier}": ${combinedErrors}${diagHint ? `\n${diagHint}` : ""}`;
  deps.store.writeOutput(job.id, job.error);
  deps.store.saveJob(job);
  emit(`[crew-axi] ${job.id} failed all ${routes.length} routes`);

  throw new AxiError(job.error, "ALL_ROUTES_FAILED", [
    ...(diagHint ? [diagHint] : []),
    `crew-axi read ${job.id}`,
    "crew-axi doctor",
    "crew-axi config show",
  ]);
}
