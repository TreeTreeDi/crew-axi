import { AxiError } from "axi-sdk-js";
import { AcpxClient } from "./acpx.js";
import { resolveTierRoutes } from "./config.js";
import { JobStore } from "./store.js";
import type { AttemptRecord, CrewConfig, JobRecord } from "./types.js";

export interface RunnerDeps {
  store: JobStore;
  acpx: AcpxClient;
  config: CrewConfig;
  now?: () => Date;
}

export async function runJobWithFallback(
  jobId: string,
  deps: RunnerDeps,
): Promise<JobRecord> {
  const now = deps.now ?? (() => new Date());
  const job = deps.store.getJob(jobId);
  if (!job) {
    throw new AxiError(`Job "${jobId}" not found`, "VALIDATION_ERROR", [
      "crew-axi",
    ]);
  }

  const routes = resolveTierRoutes(deps.config, job.tier);
  job.status = "running";
  job.started_at = now().toISOString();
  job.attempts = [];
  job.error = undefined;
  deps.store.saveJob(job);

  const errors: string[] = [];

  for (const route of routes) {
    const attemptStart = now().toISOString();
    const res = await deps.acpx.run({
      route,
      cwd: job.cwd,
      mode: job.mode,
      readOnly: job.read_only,
      timeoutSec: job.timeout,
      promptFile: job.prompt_path,
      sessionName: job.session_name,
      customAgents: deps.config.agents,
    });
    const attemptEnd = now().toISOString();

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
      return job;
    }

    const reason =
      res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`;
    attempt.error = reason.slice(0, 400);
    job.attempts.push(attempt);
    errors.push(`${route.raw}: ${attempt.error}`);
    deps.store.saveJob(job);
  }

  job.status = "failed";
  job.ended_at = now().toISOString();
  job.error = `All ${routes.length} routes failed for tier "${job.tier}": ${errors.join(" | ")}`;
  deps.store.writeOutput(job.id, job.error);
  deps.store.saveJob(job);

  throw new AxiError(job.error, "ALL_ROUTES_FAILED", [
    `crew-axi read ${job.id}`,
    "crew-axi doctor",
    "crew-axi config show",
  ]);
}
