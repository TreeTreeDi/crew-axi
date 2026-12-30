import { AcpxClient } from "../acpx.js";
import { loadConfig, type ConfigPathOptions } from "../config.js";
import { defaultExec } from "../exec.js";
import { defaultNotify, type NotifyFn } from "../notify.js";
import {
  normalizePueueStatus,
  PueueClient,
  type PueueStatusResponse,
} from "../pueue.js";
import { JobStore } from "../store.js";
import type { CrewConfig, ExecFn, JobRecord, LoadedConfig } from "../types.js";

export interface AppContext {
  cwd: string;
  homeDir?: string;
  loadedConfig: LoadedConfig;
  config: CrewConfig;
  store: JobStore;
  pueue: PueueClient;
  acpx: AcpxClient;
  exec: ExecFn;
  selfBin: string[];
  now: () => Date;
  notify: NotifyFn;
}

export interface CreateContextOptions extends ConfigPathOptions {
  stateDir?: string;
  exec?: ExecFn;
  pueue?: PueueClient;
  acpx?: AcpxClient;
  store?: JobStore;
  selfBin?: string[];
  now?: () => Date;
  notify?: NotifyFn;
}

export function createAppContext(options?: CreateContextOptions): AppContext {
  const cwd = options?.cwd ?? process.cwd();
  const loadedConfig = loadConfig({
    homeDir: options?.homeDir,
    cwd,
    globalConfigPath: options?.globalConfigPath,
  });
  const store =
    options?.store ??
    new JobStore({ stateDir: options?.stateDir, homeDir: options?.homeDir });
  const exec = options?.exec ?? defaultExec;
  const pueue = options?.pueue ?? new PueueClient({ exec });
  const acpx = options?.acpx ?? new AcpxClient({ exec });
  const selfBin = options?.selfBin ?? [process.execPath, process.argv[1]];
  const now = options?.now ?? (() => new Date());
  const notify = options?.notify ?? defaultNotify;

  return {
    cwd,
    homeDir: options?.homeDir,
    loadedConfig,
    config: loadedConfig.config,
    store,
    pueue,
    acpx,
    exec,
    selfBin,
    now,
    notify,
  };
}

export function syncJobWithPueue(
  job: JobRecord,
  pueueStatus: PueueStatusResponse | undefined,
  store: JobStore,
): JobRecord {
  if (!pueueStatus || job.pueue_id === undefined) return job;
  const pTask = pueueStatus.tasks[String(job.pueue_id)];
  if (!pTask) return job;

  const liveStatus = normalizePueueStatus(pTask.status);
  if (liveStatus !== job.status) {
    // Only overwrite when pueue reflects a newer lifecycle state
    if (
      liveStatus === "killed" ||
      liveStatus === "failed" ||
      (liveStatus === "running" && job.status === "queued") ||
      (liveStatus === "done" && (job.status === "queued" || job.status === "running"))
    ) {
      job.status = liveStatus;
      store.saveJob(job);
    }
  }
  return job;
}
