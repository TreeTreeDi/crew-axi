export type JobMode = "exec" | "session";

/**
 * How a finished SOP job is delivered.
 * - `direct`: return to Manager; do not enter Inbox (starter default: review).
 * - `inbox`: enter Inbox when delivery is ready for human review (starter default: development, bugfix).
 * - `on_demand`: enter Inbox only when blocked or a human decision is required.
 *
 * If a custom SOP file omits `delivery_mode`, parse as `direct` when `requires` is empty,
 * otherwise `inbox`.
 */
export type SopDeliveryMode = "direct" | "inbox" | "on_demand";

/**
 * Outcome written by the spawned agent in `delivery.json`.
 * `needs_decision` maps to job `delivery_status: "blocked"`.
 */
export type DeliveryRecordStatus = "ready" | "blocked" | "needs_decision";

export type DeliveryCheckStatus = "pass" | "fail" | "skip";

/**
 * Dual status for SOP jobs only. Execution `status` stays
 * `queued | running | done | failed | killed` for every job.
 * Absent on non-SOP jobs.
 */
export type JobDeliveryStatus =
  | "pending"
  | "delivered"
  | "validation_failed"
  | "blocked"
  | "revision_requested"
  | "accepted";

/** Origin of an Inbox card. Epic C may add `"multica"`. */
export type InboxSource = "local" | "multica";

/**
 * Lifecycle of a tracked project Dev preview (`jobs/<id>/dev-server.json`).
 * `starting` → `ready` → `idle_stopped` (defer / TTL) → `stopped` (accept / stop)
 * or `failed` (spawn/readiness error). Never invent a `ready` URL.
 */
export type DevLifecycleStatus =
  | "starting"
  | "ready"
  | "idle_stopped"
  | "stopped"
  | "failed";

/**
 * When crew-axi may auto-stop a tracked preview.
 * - `stop_on_accept`: stop on accept; idle TTL / defer still idle-stop.
 * - `idle_ttl`: idle-stop on defer and when `idle_ttl_minutes` elapses.
 * - `manual`: never auto-stop (explicit `dev-stop` / restart only).
 */
export type DevCleanupPolicy = "stop_on_accept" | "idle_ttl" | "manual";

export interface DeliveryScreenshot {
  path: string;
  label?: string;
}

export interface DeliveryCheck {
  name: string;
  status: DeliveryCheckStatus;
  detail?: string;
}

export interface DeliveryRecord {
  version: number;
  summary: string;
  status: DeliveryRecordStatus;
  dev_url?: string;
  dev_pid?: number;
  screenshots?: DeliveryScreenshot[];
  checks?: DeliveryCheck[];
  diff_stat?: string;
  notes?: string;
  created_at: string;
}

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

/**
 * Optional Multica execution backend. OFF by default.
 * When omitted or `enabled: false`, crew-axi is 100% standalone:
 * no Multica CLI calls, no Factory binding, no 4-slot assumptions.
 */
export interface MulticaConfig {
  enabled: boolean;
  /** Official Multica CLI path. Default `"multica"` (PATH lookup). */
  cli_bin?: string;
  server_url?: string;
  workspace?: string;
  default_project?: string;
  default_agent?: string;
  issue_template?: string;
}

export interface MulticaConnectionResult {
  ok: boolean;
  cli_found: boolean;
  cli_version?: string;
  server_reachable?: boolean;
  workspace?: string;
  message: string;
  details?: string;
}

/** C2+ issue handle returned by the official Multica CLI. */
export interface MulticaIssueRef {
  id: string;
  identifier?: string;
  title?: string;
  url?: string;
  project?: string;
  status?: string;
}

/** C3+ run status returned by the official Multica CLI. */
export interface MulticaRunStatus {
  id: string;
  issue_id?: string;
  status: string;
  agent?: string;
  started_at?: string;
  ended_at?: string;
  error?: string;
}

export type ExecutionBackend = "local" | "multica";

/** Inputs for official `multica issue create`. */
export interface MulticaCreateIssueInput {
  title: string;
  description: string;
  project?: string;
  workspace?: string;
  /** Agent or member name (`--assignee` / `--to`). */
  assignee?: string;
  /** Alias of `assignee` — no 4-slot binding. */
  agent?: string;
  /** Idempotency key embedded as a description marker. */
  dedupKey: string;
  status?: string;
}

/** Combined Issue + latest Run snapshot used by C3/C4 sync. */
export interface MulticaIssueStatus {
  issue: MulticaIssueRef;
  run?: MulticaRunStatus;
  description?: string;
  comments?: string[];
}

export interface CrewConfig {
  group: string;
  parallel: number;
  default_timeout: number;
  /**
   * Idle TTL for detached SOP preview servers, in minutes.
   * Used when `crew-axi dev-start` omits `--ttl`. Default: 60.
   */
  dev_ttl_minutes: number;
  tiers: Record<string, string[]>;
  groups?: Record<string, string[]>;
  tier_notes?: Record<string, string>;
  agents: Record<string, string>;
  /** Display/config default only. Never auto-applied when `--sop` is omitted. */
  default_sop?: string;
  /** Optional. Omitted or `enabled: false` means zero Multica dependency. */
  multica?: MulticaConfig;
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
    dev_ttl_minutes: "default" | "global" | "project";
    default_sop: "default" | "global" | "project";
    multica: "default" | "global" | "project";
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
  /** Follow-up job created by `crew-axi steer` or `crew-axi revise`. */
  kind?: "steer" | "revise";
  /** When set on a steer job, cancel the in-flight turn before prompting. */
  interrupt?: boolean;
  /** Snapshot id of the SOP used at spawn. Absent on non-SOP jobs. */
  sop_id?: string;
  /** SOP display name captured at spawn. Absent on non-SOP jobs. */
  sop_name?: string;
  /** Resolved SOP delivery mode captured at spawn. Absent on non-SOP jobs. */
  sop_delivery_mode?: SopDeliveryMode;
  /** SOP jobs only. `pending` until `delivery.json` is strictly validated. */
  delivery_status?: JobDeliveryStatus;
  /** SOP jobs only. Current delivery version (`1`, `2`, …). */
  delivery_version?: number;
  /** Present when `delivery_status` is `validation_failed`. */
  delivery_errors?: string[];
  /**
   * SOP jobs only. Computed from `sop_delivery_mode` + delivery outcome:
   * `direct` → false; `inbox` → true on delivered/blocked;
   * `on_demand` → true only when blocked / needs_decision.
   */
  inbox_required?: boolean;
  /** SOP jobs only. Latest Manager revision feedback. */
  revision_feedback?: string;
  /** SOP jobs only. Set when `delivery_status` is `accepted`. */
  accepted_at?: string;
  /** Optional note recorded by `crew-axi accept --note`. */
  accepted_note?: string;
  /**
   * Crew Inbox: ISO timestamp set by Defer. Deferred cards sort to the back
   * of the Inbox queue. Absent when the card has not been deferred.
   */
  deferred_at?: string;
  /** Inbox origin. Defaults to `"local"` when omitted. */
  source?: InboxSource;
  /** Optional remote review URL (Epic C / Multica). */
  external_url?: string;
  /**
   * SOP jobs only. Mirror of the tracked preview lifecycle in
   * `jobs/<id>/dev-server.json`. Absent when no preview has been started.
   */
  dev_status?: DevLifecycleStatus;
  /** Mapped Multica Issue id / identifier (Epic C2–C4). */
  multica_issue_id?: string;
  /** Canonical Multica Issue URL (also copied to `external_url`). */
  multica_issue_url?: string;
  /** Latest Multica run / task id for this job (multi-Run on one Issue). */
  multica_run_id?: string;
  /** Idempotency key stored as a marker on the Multica Issue. */
  multica_dedup_key?: string;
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
