import { AxiError } from "axi-sdk-js";
import { listJobDeliveries } from "./delivery.js";
import { truncatePrompt } from "./format.js";
import { getDevStatus } from "./project-env.js";
import type { JobStore } from "./store.js";
import type {
  DeliveryRecord,
  DevLifecycleStatus,
  InboxSource,
  JobDeliveryStatus,
  JobRecord,
  SopDeliveryMode,
} from "./types.js";

/** Statuses that can appear as Crew Inbox cards when `inbox_required` is true. */
export const INBOX_DELIVERY_STATUSES: readonly JobDeliveryStatus[] = [
  "delivered",
  "validation_failed",
];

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
  /** Live tracked preview. Unverified delivery.dev_url is not copied here. */
  dev_alive?: boolean;
  dev_status?: DevLifecycleStatus;
  dev_pid?: number;
  dev_url?: string;
  dev_restartable?: boolean;
}

export interface InboxList {
  items: InboxItem[];
  count: number;
}

export function inboxDeepLink(jobId: string): string {
  return `#inbox/${encodeURIComponent(jobId)}`;
}

/**
 * Parse `#inbox/<job_id>` and/or `?tab=inbox&job=<job_id>`.
 * Hash job id wins when both are present.
 */
export function parseInboxLocation(
  hash = "",
  search = "",
): { inbox: boolean; jobId?: string } {
  const rawSearch = search.startsWith("?") ? search.slice(1) : search;
  const q = new URLSearchParams(rawSearch);
  const tab = q.get("tab");
  const jobFromQuery = q.get("job")?.trim() || undefined;

  const rawHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const hashMatch = /^inbox(?:\/([^/?#]*))?$/.exec(rawHash);

  const inbox = tab === "inbox" || Boolean(hashMatch);
  const jobFromHash = hashMatch?.[1]
    ? decodeURIComponent(hashMatch[1]).trim() || undefined
    : undefined;
  const jobId = jobFromHash || jobFromQuery;
  return jobId ? { inbox, jobId } : { inbox };
}

export function isInboxItem(job: JobRecord): boolean {
  if (job.inbox_required !== true) return false;
  if (job.delivery_status === "accepted") return false;
  return (
    job.delivery_status === "delivered" ||
    job.delivery_status === "validation_failed"
  );
}

function inboxSource(job: JobRecord): InboxSource {
  return job.source === "multica" ? "multica" : "local";
}

function deliveryForInbox(
  job: JobRecord,
  store: JobStore,
): { delivery: DeliveryRecord | null; errors?: string[] } {
  const view = listJobDeliveries(job, store);
  const latest = view.latest_version;
  const row =
    latest != null
      ? view.versions.find((v) => v.version === latest)
      : view.versions.at(-1);
  if (!row) {
    return {
      delivery: null,
      errors:
        job.delivery_errors && job.delivery_errors.length > 0
          ? job.delivery_errors
          : undefined,
    };
  }
  const errors =
    row.errors && row.errors.length > 0
      ? row.errors
      : job.delivery_errors && job.delivery_errors.length > 0
        ? job.delivery_errors
        : undefined;
  return { delivery: row.delivery, errors };
}

export function toInboxItem(job: JobRecord, store: JobStore): InboxItem {
  const { delivery, errors } = deliveryForInbox(job, store);
  const item: InboxItem = {
    job_id: job.id,
    title: truncatePrompt(job.prompt, 120),
    prompt: job.prompt,
    delivery: delivery,
    source: inboxSource(job),
    deep_link: inboxDeepLink(job.id),
  };
  if (job.sop_id) item.sop_id = job.sop_id;
  if (job.sop_name) item.sop_name = job.sop_name;
  if (job.sop_delivery_mode) item.sop_delivery_mode = job.sop_delivery_mode;
  if (job.delivery_status) item.delivery_status = job.delivery_status;
  if (job.delivery_version !== undefined) item.delivery_version = job.delivery_version;
  if (errors && errors.length > 0) item.delivery_errors = errors;
  if (job.deferred_at) item.deferred_at = job.deferred_at;
  if (job.external_url) item.external_url = job.external_url;
  return item;
}

/**
 * Pending Inbox cards: non-deferred newest first, then deferred
 * (oldest defer first so the most recently deferred card is last).
 */
export function listInboxItems(store: JobStore): InboxItem[] {
  const pending = store.listJobs().filter(isInboxItem);
  const active = pending
    .filter((j) => !j.deferred_at)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const deferred = pending
    .filter((j) => Boolean(j.deferred_at))
    .sort((a, b) => (a.deferred_at ?? "").localeCompare(b.deferred_at ?? ""));
  return [...active, ...deferred].map((job) => toInboxItem(job, store));
}

export function listInbox(store: JobStore): InboxList {
  const items = listInboxItems(store);
  return { items, count: items.length };
}

export async function enrichInboxItem(
  item: InboxItem,
  store: JobStore,
  homeDir?: string,
): Promise<InboxItem> {
  const job = store.getJob(item.job_id);
  if (!job) return item;
  const status = await getDevStatus(job, store, { homeDir });
  const next: InboxItem = {
    ...item,
    dev_alive: status.dev_alive,
    dev_status: status.status,
    dev_restartable: status.restartable,
  };
  if (status.pid !== undefined) next.dev_pid = status.pid;
  if (status.url) next.dev_url = status.url;
  else if (item.delivery?.dev_url) next.dev_url = item.delivery.dev_url;
  return next;
}

export async function listInboxLive(
  store: JobStore,
  homeDir?: string,
): Promise<InboxList> {
  const items = await Promise.all(
    listInboxItems(store).map((item) => enrichInboxItem(item, store, homeDir)),
  );
  return { items, count: items.length };
}

export function deferInboxItem(
  job: JobRecord,
  store: JobStore,
  now: Date,
): JobRecord {
  job.deferred_at = now.toISOString();
  store.saveJob(job);
  return job;
}

export function requireInboxJob(store: JobStore, id: string): JobRecord {
  const job = store.getJob(id);
  if (!job) {
    throw new AxiError(`Job "${id}" not found`, "NOT_FOUND", ["crew-axi"]);
  }
  return job;
}
