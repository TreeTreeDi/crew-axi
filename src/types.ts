export type JobMode = "exec" | "session";

export type NormalizedJobStatus =
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "killed";

export interface RouteSpec {
  raw: string;
  agent: string;
  model?: string;
  effort?: string;
  options?: Record<string, string>;
}

export interface RouteObjectInput {
  agent: string;
  model?: string;
  effort?: string;
  options?: Record<string, string | number | boolean>;
}

export interface CrewConfig {
  group: string;
  parallel: number;
  default_timeout: number;
  tiers: Record<string, string[]>;
  groups?: Record<string, string[]>;
  tier_notes?: Record<string, string>;
  agents: Record<string, string>;
}

export interface LoadedConfig {
  config: CrewConfig;
  globalPath: string;
  globalExists: boolean;
  projectPath?: string;
  projectExists: boolean;
  sources: {
    group: "default" | "global" | "project";
    parallel: "default" | "global" | "project";
    default_timeout: "default" | "global" | "project";
    tiers: Record<string, "default" | "global" | "project">;
  };
}

export interface AttemptRecord {
  route: string;
  agent: string;
  model?: string;
  effort?: string;
  started_at: string;
  ended_at: string;
  exit_code: number;
  ok: boolean;
  error?: string;
}

export interface JobRecord {
  id: string;
  pueue_id?: number;
  tier: string;
  prompt: string;
  prompt_path: string;
  output_path: string;
  cwd: string;
  mode: JobMode;
  read_only: boolean;
  timeout: number;
  session_name?: string;
  parent_job_id?: string;
  /** Batch identifier shared by jobs dispatched together via `crew-axi fanout`. */
  batch_id?: string;
  /** Single route locked for a fanout member (disables tier fallback). */
  pinned_route?: string;
  /** Vendors excluded from tier route selection (for cross-vendor judging). */
  exclude_vendors?: string[];
  /** Follow-up job created by `crew-axi steer` (mid-flight redirect). */
  kind?: "steer";
  /** When set on a steer job, cancel the in-flight turn before prompting. */
  interrupt?: boolean;
  created_at: string;
  started_at?: string;
  ended_at?: string;
  status: NormalizedJobStatus;
  used_route?: string;
  attempts: AttemptRecord[];
  error?: string;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export type TraceEvent =
  | {
      ts: string;
      kind: "route_start";
      route: string;
      attempt: number;
      total: number;
    }
  | { ts: string; kind: "thought"; text: string }
  | {
      ts: string;
      kind: "tool";
      id: string;
      title: string;
      toolKind?: string;
      status: string;
      detail?: string;
    }
  | {
      ts: string;
      kind: "plan";
      entries: Array<{ content: string; status: string }>;
    }
  | { ts: string; kind: "message"; text: string }
  | { ts: string; kind: "error"; message: string }
  | { ts: string; kind: "done"; route?: string; elapsedSec?: number };

export type ExecFn = (
  command: string,
  args: string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

export type AutomationKind = "schedule" | "hook" | "once";

export type AutomationNotify = "on-attention" | "on-error" | "always" | "never";

export type AutomationRunOutcome =
  | "skipped"
  | "quiet"
  | "attention"
  | "failed"
  | "running";

export interface AutomationRunRecord {
  id: string;
  ts: string;
  outcome: AutomationRunOutcome;
  trigger_source: "schedule" | "hook" | "manual";
  job_id?: string;
  duration_sec?: number;
  summary: string;
  acked?: boolean;
}

export interface AutomationRecord {
  name: string;
  kind: AutomationKind;
  cadence?: string;
  cron?: string;
  once_by?: string;
  tier: string;
  prompt: string;
  cwd: string;
  read_only: boolean;
  reuse_session: boolean;
  precheck?: string;
  precheck_timeout: number;
  missed_grace_minutes: number;
  notify: AutomationNotify;
  on_attention?: string;
  enabled: boolean;
  circuit_breaker_threshold: number;
  consecutive_failures: number;
  tripped: boolean;
  last_job_id?: string;
  last_run_at?: string;
  last_outcome?: AutomationRunOutcome;
  skipped_count: number;
  triggered_count: number;
  created_at: string;
  updated_at: string;
  runs: AutomationRunRecord[];
}
