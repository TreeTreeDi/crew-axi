export interface InboxRoute {
  inbox: boolean;
  jobId?: string;
}

/**
 * Parse `#inbox/<job_id>` and/or `?tab=inbox&job=<job_id>`.
 * Hash job id wins when both are present.
 */
export function parseInboxLocation(hash = "", search = ""): InboxRoute {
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

export function inboxHash(jobId?: string): string {
  return jobId ? `#inbox/${encodeURIComponent(jobId)}` : "#inbox";
}
