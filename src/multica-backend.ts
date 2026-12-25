import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import { compactMultica, isMulticaEnabled } from "./config.js";
import {
  allocateDeliveryVersion,
  applyDeliveryOutcome,
  DELIVERY_JSON_SCHEMA_PROMPT,
  suggestedManagerActions,
} from "./delivery.js";
import type { StructuredOutput } from "./format.js";
import {
  ensureDedupMarker,
  formatDedupMarker,
  isActiveRunStatus,
  MulticaAdapter,
} from "./multica.js";
import { parseSopMarkdown, readJobSopSnapshot } from "./sops.js";
import type { JobStore } from "./store.js";
import type {
  CrewConfig,
  ExecutionBackend,
  JobRecord,
  MulticaConfig,
  MulticaIssueRef,
  MulticaIssueStatus,
  NormalizedJobStatus,
} from "./types.js";
import type { AppContext } from "./commands/context.js";

export const MULTICA_MAP_FILE = "multica-map.json";

export interface MulticaMapEntry {
  job_id: string;
  issue_id: string;
  issue_url?: string;
  run_id?: string;
  dedup_key: string;
  updated_at: string;
}

export interface MulticaMapFile {
  by_job: Record<string, MulticaMapEntry>;
  by_issue: Record<string, string>;
  by_dedup: Record<string, string>;
}

export interface IssueTemplateContext {
  prompt: string;
  cwd: string;
  job_id: string;
  sop_id?: string;
  sop_name?: string;
  sop_body?: string;
  sop_requires?: string;
  delivery_mode?: string;
  delivery_version?: string;
  delivery_json_path?: string;
  delivery_schema?: string;
  dedup_key: string;
}

const DELIVERY_FENCE_RE =
  /```(?:delivery\.json|json)\s*\r?\n([\s\S]*?)```/i;
const DELIVERY_HTML_RE =
  /<!--\s*crew-axi-delivery:start\s*-->([\s\S]*?)<!--\s*crew-axi-delivery:end\s*-->/i;

export function isMulticaJob(job: Pick<JobRecord, "source" | "multica_issue_id">): boolean {
  return job.source === "multica" || Boolean(job.multica_issue_id);
}

export function resolveSpawnBackend(
  flag: ExecutionBackend | undefined,
  config: CrewConfig,
): ExecutionBackend {
  if (flag === "local") return "local";
  if (flag === "multica") return "multica";
  if (isMulticaEnabled(config)) return "multica";
  return "local";
}

export function normalizeTaskPrompt(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Deterministic idempotency key: per `job_id`, or `cwd + sop_id + normalized prompt`
 * when a job id is not yet allocated.
 */
export function computeMulticaDedupKey(input: {
  jobId?: string;
  cwd: string;
  sopId?: string;
  prompt: string;
}): string {
  if (input.jobId?.trim()) {
    return `crew-axi:job:${input.jobId.trim()}`;
  }
  const material = [
    resolve(input.cwd),
    input.sopId?.trim() ?? "",
    normalizeTaskPrompt(input.prompt),
  ].join("\n");
  const hash = createHash("sha256").update(material).digest("hex").slice(0, 16);
  return `crew-axi:task:${hash}`;
}

export function defaultIssueTemplate(ctx: IssueTemplateContext): string {
  const requires = ctx.sop_requires?.trim() || "- (none)";
  const sopBlock = ctx.sop_id
    ? `## SOP

${ctx.sop_name ? `${ctx.sop_name} (\`${ctx.sop_id}\`)` : `\`${ctx.sop_id}\``}

${ctx.sop_body?.trim() || ""}

### Required artifacts

${requires}
`
    : "";

  const deliveryBlock = ctx.delivery_json_path
    ? `## Delivery contract

delivery_mode: ${ctx.delivery_mode ?? "direct"}
version: ${ctx.delivery_version ?? "1"}

Write \`delivery.json\` to this exact path when the job is complete (if the workspace is mounted):
\`${ctx.delivery_json_path}\`

If you cannot write that file, post a comment containing a fenced \`delivery.json\` block:

\`\`\`delivery.json
${ctx.delivery_schema ?? DELIVERY_JSON_SCHEMA_PROMPT}
\`\`\`

Never auto \`git push\`, merge branches, or deploy to production.
`
    : "";

  return `## Task

${ctx.prompt.trim()}

${sopBlock}${deliveryBlock}## Workspace

- cwd: \`${ctx.cwd}\`
- job: \`${ctx.job_id}\`

${formatDedupMarker(ctx.dedup_key)}
`;
}

export function renderIssueBody(
  template: string | undefined,
  ctx: IssueTemplateContext,
): string {
  const vars: Record<string, string> = {
    prompt: ctx.prompt,
    cwd: ctx.cwd,
    job_id: ctx.job_id,
    sop_id: ctx.sop_id ?? "",
    sop_name: ctx.sop_name ?? "",
    sop_body: ctx.sop_body ?? "",
    sop_instructions: ctx.sop_body ?? "",
    sop_requires: ctx.sop_requires ?? "",
    delivery_mode: ctx.delivery_mode ?? "",
    delivery_version: ctx.delivery_version ?? "",
    delivery_json_path: ctx.delivery_json_path ?? "",
    delivery_schema: ctx.delivery_schema ?? DELIVERY_JSON_SCHEMA_PROMPT,
    dedup_key: ctx.dedup_key,
    dedup_marker: formatDedupMarker(ctx.dedup_key),
  };
  const raw = template?.trim() ? template : defaultIssueTemplate(ctx);
  const rendered = raw.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_match, name: string) => {
    return vars[name.toLowerCase()] ?? "";
  });
  return ensureDedupMarker(rendered, ctx.dedup_key);
}

export function emptyMulticaMap(): MulticaMapFile {
  return { by_job: {}, by_issue: {}, by_dedup: {} };
}

export function multicaMapPath(store: JobStore): string {
  return join(store.stateDir, MULTICA_MAP_FILE);
}

export function loadMulticaMap(store: JobStore): MulticaMapFile {
  const file = multicaMapPath(store);
  if (!existsSync(file)) return emptyMulticaMap();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<MulticaMapFile>;
    return {
      by_job: parsed.by_job && typeof parsed.by_job === "object" ? parsed.by_job : {},
      by_issue: parsed.by_issue && typeof parsed.by_issue === "object" ? parsed.by_issue : {},
      by_dedup: parsed.by_dedup && typeof parsed.by_dedup === "object" ? parsed.by_dedup : {},
    };
  } catch {
    return emptyMulticaMap();
  }
}

export function saveMulticaMap(store: JobStore, map: MulticaMapFile): void {
  mkdirSync(store.stateDir, { recursive: true });
  writeFileSync(multicaMapPath(store), `${JSON.stringify(map, null, 2)}\n`, "utf8");
}

export function upsertMulticaMapping(
  store: JobStore,
  entry: MulticaMapEntry,
): MulticaMapFile {
  const map = loadMulticaMap(store);
  const previous = map.by_job[entry.job_id];
  if (previous && previous.issue_id !== entry.issue_id) {
    if (map.by_issue[previous.issue_id] === entry.job_id) {
      delete map.by_issue[previous.issue_id];
    }
  }
  map.by_job[entry.job_id] = entry;
  map.by_issue[entry.issue_id] = entry.job_id;
  map.by_dedup[entry.dedup_key] = entry.job_id;
  saveMulticaMap(store, map);
  return map;
}

export function persistJobIssueMapping(
  job: JobRecord,
  issue: MulticaIssueRef,
  store: JobStore,
  extras?: { runId?: string; dedupKey?: string; now?: Date },
): JobRecord {
  const issueId = issue.identifier ?? issue.id;
  const url = issue.url;
  const dedupKey = extras?.dedupKey ?? job.multica_dedup_key;
  job.source = "multica";
  job.multica_issue_id = issueId;
  if (url) {
    job.multica_issue_url = url;
    job.external_url = url;
  }
  if (extras?.runId) job.multica_run_id = extras.runId;
  if (dedupKey) job.multica_dedup_key = dedupKey;
  store.saveJob(job);
  upsertMulticaMapping(store, {
    job_id: job.id,
    issue_id: issueId,
    issue_url: url,
    run_id: extras?.runId ?? job.multica_run_id,
    dedup_key: dedupKey ?? computeMulticaDedupKey({ jobId: job.id, cwd: job.cwd, sopId: job.sop_id, prompt: job.prompt }),
    updated_at: (extras?.now ?? new Date()).toISOString(),
  });
  return job;
}

export function needsMulticaSync(job: JobRecord): boolean {
  if (!isMulticaJob(job)) return false;
  if (job.status === "killed") return false;
  if (job.delivery_status === "accepted") return false;
  if (
    job.delivery_status === "delivered" ||
    job.delivery_status === "blocked" ||
    job.delivery_status === "validation_failed"
  ) {
    return false;
  }
  return Boolean(job.multica_issue_id);
}

export function mapMulticaToJobStatus(
  issueStatus?: string,
  runStatus?: string,
): NormalizedJobStatus {
  const run = (runStatus ?? "").toLowerCase();
  const issue = (issueStatus ?? "").toLowerCase();
  if (["cancelled", "canceled"].includes(issue) || ["cancelled", "canceled"].includes(run)) {
    return "killed";
  }
  if (["failed", "error"].includes(run)) return "failed";
  if (isActiveRunStatus(run)) {
    return run === "queued" || run === "pending" || run === "dispatched" ? "queued" : "running";
  }
  if (["done", "completed", "in_review"].includes(issue)) return "done";
  if (issue === "blocked") return "done";
  if (["todo", "backlog"].includes(issue) && !run) return "queued";
  if (["in_progress", "todo"].includes(issue)) return "running";
  if (["succeeded", "completed", "done"].includes(run)) return "done";
  return "running";
}

function extractJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function extractDeliveryPayload(...blobs: Array<string | undefined>): Record<string, unknown> | undefined {
  for (const blob of blobs) {
    if (!blob?.trim()) continue;
    const html = blob.match(DELIVERY_HTML_RE)?.[1];
    const fenced = blob.match(DELIVERY_FENCE_RE)?.[1];
    const parsed = extractJsonObject(html ?? "") ?? extractJsonObject(fenced ?? "") ?? extractJsonObject(blob);
    if (parsed && typeof parsed.summary === "string") return parsed;
  }
  return undefined;
}

function writeDeliveryJson(job: JobRecord, store: JobStore, payload: Record<string, unknown>): void {
  const version = job.delivery_version ?? 1;
  job.delivery_version = version;
  const allocated = allocateDeliveryVersion(store, job.id, version);
  if (payload.version === undefined) payload.version = version;
  if (typeof payload.created_at !== "string" || !payload.created_at.trim()) {
    payload.created_at = new Date().toISOString();
  }
  writeFileSync(allocated.deliveryJsonPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function ingestDelivery(
  job: JobRecord,
  store: JobStore,
  snapshot: MulticaIssueStatus,
): JobRecord {
  if (!job.sop_id) return job;
  const jsonPath = store.deliveryJsonPath(job.id, job.delivery_version ?? 1);
  if (!existsSync(jsonPath)) {
    const extracted = extractDeliveryPayload(
      snapshot.description,
      ...(snapshot.comments ?? []),
    );
    if (extracted) {
      writeDeliveryJson(job, store, extracted);
    }
  }
  applyDeliveryOutcome(job, store);
  return job;
}

function applyRemoteSnapshot(
  job: JobRecord,
  snapshot: MulticaIssueStatus,
  store: JobStore,
  now: Date,
): JobRecord {
  const nextStatus = mapMulticaToJobStatus(snapshot.issue.status, snapshot.run?.status);
  if (snapshot.run?.id) job.multica_run_id = snapshot.run.id;
  if (snapshot.issue.url) {
    job.multica_issue_url = snapshot.issue.url;
    job.external_url = snapshot.issue.url;
  }
  job.source = "multica";

  if (nextStatus === "running" && !job.started_at) {
    job.started_at = snapshot.run?.started_at ?? now.toISOString();
  }
  if (nextStatus !== job.status) {
    job.status = nextStatus;
    if (nextStatus === "running" && !job.started_at) {
      job.started_at = now.toISOString();
    }
    if (nextStatus === "done" || nextStatus === "failed" || nextStatus === "killed") {
      job.ended_at = snapshot.run?.ended_at ?? now.toISOString();
    }
  }
  if (nextStatus === "failed" && snapshot.run?.error) {
    job.error = snapshot.run.error;
  }
  if (nextStatus === "done") {
    const summary =
      extractDeliveryPayload(snapshot.description, ...(snapshot.comments ?? []))?.summary;
    const output =
      (typeof summary === "string" && summary.trim()) ||
      snapshot.description?.trim() ||
      snapshot.comments?.at(-1)?.trim() ||
      `Multica issue ${job.multica_issue_id} completed.`;
    store.writeOutput(job.id, String(output));
    ingestDelivery(job, store, snapshot);
  }
  store.saveJob(job);
  if (job.multica_issue_id) {
    upsertMulticaMapping(store, {
      job_id: job.id,
      issue_id: job.multica_issue_id,
      issue_url: job.multica_issue_url,
      run_id: job.multica_run_id,
      dedup_key: job.multica_dedup_key ?? computeMulticaDedupKey({
        jobId: job.id,
        cwd: job.cwd,
        sopId: job.sop_id,
        prompt: job.prompt,
      }),
      updated_at: now.toISOString(),
    });
  }
  return job;
}

export async function syncMulticaJob(
  job: JobRecord,
  store: JobStore,
  adapter: MulticaAdapter,
  cfg: MulticaConfig,
  now: Date = new Date(),
): Promise<JobRecord> {
  const issueId = job.multica_issue_id;
  if (!issueId) return job;
  const snapshot = await adapter.getIssueStatus(cfg, issueId);
  return applyRemoteSnapshot(job, snapshot, store, now);
}

export async function reconcileMulticaJobs(
  store: JobStore,
  adapter: MulticaAdapter,
  cfg: MulticaConfig,
  options?: { now?: () => Date },
): Promise<JobRecord[]> {
  const now = options?.now ?? (() => new Date());
  const updated: JobRecord[] = [];
  for (const job of store.listJobs()) {
    if (!needsMulticaSync(job)) continue;
    try {
      updated.push(await syncMulticaJob(job, store, adapter, cfg, now()));
    } catch {
      // Listing / restart recovery must not crash when Multica is unreachable.
    }
  }
  return updated;
}

export async function tryReconcileMulticaJobs(ctx: AppContext): Promise<void> {
  const jobs = ctx.store.listJobs();
  if (!jobs.some(isMulticaJob)) return;
  const adapter = new MulticaAdapter({ exec: ctx.exec });
  const cfg = compactMultica(ctx.config.multica ?? { enabled: false });
  await reconcileMulticaJobs(ctx.store, adapter, cfg, { now: ctx.now });
}

function requireMulticaCfg(ctx: AppContext): MulticaConfig {
  return compactMultica(ctx.config.multica ?? { enabled: false });
}

function adapterFor(ctx: AppContext): MulticaAdapter {
  return new MulticaAdapter({ exec: ctx.exec });
}

function templateContextForJob(
  job: JobRecord,
  userPrompt: string,
  store: JobStore,
  dedupKey: string,
): IssueTemplateContext {
  const snapshot = job.sop_id ? readJobSopSnapshot(job.id, store) : undefined;
  let sopBody: string | undefined;
  let sopRequires: string | undefined;
  if (snapshot) {
    try {
      const parsed = parseSopMarkdown(snapshot);
      sopBody = parsed.body;
      sopRequires =
        parsed.requires.length > 0
          ? parsed.requires.map((item) => `- ${item}`).join("\n")
          : "- (none)";
    } catch {
      sopBody = snapshot;
    }
  }
  const version = job.delivery_version ?? 1;
  return {
    prompt: userPrompt,
    cwd: job.cwd,
    job_id: job.id,
    sop_id: job.sop_id,
    sop_name: job.sop_name,
    sop_body: sopBody,
    sop_requires: sopRequires,
    delivery_mode: job.sop_delivery_mode,
    delivery_version: String(version),
    delivery_json_path: job.sop_id ? store.deliveryJsonPath(job.id, version) : undefined,
    delivery_schema: DELIVERY_JSON_SCHEMA_PROMPT,
    dedup_key: dedupKey,
  };
}

function issueTitle(prompt: string): string {
  const first = prompt.trim().split(/\r?\n/)[0]?.trim() ?? "crew-axi job";
  return first.length <= 80 ? first : `${first.slice(0, 77).trimEnd()}…`;
}

export async function spawnMulticaJob(
  job: JobRecord,
  ctx: AppContext,
  userPrompt: string,
): Promise<JobRecord> {
  const cfg = requireMulticaCfg(ctx);
  const adapter = adapterFor(ctx);
  const agent = cfg.default_agent?.trim();
  const dedupKey =
    job.multica_dedup_key ??
    computeMulticaDedupKey({
      jobId: job.id,
      cwd: job.cwd,
      sopId: job.sop_id,
      prompt: userPrompt,
    });
  job.source = "multica";
  job.multica_dedup_key = dedupKey;
  ctx.store.saveJob(job);

  const map = loadMulticaMap(ctx.store);
  const mapped =
    map.by_job[job.id] ??
    (map.by_dedup[dedupKey] ? map.by_job[map.by_dedup[dedupKey]] : undefined);

  let issue: MulticaIssueRef | undefined;
  if (mapped?.issue_id) {
    issue = {
      id: mapped.issue_id,
      identifier: mapped.issue_id,
      url: mapped.issue_url,
    };
  } else {
    const body = renderIssueBody(
      cfg.issue_template,
      templateContextForJob(job, userPrompt, ctx.store, dedupKey),
    );
    issue = await adapter.createIssue(cfg, {
      title: issueTitle(userPrompt),
      description: body,
      project: cfg.default_project,
      workspace: cfg.workspace,
      agent,
      dedupKey,
    });
  }

  persistJobIssueMapping(job, issue, ctx.store, {
    dedupKey,
    now: ctx.now(),
  });

  const issueId = job.multica_issue_id ?? issue.identifier ?? issue.id;
  if (agent) {
    const run = await adapter.assignAndRunIssue(cfg, issueId, agent);
    if (run?.id) job.multica_run_id = run.id;
  }

  job.status = "running";
  job.started_at = ctx.now().toISOString();
  persistJobIssueMapping(job, issue, ctx.store, {
    runId: job.multica_run_id,
    dedupKey,
    now: ctx.now(),
  });
  return job;
}

export async function reviseMulticaJob(
  job: JobRecord,
  feedback: string,
  ctx: AppContext,
): Promise<StructuredOutput> {
  const cfg = requireMulticaCfg(ctx);
  const adapter = adapterFor(ctx);
  const issueId = job.multica_issue_id;
  if (!issueId) {
    throw new AxiError(`Job "${job.id}" has no mapped Multica Issue`, "VALIDATION_ERROR");
  }

  const allocated = allocateDeliveryVersion(ctx.store, job.id, undefined, {
    updateLatest: false,
  });
  job.delivery_status = "revision_requested";
  job.delivery_version = allocated.version;
  job.revision_feedback = feedback;
  job.inbox_required = false;
  job.delivery_errors = undefined;
  job.status = "running";
  job.ended_at = undefined;
  ctx.store.saveJob(job);

  const comment = [
    "## Revision feedback",
    "",
    feedback.trim(),
    "",
    `Write the updated delivery record as version ${allocated.version}.`,
    job.sop_id ? `Target file: \`${allocated.deliveryJsonPath}\`` : "",
    "",
    "If you cannot write that file, post a fenced `delivery.json` block on this Issue.",
  ]
    .filter((line) => line !== "")
    .join("\n");

  await adapter.commentIssue(cfg, issueId, comment);
  const agent = cfg.default_agent?.trim();
  const run = agent
    ? await adapter.assignAndRunIssue(cfg, issueId, agent)
    : undefined;
  if (run?.id) job.multica_run_id = run.id;
  persistJobIssueMapping(
    job,
    {
      id: issueId,
      identifier: issueId,
      url: job.multica_issue_url,
    },
    ctx.store,
    { runId: job.multica_run_id, dedupKey: job.multica_dedup_key, now: ctx.now() },
  );

  const out: StructuredOutput = {
    id: job.id,
    parent_id: job.id,
    status: job.status,
    delivery_status: job.delivery_status,
    delivery_version: allocated.version,
    delivery_path: allocated.deliveryJsonPath,
    inbox_required: false,
    source: "multica",
    multica_issue_id: issueId,
    next: suggestedManagerActions(job, job.id),
  };
  if (job.multica_issue_url) out.multica_issue_url = job.multica_issue_url;
  if (job.sop_id) out.sop_id = job.sop_id;
  return out;
}

export async function acceptMulticaIssue(job: JobRecord, ctx: AppContext): Promise<void> {
  const issueId = job.multica_issue_id;
  if (!issueId) return;
  const cfg = requireMulticaCfg(ctx);
  await adapterFor(ctx).updateIssueStatus(cfg, issueId, "done");
}

export async function cancelMulticaJob(job: JobRecord, ctx: AppContext): Promise<void> {
  const issueId = job.multica_issue_id;
  if (!issueId) return;
  const cfg = requireMulticaCfg(ctx);
  await adapterFor(ctx).cancelIssueRun(cfg, issueId);
}

export function multicaJobOutputFields(job: JobRecord): Record<string, unknown> {
  if (!isMulticaJob(job)) return {};
  const out: Record<string, unknown> = { source: "multica" };
  if (job.multica_issue_id) out.multica_issue_id = job.multica_issue_id;
  if (job.multica_issue_url) out.multica_issue_url = job.multica_issue_url;
  if (job.multica_run_id) out.multica_run_id = job.multica_run_id;
  if (job.external_url) out.external_url = job.external_url;
  return out;
}
