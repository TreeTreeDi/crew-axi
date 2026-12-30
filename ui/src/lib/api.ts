export interface RouteObj {
  agent: string;
  model: string;
  effort: string;
  options: string;
}

export interface AgentInfo {
  name: string;
  kind: "builtin" | "custom";
  command?: string;
  installed: boolean;
  enabled: boolean;
  models: string[];
  pickerModels?: string[];
  selectedModels?: string[];
  effortsByModel?: Record<string, string[]>;
}

export interface UiCatalog {
  enabledAgents: string[];
  selectedModels: Record<string, string[]>;
  customModels: Record<string, string[]>;
}

export type SopSource = "global" | "project";
export type SopDeliveryMode = "direct" | "inbox" | "on_demand";

export interface SopListItem {
  id: string;
  name: string;
  description: string;
  requires: string[];
  delivery_mode: SopDeliveryMode;
  source: SopSource;
  isDefault: boolean;
  overridden: boolean;
}

export interface SopDetail extends SopListItem {
  body: string;
  markdown: string;
  previewHtml: string;
}

export interface SopWritePayload {
  id: string;
  name: string;
  description: string;
  requires: string[];
  delivery_mode: SopDeliveryMode;
  body: string;
  scope?: SopSource;
}

export interface MulticaConfig {
  enabled: boolean;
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

export interface AcpxUpdateStatus {
  installed: string | null;
  latest: string | null;
  outdated: boolean;
  checked_at?: string;
  upgrade_cmd: string;
}

export interface ServerState {
  config: {
    group: string;
    parallel: number;
    default_timeout: number;
    default_sop?: string;
    tiers: Record<string, string[]>;
    groups?: Record<string, string[]>;
    tier_notes?: Record<string, string>;
    agents?: Record<string, string>;
    multica?: MulticaConfig;
  };
  catalog: UiCatalog;
  agents: AgentInfo[];
  acpxUpdate?: AcpxUpdateStatus | null;
}

export interface DraftConfig {
  group: string;
  parallel: number;
  default_timeout: number;
  tiers: Record<string, RouteObj[]>;
  groups: Record<string, RouteObj[]>;
  tier_notes: Record<string, string>;
  agents: Record<string, string>;
}

export type JobDeliveryStatus =
  | "pending"
  | "delivered"
  | "validation_failed"
  | "blocked"
  | "revision_requested"
  | "accepted";

export type InboxSource = "local" | "multica";
export type DevLifecycleStatus =
  | "starting"
  | "ready"
  | "idle_stopped"
  | "stopped"
  | "failed";

export type DeliveryRecordStatus = "ready" | "blocked" | "needs_decision";
export type DeliveryCheckStatus = "pass" | "fail" | "skip";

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

export interface DeliveryVersionView {
  version: number;
  delivery: DeliveryRecord | null;
  errors?: string[];
}

export interface JobDeliveriesPayload {
  job_id: string;
  latest_version: number | null;
  versions: DeliveryVersionView[];
}

export interface InboxItem {
  job_id: string;
  title: string;
  prompt: string;
  sop_id?: string;
  sop_name?: string;
  sop_delivery_mode?: SopDeliveryMode;
  delivery_status?: JobDeliveryStatus;
  delivery_version?: number;
  delivery: DeliveryRecord | null;
  delivery_errors?: string[];
  deferred_at?: string;
  source: InboxSource;
  external_url?: string;
  deep_link: string;
  dev_alive?: boolean;
  dev_status?: DevLifecycleStatus;
  dev_pid?: number;
  dev_url?: string;
  dev_restartable?: boolean;
}

export interface InboxPayload {
  items: InboxItem[];
  count: number;
}

export interface JobSummary {
  id: string;
  tier: string;
  status: "running" | "queued" | "done" | "failed" | "killed";
  mode: string;
  prompt: string;
  promptPreview?: string;
  used_route?: string;
  attempts: number;
  duration: string;
  created_at: string;
  started_at?: string;
  ended_at?: string;
  cwd: string;
  error?: string;
  batch_id?: string;
  group_name?: string;
  pinned_route?: string;
  vendor?: string;
  sop_id?: string;
  sop_name?: string;
  sop_delivery_mode?: SopDeliveryMode;
  delivery_status?: JobDeliveryStatus;
  delivery_version?: number;
  delivery_errors?: string[];
  inbox_required?: boolean;
  source?: InboxSource;
  external_url?: string;
  multica_issue_id?: string;
  multica_issue_url?: string;
}

export interface JobsPayload {
  daemonState: "running" | "unreachable";
  counts: { running: number; queued: number; done: number; failed: number; killed: number };
  jobs: JobSummary[];
}

export interface TraceToolStep {
  id: string;
  title: string;
  toolKind?: string;
  status: string;
  detail?: string;
  ts: string;
}

export interface TraceSummary {
  currentRoute?: string;
  thought?: string;
  message?: string;
  messageHtml?: string;
  plan: Array<{ content: string; status: string }>;
  steps: TraceToolStep[];
  errors: string[];
  eventCount: number;
}

export interface JobLogPayload {
  id: string;
  status: string;
  tier: string;
  mode: string;
  used_route?: string;
  duration: string;
  prompt: string;
  attempts: unknown[];
  output: string;
  outputHtml?: string;
  trace?: TraceSummary;
  batch_id?: string;
  group_name?: string;
  pinned_route?: string;
  sop_id?: string;
  sop_name?: string;
  sop_delivery_mode?: SopDeliveryMode;
  delivery_status?: JobDeliveryStatus;
  delivery_version?: number;
  delivery_errors?: string[];
  inbox_required?: boolean;
}

export interface StatsPayload {
  summary: {
    total: number;
    done: number;
    failed: number;
    killed: number;
    running: number;
    queued: number;
    readOnly: number;
    write: number;
    fallbackCount: number;
    successRate: number;
    totalDurationSec: number;
    avgDurationSec: number;
    medianDurationSec: number;
    maxDurationSec: number;
  };
  daily: Array<{ date: string; total: number; done: number; failed: number; killed: number }>;
  routes: Array<{ route: string; total: number; ok: number; fail: number; successRate: number; avgDurationSec: number }>;
  tiers: Array<{ tier: string; total: number; share: number; avgDurationSec: number }>;
  projects: Array<{ name: string; total: number; share: number }>;
}

const win = window as unknown as {
  webkit?: { messageHandlers?: { crewAxi?: { postMessage: (v: unknown) => void } } };
};

export const IS_NATIVE = Boolean(win.webkit?.messageHandlers?.crewAxi);
export const UI_MODE: "popover" | "window" =
  new URLSearchParams(location.search).get("mode") === "window" ? "window" : "popover";

export function postNative(payload: unknown): void {
  if (IS_NATIVE) {
    win.webkit?.messageHandlers?.crewAxi?.postMessage(payload);
  }
}

export function parseRouteStr(raw: string): RouteObj {
  const t = String(raw || "").trim();
  const qIdx = t.indexOf("?");
  const base = qIdx === -1 ? t : t.slice(0, qIdx).trim();
  const options = qIdx === -1 ? "" : t.slice(qIdx + 1).trim();
  const p = base.split(":").map((x) => x.trim());
  return { agent: p[0] || "codex", model: p[1] || "", effort: p[2] || "", options };
}

export function formatRouteObj(r: RouteObj): string {
  let out = (r.agent || "codex").trim();
  if (r.model?.trim()) {
    out += ":" + r.model.trim();
    if (r.effort?.trim()) out += ":" + r.effort.trim();
  } else if (r.effort?.trim()) {
    out += "::" + r.effort.trim();
  }
  if (r.options?.trim()) out += "?" + r.options.trim().replace(/^\?/, "");
  return out;
}

export function inferVendor(r: Pick<RouteObj, "agent" | "model">): string {
  const hay = `${r.agent || ""} ${r.model || ""}`.toLowerCase();
  if (/(?:^|[\s:/_-])(codex|openai|gpt-|o[134](?:$|[\s:/_-]))/.test(hay)) return "openai";
  if (/(?:^|[\s:/_-])(claude|anthropic|sonnet|opus|haiku)/.test(hay)) return "anthropic";
  if (/(?:^|[\s:/_-])(antigravity|gemini|google|agy)/.test(hay)) return "google";
  if (/(?:^|[\s:/_-])(grok|xai)/.test(hay)) return "xai";
  if (/(?:^|[\s:/_-])deepseek/.test(hay)) return "deepseek";
  return (r.agent || "unknown").toLowerCase();
}

export function hydrateDraft(data: ServerState): DraftConfig {
  const tiers: Record<string, RouteObj[]> = {};
  for (const [k, arr] of Object.entries(data.config.tiers || {})) {
    tiers[k] = arr.map(parseRouteStr);
  }
  const groups: Record<string, RouteObj[]> = {};
  for (const [k, arr] of Object.entries(data.config.groups || {})) {
    groups[k] = arr.map(parseRouteStr);
  }
  return {
    group: data.config.group,
    parallel: data.config.parallel,
    default_timeout: data.config.default_timeout,
    tiers,
    groups,
    tier_notes: { ...(data.config.tier_notes || {}) },
    agents: { ...(data.config.agents || {}) },
  };
}

export function draftToPayload(draft: DraftConfig) {
  const tiers: Record<string, string[]> = {};
  for (const [k, arr] of Object.entries(draft.tiers)) tiers[k] = arr.map(formatRouteObj);
  const groups: Record<string, string[]> = {};
  for (const [k, arr] of Object.entries(draft.groups || {})) {
    if (arr.length > 0) groups[k] = arr.map(formatRouteObj);
  }
  const tier_notes: Record<string, string> = {};
  for (const [k, v] of Object.entries(draft.tier_notes || {})) {
    const trimmed = String(v || "").trim();
    if (trimmed && tiers[k]) tier_notes[k] = trimmed;
  }
  return {
    scope: "global",
    group: draft.group,
    parallel: draft.parallel,
    default_timeout: draft.default_timeout,
    tiers,
    groups,
    tier_notes,
    agents: draft.agents,
  };
}

export function draftToYaml(draft: DraftConfig): string {
  const p = draftToPayload(draft);
  const lines = [
    `group: ${p.group}`,
    `parallel: ${p.parallel}`,
    `default_timeout: ${p.default_timeout}`,
    "tiers:",
  ];
  for (const [tKey, rs] of Object.entries(p.tiers)) {
    lines.push(`  ${tKey}:`);
    for (const r of rs) lines.push(`    - ${r}`);
  }
  const groupEntries = Object.entries(p.groups);
  if (groupEntries.length) {
    lines.push("groups:");
    for (const [gKey, rs] of groupEntries) {
      lines.push(`  ${gKey}:`);
      for (const r of rs) lines.push(`    - ${r}`);
    }
  }
  const notes = Object.entries(p.tier_notes);
  if (notes.length) {
    lines.push("tier_notes:");
    for (const [k, v] of notes) lines.push(`  ${k}: ${JSON.stringify(v)}`);
  }
  const ag = Object.entries(p.agents);
  if (ag.length) {
    lines.push("agents:");
    for (const [k, v] of ag) lines.push(`  ${k}: ${v}`);
  }
  return lines.join("\n");
}

export function fmtSec(sec: number): string {
  if (!sec || sec <= 0) return "0s";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return s === 0 ? `${m}m` : `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm === 0 ? `${h}h` : `${h}h ${rm}m`;
}

export function trimThoughtCleanly(text: string): string {
  const raw = text.trim();
  if (!raw) return "";
  // Drop leading half-sentence fragment produced by fixed-length tail slicing
  if (/^[、，。；：！？,.;:!?)）\]】]/.test(raw)) {
    const nlIdx = raw.indexOf("\n");
    if (nlIdx !== -1 && nlIdx < raw.length - 12) return raw.slice(nlIdx + 1).trim();
    const stopIdx = raw.search(/[。！？\n]/);
    if (stopIdx !== -1 && stopIdx < raw.length - 12) return raw.slice(stopIdx + 1).trim();
  }
  return raw;
}

export function dedupeStepDetail(title: string, detail?: string): string | undefined {
  if (!detail) return undefined;
  const d = detail.trim();
  if (!d) return undefined;
  if (title.includes(d)) return undefined;
  const base = d.split("/").pop();
  if (base && base.length > 6 && title.includes(base) && title.includes("`")) {
    return undefined;
  }
  return d;
}

export async function apiFetchState(): Promise<ServerState> {
  const res = await fetch("/api/state");
  if (!res.ok) throw new Error("Failed to load config");
  return res.json();
}

export async function apiFetchJobs(): Promise<JobsPayload> {
  const res = await fetch("/api/jobs");
  if (!res.ok) throw new Error("Failed to load jobs");
  return res.json();
}

export async function apiFetchJobLog(id: string): Promise<JobLogPayload> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/log`);
  if (!res.ok) throw new Error("Failed to load log");
  return res.json();
}

export async function apiFetchJobDeliveries(id: string): Promise<JobDeliveriesPayload> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/deliveries`);
  if (!res.ok) throw new Error("Failed to load deliveries");
  return res.json();
}

export async function apiFetchInbox(): Promise<InboxPayload> {
  const res = await fetch("/api/inbox");
  if (!res.ok) throw new Error("Failed to load inbox");
  return res.json();
}

async function inboxAction(
  id: string,
  action: "accept" | "revise" | "defer",
  body?: Record<string, unknown>,
): Promise<InboxPayload> {
  const res = await fetch(`/api/inbox/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json()) as { error?: string; inbox?: InboxPayload };
  if (!res.ok) throw new Error(data.error || "Inbox action failed");
  if (!data.inbox) throw new Error("Inbox action failed");
  return data.inbox;
}

export async function apiInboxAccept(id: string, note?: string): Promise<InboxPayload> {
  return inboxAction(id, "accept", note ? { note } : {});
}

export async function apiInboxRevise(id: string, feedback: string): Promise<InboxPayload> {
  return inboxAction(id, "revise", { feedback });
}

export async function apiInboxDefer(id: string): Promise<InboxPayload> {
  return inboxAction(id, "defer");
}

export interface DevStatusPayload {
  id: string;
  status: DevLifecycleStatus;
  dev_alive: boolean;
  url?: string;
  pid?: number;
  pgid?: number;
  port?: number;
  log_tail?: string;
  restartable: boolean;
  error?: string;
}

export async function apiFetchDevStatus(id: string): Promise<DevStatusPayload> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/dev/status`);
  const data = (await res.json()) as DevStatusPayload & { error?: string };
  if (!res.ok) throw new Error(data.error || "Failed to load Dev status");
  return data;
}

export async function apiRestartDev(id: string): Promise<{
  ok: boolean;
  url?: string;
  status?: string;
  inbox?: InboxPayload;
  error?: string;
}> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/dev/restart`, { method: "POST" });
  const data = (await res.json()) as {
    ok?: boolean;
    url?: string;
    status?: string;
    inbox?: InboxPayload;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "Failed to restart Dev");
  return { ok: true, url: data.url, status: data.status, inbox: data.inbox };
}

export function deliveryAssetUrl(jobId: string, version: number, relPath: string): string {
  const q = new URLSearchParams({ path: relPath });
  return `/api/jobs/${encodeURIComponent(jobId)}/deliveries/v${version}/asset?${q.toString()}`;
}

export function jobShowsDelivery(job: Pick<JobSummary, "sop_id" | "delivery_status" | "delivery_version">): boolean {
  return Boolean(job.sop_id || job.delivery_status || job.delivery_version);
}

export async function apiCancelJob(id: string): Promise<{ ok: boolean; jobs?: JobsPayload }> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  if (!res.ok) throw new Error("Cancel failed");
  return res.json();
}

export async function apiFetchStats(range: "7d" | "30d" | "all"): Promise<StatsPayload> {
  const res = await fetch(`/api/stats?range=${encodeURIComponent(range)}`);
  if (!res.ok) throw new Error("Failed to load stats");
  return res.json();
}

export async function apiSaveConfig(draft: DraftConfig): Promise<{
  ok: boolean;
  pueueSynced: boolean;
  skillSynced: boolean;
  state: ServerState;
}> {
  const res = await fetch("/api/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draftToPayload(draft)),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Save failed");
  return data;
}

export async function apiSaveCatalog(catalog: UiCatalog): Promise<{ catalog: UiCatalog; agents: AgentInfo[] }> {
  const res = await fetch("/api/catalog", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(catalog),
  });
  if (!res.ok) throw new Error("Catalog update failed");
  return res.json();
}

export async function apiFetchSops(): Promise<{ default_sop: string | null; sops: SopListItem[] }> {
  const res = await fetch("/api/sops");
  if (!res.ok) throw new Error("Failed to load SOPs");
  return res.json();
}

export async function apiFetchSop(id: string, scope?: SopSource): Promise<SopDetail> {
  const q = scope ? `?scope=${encodeURIComponent(scope)}` : "";
  const res = await fetch(`/api/sops/${encodeURIComponent(id)}${q}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load SOP");
  return data;
}

export async function apiCreateSop(payload: SopWritePayload): Promise<SopDetail> {
  const res = await fetch("/api/sops", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to create SOP");
  return data.sop;
}

export async function apiUpdateSop(id: string, payload: Omit<SopWritePayload, "id"> & { id?: string }): Promise<SopDetail> {
  const res = await fetch(`/api/sops/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to update SOP");
  return data.sop;
}

export async function apiDuplicateSop(id: string, newId?: string, scope?: SopSource): Promise<SopDetail> {
  const res = await fetch(`/api/sops/${encodeURIComponent(id)}/duplicate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: newId, scope }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to duplicate SOP");
  return data.sop;
}

export async function apiDeleteSop(id: string, scope?: SopSource): Promise<{ sops: SopListItem[] }> {
  const q = scope ? `?scope=${encodeURIComponent(scope)}` : "";
  const res = await fetch(`/api/sops/${encodeURIComponent(id)}${q}`, { method: "DELETE" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to delete SOP");
  return data;
}

export async function apiSetDefaultSop(id: string | null): Promise<{ default_sop?: string; sops: SopListItem[] }> {
  const res = await fetch("/api/sops/default", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to set default SOP");
  return data;
}

export async function apiPreviewMarkdown(markdown: string): Promise<string> {
  const res = await fetch("/api/sops/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ markdown }),
  });
  if (!res.ok) return "";
  const data = (await res.json()) as { html?: string };
  return data.html ?? "";
}

export const EMPTY_MULTICA: MulticaConfig = { enabled: false };

export async function apiFetchMulticaConfig(): Promise<MulticaConfig> {
  const res = await fetch("/api/multica/config");
  if (!res.ok) throw new Error("Failed to load Multica config");
  const data = (await res.json()) as { config?: MulticaConfig };
  return data.config ?? { ...EMPTY_MULTICA };
}

export async function apiSaveMulticaConfig(config: MulticaConfig): Promise<MulticaConfig> {
  const res = await fetch("/api/multica/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope: "global", ...config }),
  });
  const data = (await res.json()) as { error?: string; config?: MulticaConfig };
  if (!res.ok) throw new Error(data.error || "Failed to save Multica config");
  return data.config ?? config;
}

export async function apiTestMulticaConnection(config: MulticaConfig): Promise<MulticaConnectionResult> {
  const res = await fetch("/api/multica/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const data = (await res.json()) as MulticaConnectionResult & { error?: string };
  if (!res.ok) {
    return {
      ok: false,
      cli_found: false,
      message: data.error || data.message || "Connection test failed",
      details: data.details,
    };
  }
  return data;
}

export async function apiProbeAgent(agent: string): Promise<{ agents?: AgentInfo[]; probe?: { detail?: string } }> {
  const res = await fetch("/api/probe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent }),
  });
  return res.json();
}

export async function apiUpgradeAcpx(): Promise<{ ok: boolean; acpxUpdate?: AcpxUpdateStatus }> {
  const res = await fetch("/api/acpx/upgrade", { method: "POST" });
  const data = (await res.json()) as { ok?: boolean; acpxUpdate?: AcpxUpdateStatus; error?: string };
  if (!res.ok) throw new Error(data.error || "Upgrade failed");
  return { ok: true, acpxUpdate: data.acpxUpdate };
}

export interface AutomationRunItem {
  id: string;
  ts: string;
  outcome: "skipped" | "quiet" | "attention" | "failed" | "running";
  trigger_source: "schedule" | "hook" | "manual";
  job_id?: string;
  duration_sec?: number;
  summary: string;
  acked?: boolean;
}

export interface AutomationItem {
  name: string;
  kind: "schedule" | "hook" | "once";
  cadence?: string;
  cron?: string;
  once_by?: string;
  tier: string;
  prompt: string;
  cwd: string;
  read_only: boolean;
  reuse_session: boolean;
  precheck?: string;
  missed_grace_minutes: number;
  notify: "on-attention" | "on-error" | "always" | "never";
  enabled: boolean;
  circuit_breaker_threshold: number;
  consecutive_failures: number;
  tripped: boolean;
  last_job_id?: string;
  last_run_at?: string;
  last_outcome?: AutomationRunItem["outcome"];
  skipped_count: number;
  triggered_count: number;
  runs: AutomationRunItem[];
}

export interface AutomationsPayload {
  skippedTotal: number;
  triggeredTotal: number;
  attentionCount: number;
  savedPct: number;
  items: AutomationItem[];
}

export async function apiFetchAutomations(): Promise<AutomationsPayload> {
  const res = await fetch("/api/automations");
  if (!res.ok) throw new Error("Failed to load automations");
  return res.json();
}

export async function apiRunAutomation(name: string): Promise<{ ok: boolean; result?: { job_id?: string } }> {
  const res = await fetch(`/api/automations/${encodeURIComponent(name)}/run`, { method: "POST" });
  if (!res.ok) throw new Error("Run failed");
  return res.json();
}

export async function apiToggleAutomation(name: string): Promise<{ ok: boolean; item: AutomationItem }> {
  const res = await fetch(`/api/automations/${encodeURIComponent(name)}/toggle`, { method: "POST" });
  if (!res.ok) throw new Error("Toggle failed");
  return res.json();
}

export async function apiAckAutomation(name: string): Promise<{ ok: boolean; item: AutomationItem }> {
  const res = await fetch(`/api/automations/${encodeURIComponent(name)}/ack`, { method: "POST" });
  if (!res.ok) throw new Error("Ack failed");
  return res.json();
}

export interface CreateAutomationInput {
  name: string;
  kind: "schedule" | "hook" | "once";
  every?: string;
  once_by?: string;
  tier: string;
  prompt: string;
  precheck?: string;
  cwd?: string;
  allow_write?: boolean;
}

export async function apiCreateAutomation(input: CreateAutomationInput): Promise<{ ok: boolean }> {
  const res = await fetch("/api/automations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Create failed");
  return data;
}
