import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, LoaderCircle, Maximize } from "kubai-icons-react/line";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ReasoningTrail, type PlanStep } from "./designme/reasoning-trail/ReasoningTrail";
import { StatusPill, type StatusPillState } from "./designme/status-pill/StatusPill";
import { TraceView, type TraceSpan } from "./designme/trace-view/TraceView";
import { MarkdownView } from "./MarkdownView";
import { DeliveryView } from "./DeliveryView";
import {
  IS_NATIVE,
  UI_MODE,
  apiFetchJobDeliveries,
  dedupeStepDetail,
  inferVendor,
  jobShowsDelivery,
  parseRouteStr,
  postNative,
  trimThoughtCleanly,
  type JobDeliveriesPayload,
  type JobDeliveryStatus,
  type JobLogPayload,
  type JobSummary,
  type TraceSummary,
} from "@/lib/api";
import { FIXTURE_DELIVERIES } from "@/lib/fixtures";
import type { Translator } from "@/lib/i18n";

interface JobsViewProps {
  daemonState: "running" | "unreachable";
  counts: { running: number; queued: number; done: number; failed: number; killed: number };
  jobs: JobSummary[];
  selectedJobId: string | null;
  jobLog: JobLogPayload | null;
  loadingLog: boolean;
  onSelectJob: (id: string) => void;
  onCancelJob: (id: string) => void;
  onCopy: (text: string, label: string) => void;
  demo?: boolean;
  t: Translator;
}

type LogViewMode = "auto" | "output" | "trace" | "delivery";

interface BatchGroup {
  kind: "batch";
  batchId: string;
  groupName?: string;
  jobs: JobSummary[];
  status: JobSummary["status"];
  doneCount: number;
  prompt: string;
  promptPreview?: string;
  duration: string;
  vendors: string[];
}

type JobListEntry = { kind: "single"; job: JobSummary } | BatchGroup;

function jobVendor(j: JobSummary): string | undefined {
  if (j.vendor) return j.vendor;
  const raw = j.used_route || j.pinned_route;
  if (!raw) return undefined;
  return inferVendor(parseRouteStr(raw));
}

function shortRouteLabel(j: JobSummary): string {
  const raw = j.used_route || j.pinned_route;
  if (!raw) return j.id;
  const parsed = parseRouteStr(raw);
  return parsed.model ? `${parsed.agent} / ${parsed.model}` : parsed.agent;
}

function aggregateBatchStatus(members: JobSummary[]): JobSummary["status"] {
  if (members.some((m) => m.status === "running")) return "running";
  if (members.some((m) => m.status === "queued")) return "queued";
  if (members.every((m) => m.status === "done")) return "done";
  if (members.some((m) => m.status === "failed")) return "failed";
  if (members.some((m) => m.status === "done")) return "done";
  return "killed";
}

function buildJobEntries(jobs: JobSummary[]): { entries: JobListEntry[]; batchMap: Map<string, BatchGroup> } {
  const grouped = new Map<string, JobSummary[]>();
  for (const j of jobs) {
    if (!j.batch_id) continue;
    const list = grouped.get(j.batch_id) ?? [];
    list.push(j);
    grouped.set(j.batch_id, list);
  }

  const entries: JobListEntry[] = [];
  const batchMap = new Map<string, BatchGroup>();
  const emitted = new Set<string>();

  for (const j of jobs) {
    if (!j.batch_id) {
      entries.push({ kind: "single", job: j });
      continue;
    }
    if (emitted.has(j.batch_id)) continue;
    emitted.add(j.batch_id);
    const members = [...(grouped.get(j.batch_id) ?? [j])].sort((a, b) => a.id.localeCompare(b.id));
    if (members.length <= 1) {
      entries.push({ kind: "single", job: members[0] });
      continue;
    }
    const vendors = Array.from(new Set(members.map(jobVendor).filter((v): v is string => Boolean(v))));
    const batch: BatchGroup = {
      kind: "batch",
      batchId: j.batch_id,
      groupName: members.find((m) => m.group_name)?.group_name,
      jobs: members,
      status: aggregateBatchStatus(members),
      doneCount: members.filter((m) => m.status === "done").length,
      prompt: members[0].prompt,
      promptPreview: members[0].promptPreview,
      duration: members[0].duration,
      vendors,
    };
    entries.push(batch);
    batchMap.set(j.batch_id, batch);
  }

  return { entries, batchMap };
}

function BatchSwitcher({
  batch,
  selectedJobId,
  onSelectJob,
  compact = false,
}: {
  batch: BatchGroup;
  selectedJobId: string | null;
  onSelectJob: (id: string) => void;
  compact?: boolean;
}) {
  return (
    <div className={`batch-switcher${compact ? " compact" : ""}`} role="tablist">
      {batch.jobs.map((m) => {
        const active = m.id === selectedJobId;
        const v = jobVendor(m);
        return (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`batch-pill${active ? " on" : ""}`}
            onClick={() => onSelectJob(m.id)}
          >
            <i className={`s-dot ${m.status}`} />
            <span className="batch-pill-route">{shortRouteLabel(m)}</span>
            {v && <span className="vendor-tag">{v}</span>}
          </button>
        );
      })}
    </div>
  );
}

function deliveryStatusLabel(status: JobDeliveryStatus, t: Translator): string {
  switch (status) {
    case "pending":
      return t("deliveryPending");
    case "delivered":
      return t("deliveryDelivered");
    case "validation_failed":
      return t("deliveryValidationFailed");
    case "blocked":
      return t("deliveryBlocked");
    case "revision_requested":
      return t("deliveryRevisionRequested");
    case "accepted":
      return t("deliveryAccepted");
    default:
      return status;
  }
}

function JobSopMarks({ job, t }: { job: JobSummary; t: Translator }) {
  if (!job.sop_name && !job.delivery_status) return null;
  return (
    <>
      {job.sop_name && <span className="job-sop-badge">{job.sop_name}</span>}
      {job.delivery_status && (
        <span className={`delivery-pill compact ${job.delivery_status}`}>
          {deliveryStatusLabel(job.delivery_status, t)}
        </span>
      )}
    </>
  );
}

function JobMulticaMarks({
  job,
  t,
  link = false,
}: {
  job: JobSummary;
  t: Translator;
  link?: boolean;
}) {
  if (job.source !== "multica" && !job.multica_issue_id && !job.external_url) {
    return null;
  }
  const url = job.external_url || job.multica_issue_url;
  return (
    <>
      <span className="job-source-badge">{t("jobsSourceMultica")}</span>
      {link && url && (
        <a
          className="job-issue-link"
          href={url}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {t("jobsIssueLink")}
        </a>
      )}
    </>
  );
}

function statusToPlanState(raw: string): PlanStep["state"] {
  const s = raw.toLowerCase();
  if (s === "completed" || s === "done" || s === "succeeded") return "done";
  if (s === "in_progress" || s === "running") return "now";
  return "next";
}

function buildTraceSpans(trace: TraceSummary, startedAt?: string): TraceSpan[] {
  const baseMs = startedAt ? Date.parse(startedAt) : NaN;
  const firstStepMs = trace.steps[0]?.ts ? Date.parse(trace.steps[0].ts) : NaN;
  const originMs = Number.isFinite(baseMs)
    ? baseMs
    : Number.isFinite(firstStepMs)
      ? firstStepMs
      : Date.now();

  return trace.steps.map((st, idx) => {
    const tsMs = Date.parse(st.ts);
    const start = Number.isFinite(tsMs) ? Math.max(0, (tsMs - originMs) / 1000) : idx * 0.8;
    const isDone = ["completed", "done", "succeeded", "failed", "error", "cancelled"].includes(
      st.status.toLowerCase(),
    );
    const nextMs = trace.steps[idx + 1]?.ts ? Date.parse(trace.steps[idx + 1].ts) : NaN;
    const duration = isDone
      ? Number.isFinite(nextMs) && Number.isFinite(tsMs)
        ? Math.max(0.15, Math.min(30, (nextMs - tsMs) / 1000))
        : 0.45
      : undefined;
    const dedupedDetail = dedupeStepDetail(st.title, st.detail);
    return {
      id: st.id,
      name: st.title,
      kind: st.toolKind === "search" || st.toolKind === "read" ? "retrieval" : "tool",
      start,
      duration,
      input: dedupedDetail,
      output: isDone ? st.status : undefined,
    };
  });
}

function TracePanel({
  job,
  trace,
  active,
  t,
}: {
  job: JobSummary;
  trace: TraceSummary | undefined;
  active: boolean;
  t: Translator;
}) {
  const [thoughtOpen, setThoughtOpen] = useState(false);

  const planSteps = useMemo<PlanStep[]>(
    () => (trace?.plan ?? []).map((p) => ({ label: p.content, state: statusToPlanState(p.status) })),
    [trace?.plan],
  );
  const spans = useMemo(
    () => (trace ? buildTraceSpans(trace, job.started_at ?? job.created_at) : []),
    [trace, job.started_at, job.created_at],
  );
  const cleanThought = useMemo(
    () => (trace?.thought ? trimThoughtCleanly(trace.thought) : ""),
    [trace?.thought],
  );

  if (!trace || trace.eventCount === 0) {
    return (
      <div className="empty grow">
        <div className="empty-title">{t("noTrace")}</div>
      </div>
    );
  }

  const runningStep = [...trace.steps]
    .reverse()
    .find((s) => !["completed", "done", "succeeded", "failed", "error", "cancelled"].includes(s.status.toLowerCase()));

  const pillState: StatusPillState = active
    ? runningStep
      ? runningStep.toolKind === "read"
        ? "reading"
        : "working"
      : trace.thought
        ? "thinking"
        : "working"
    : job.status === "done"
      ? "done"
      : "idle";

  const pillLabel = active
    ? runningStep?.title ?? (trace.thought ? t("thinking") : t("working"))
    : job.status;

  const doneSteps = trace.steps.filter((s) =>
    ["completed", "done", "succeeded"].includes(s.status.toLowerCase()),
  ).length;
  const progressPct =
    trace.steps.length > 0 ? Math.round((doneSteps / trace.steps.length) * 100) : active ? 15 : 100;

  return (
    <div className="trace-stack">
      <StatusPill
        state={pillState}
        variant={active ? "bar" : "pill"}
        label={pillLabel}
        meta={trace.currentRoute ?? job.used_route}
        progress={progressPct}
      />

      {planSteps.length > 0 && (
        <ReasoningTrail running={active} title={t("plan")} plan={planSteps} defaultOpen={true} bare={false} />
      )}

      {spans.length > 0 && (
        <TraceView
          title={`${t("steps")} (${spans.length})`}
          spans={spans}
          status={active ? `${t("working")} · ${spans.length}` : `${t("done")} · ${spans.length}`}
        />
      )}

      {trace.errors.length > 0 && <div className="trace-errors">{trace.errors.join("\n")}</div>}

      {cleanThought && (
        <div className="trace-thought-box">
          <button
            type="button"
            className="trace-thought-toggle"
            aria-expanded={thoughtOpen}
            onClick={() => setThoughtOpen((v) => !v)}
          >
            <span>{t("thinking")}</span>
            {thoughtOpen ? <ChevronDown size={13} trigger="parent" /> : <ChevronRight size={13} trigger="parent" />}
          </button>
          {thoughtOpen && <div className="trace-thought-body">{cleanThought}</div>}
        </div>
      )}

      {trace.message && trace.message.trim() && (
        <div>
          <div className="trace-section-lbl">{t("liveOutput")}</div>
          <div className="trace-msg-box">
            <MarkdownView content={trace.message} streaming={active} />
          </div>
        </div>
      )}
    </div>
  );
}

function CancelButton({ id, onConfirm, t }: { id: string; onConfirm: () => void; t: Translator }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="destructive" size="sm" onClick={() => setOpen(true)}>
        {t("cancel")}
      </Button>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("confirmCancel")}</DialogTitle>
          <DialogDescription>{t("confirmCancelBody", { id })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            {t("back")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            {t("confirmCancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function JobsView({
  daemonState,
  counts,
  jobs,
  selectedJobId,
  jobLog,
  loadingLog,
  onSelectJob,
  onCancelJob,
  onCopy,
  demo = false,
  t,
}: JobsViewProps) {
  const [logView, setLogView] = useState<LogViewMode>("auto");
  const [showRaw, setShowRaw] = useState(false);
  const [deliveries, setDeliveries] = useState<JobDeliveriesPayload | null>(null);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);

  useEffect(() => {
    setLogView("auto");
    setShowRaw(false);
    setDeliveries(null);
  }, [selectedJobId]);

  const { entries, batchMap } = useMemo(() => buildJobEntries(jobs), [jobs]);
  const selJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const activeBatch = selJob?.batch_id ? batchMap.get(selJob.batch_id) ?? null : null;
  const log = selJob && jobLog?.id === selJob.id ? jobLog : null;
  const active = Boolean(selJob && (selJob.status === "running" || selJob.status === "queued"));
  const traceCount = log?.trace?.steps.length ?? 0;
  const showDeliveryTab = Boolean(selJob && (jobShowsDelivery(selJob) || (deliveries && deliveries.versions.length > 0)));

  useEffect(() => {
    if (!selJob || !jobShowsDelivery(selJob)) {
      setDeliveries(null);
      setLoadingDeliveries(false);
      return;
    }
    if (demo) {
      setDeliveries(FIXTURE_DELIVERIES[selJob.id] ?? { job_id: selJob.id, latest_version: null, versions: [] });
      setLoadingDeliveries(false);
      return;
    }
    let cancelled = false;
    setLoadingDeliveries(true);
    void apiFetchJobDeliveries(selJob.id)
      .then((data) => {
        if (!cancelled) setDeliveries(data);
      })
      .catch(() => {
        if (!cancelled) setDeliveries({ job_id: selJob.id, latest_version: null, versions: [] });
      })
      .finally(() => {
        if (!cancelled) setLoadingDeliveries(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, selJob, selJob?.delivery_status, selJob?.delivery_version]);

  const effectiveView: "output" | "trace" | "delivery" =
    logView === "delivery" && showDeliveryTab
      ? "delivery"
      : logView === "output" || logView === "trace"
        ? logView
        : active && (log?.trace?.eventCount ?? 0) > 0
          ? "trace"
          : "output";

  const outputText = log
    ? log.output && log.output.trim()
      ? log.output
      : active
        ? t("waitingOut")
        : t("emptyOut")
    : loadingLog
      ? t("loadingLog")
      : t("noJobSel");

  const openWindow = () => {
    if (IS_NATIVE) postNative({ type: "openWindow" });
    else window.open("/?mode=window", "_blank", "noopener");
  };

  if (UI_MODE === "popover") {
    const visible = entries.slice(0, 12);
    return (
      <div className="sheet">
        {daemonState === "unreachable" && (
          <div className="warn-bar">
            <span>{t("daemonDown")}</span>
            <span className="mono">{t("daemonHint")}</span>
          </div>
        )}
        <div className="sheet-scroll-body" data-kubai-still="">
          {visible.length === 0 ? (
            <div className="empty">
              <div className="empty-title">{t("noJobs")}</div>
              <div className="empty-cmd">crew-axi spawn --tier low "…"</div>
            </div>
          ) : (
            visible.map((entry) => {
              if (entry.kind === "batch") {
                const selMember = entry.jobs.find((m) => m.id === selectedJobId) ?? null;
                const sel = Boolean(selMember);
                const isAct = entry.status === "running" || entry.status === "queued";
                const jLog = selMember && jobLog?.id === selMember.id ? jobLog : null;
                const memberAct = Boolean(selMember && (selMember.status === "running" || selMember.status === "queued"));
                return (
                  <div key={entry.batchId} className="job-item">
                    <button
                      type="button"
                      className={`job-row ${sel ? "sel" : ""}`}
                      onClick={() => onSelectJob(selMember ? selMember.id : entry.jobs[0].id)}
                    >
                      <div className="job-row-top">
                        <div className="job-meta-left">
                          <i className={`s-dot ${entry.status}`} />
                          <span className="job-id">{entry.batchId}</span>
                          <span className="job-tier">{entry.groupName || t("fanoutLabel")}</span>
                          <span className="batch-progress">
                            {entry.doneCount}/{entry.jobs.length}
                          </span>
                        </div>
                        <span className="job-dur">{entry.duration}</span>
                      </div>
                      <div className="job-prompt">{entry.promptPreview || entry.prompt}</div>
                      <div className="job-sub">
                        <span>{entry.vendors.join(" · ") || `${entry.jobs.length} models`}</span>
                        <span className={isAct ? "job-status is-live" : "job-status"}>{entry.status}</span>
                      </div>
                    </button>
                    {sel && selMember && (
                      <div className="job-inline-log">
                        <BatchSwitcher
                          batch={entry}
                          selectedJobId={selMember.id}
                          onSelectJob={onSelectJob}
                          compact
                        />
                        <div className="inline-log-bar">
                          <span className="text-meta">{selMember.used_route || selMember.pinned_route || selMember.mode}</span>
                          <div className="cluster">
                            <Button variant="ghost" size="sm" onClick={() => onCopy(jLog?.output || "", t("copied"))}>
                              {t("copy")}
                            </Button>
                            {memberAct && <CancelButton id={selMember.id} onConfirm={() => onCancelJob(selMember.id)} t={t} />}
                            <Button variant="ghost" size="icon-sm" onClick={openWindow} aria-label={t("openWindow")}>
                              <Maximize size={11} trigger="parent" />
                            </Button>
                          </div>
                        </div>
                        <div className="inline-log-body">
                          {jLog?.output?.trim() ? (
                            <MarkdownView content={jLog.output} streaming={memberAct} compact />
                          ) : (
                            <pre className="log-raw compact">{outputText}</pre>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              const j = entry.job;
              const sel = selectedJobId === j.id;
              const isAct = j.status === "running" || j.status === "queued";
              const jLog = sel && jobLog?.id === j.id ? jobLog : null;
              return (
                <div key={j.id} className="job-item">
                  <button type="button" className={`job-row ${sel ? "sel" : ""}`} onClick={() => onSelectJob(j.id)}>
                    <div className="job-row-top">
                      <div className="job-meta-left">
                        <i className={`s-dot ${j.status}`} />
                        <span className="job-id">{j.id}</span>
                        <span className="job-tier">{j.tier}</span>
                        <JobSopMarks job={j} t={t} />
                        <JobMulticaMarks job={j} t={t} />
                      </div>
                      <span className="job-dur">{j.duration}</span>
                    </div>
                    <div className="job-prompt">{j.promptPreview || j.prompt}</div>
                    <div className="job-sub">
                      <span>{j.used_route || j.status}</span>
                      <span className={isAct ? "job-status is-live" : "job-status"}>{j.status}</span>
                    </div>
                  </button>
                  {sel && (
                    <div className="job-inline-log">
                      <div className="inline-log-bar">
                        <span className="text-meta">{j.used_route || j.mode}</span>
                        <JobMulticaMarks job={j} t={t} link />
                        <div className="cluster">
                          <Button variant="ghost" size="sm" onClick={() => onCopy(jLog?.output || "", t("copied"))}>
                            {t("copy")}
                          </Button>
                          {isAct && <CancelButton id={j.id} onConfirm={() => onCancelJob(j.id)} t={t} />}
                          <Button variant="ghost" size="icon-sm" onClick={openWindow} aria-label={t("openWindow")}>
                            <Maximize size={11} trigger="parent" />
                          </Button>
                        </div>
                      </div>
                      <div className="inline-log-body">
                        {jLog?.output?.trim() ? (
                          <MarkdownView content={jLog.output} streaming={isAct} compact />
                        ) : (
                          <pre className="log-raw compact">{outputText}</pre>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="jobs-split">
      <div className="jobs-pane">
        <div className="pane-head">
          <span className="pane-title">
            {t("queue")} ({entries.length})
          </span>
          <span className="pane-meta">
            {counts.running}r · {counts.queued}q
          </span>
        </div>
        {daemonState === "unreachable" && (
          <div className="warn-bar">
            <span>{t("daemonDown")}</span>
          </div>
        )}
        <div className="sheet-scroll-body" data-kubai-still="">
          {entries.length === 0 ? (
            <div className="empty">
              <div className="empty-title">{t("noJobs")}</div>
            </div>
          ) : (
            entries.map((entry) => {
              if (entry.kind === "batch") {
                const sel = entry.jobs.some((m) => m.id === selectedJobId);
                const isAct = entry.status === "running" || entry.status === "queued";
                return (
                  <div key={entry.batchId} className="job-item">
                    <button
                      type="button"
                      className={`job-row ${sel ? "sel" : ""}`}
                      onClick={() => {
                        if (!sel) onSelectJob(entry.jobs[0].id);
                      }}
                    >
                      <div className="job-row-top">
                        <div className="job-meta-left">
                          <i className={`s-dot ${entry.status}`} />
                          <span className="job-id">{entry.batchId}</span>
                          <span className="job-tier">{entry.groupName || t("fanoutLabel")}</span>
                          <span className="batch-progress">
                            {entry.doneCount}/{entry.jobs.length}
                          </span>
                        </div>
                        <span className="job-dur">{entry.duration}</span>
                      </div>
                      <div className="job-prompt">{entry.promptPreview || entry.prompt}</div>
                      <div className="job-sub">
                        <span>{entry.vendors.join(" · ") || `${entry.jobs.length} models`}</span>
                        <span className={isAct ? "job-status is-live" : "job-status"}>{entry.status}</span>
                      </div>
                    </button>
                  </div>
                );
              }
              const j = entry.job;
              const isAct = j.status === "running" || j.status === "queued";
              return (
                <div key={j.id} className="job-item">
                  <button
                    type="button"
                    className={`job-row ${selectedJobId === j.id ? "sel" : ""}`}
                    onClick={() => onSelectJob(j.id)}
                  >
                    <div className="job-row-top">
                      <div className="job-meta-left">
                        <i className={`s-dot ${j.status}`} />
                        <span className="job-id">{j.id}</span>
                        <span className="job-tier">{j.tier}</span>
                        <JobSopMarks job={j} t={t} />
                        <JobMulticaMarks job={j} t={t} />
                      </div>
                      <span className="job-dur">{j.duration}</span>
                    </div>
                    <div className="job-prompt">{j.promptPreview || j.prompt}</div>
                    <div className="job-sub">
                      <span>{j.used_route || j.status}</span>
                      <span className={isAct ? "job-status is-live" : "job-status"}>{j.status}</span>
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="jobs-pane jobs-detail">
        {selJob ? (
          <>
            <div className="log-detail-head">
              {activeBatch && (
                <div className="batch-detail-bar">
                  <div className="cluster">
                    <span className="job-id">{activeBatch.batchId}</span>
                    <span className="job-tier">{activeBatch.groupName || t("fanoutLabel")}</span>
                    <span className="batch-progress">
                      {t("batchMembers", { done: activeBatch.doneCount, total: activeBatch.jobs.length })}
                    </span>
                  </div>
                  <BatchSwitcher
                    batch={activeBatch}
                    selectedJobId={selJob.id}
                    onSelectJob={onSelectJob}
                  />
                </div>
              )}
              <div className="log-detail-meta">
                <div className="cluster">
                  <span className="log-detail-id">{selJob.id}</span>
                  <span className={`status-pill-tag ${selJob.status}`}>{selJob.status}</span>
                  <span className="job-tier">{selJob.tier}</span>
                  <JobSopMarks job={selJob} t={t} />
                  <JobMulticaMarks job={selJob} t={t} link />
                  {active && (
                    <span className="live-mark">
                      <LoaderCircle size={12} trigger="none" />
                      {t("live")}
                    </span>
                  )}
                  <span className="text-meta">{selJob.duration}</span>
                </div>
                <div className="cluster cluster-end">
                  <SegmentedControl<"output" | "trace" | "delivery">
                    label={t("outputView")}
                    value={effectiveView}
                    onValueChange={(v) => setLogView(v)}
                    options={[
                      { value: "output", label: t("output") },
                      {
                        value: "trace",
                        label: (
                          <span className="seg-label-wrap">
                            {t("trace")}
                            {traceCount > 0 && <span className="seg-badge">{traceCount}</span>}
                          </span>
                        ),
                      },
                      ...(showDeliveryTab
                        ? [{ value: "delivery" as const, label: t("delivery") }]
                        : []),
                    ]}
                  />
                  {log?.output?.trim() && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className={effectiveView === "output" ? undefined : "invisible pointer-events-none"}
                      tabIndex={effectiveView === "output" ? undefined : -1}
                      aria-hidden={effectiveView !== "output"}
                      onClick={() => setShowRaw((v) => !v)}
                    >
                      {showRaw ? t("renderedMode") : t("rawMode")}
                    </Button>
                  )}
                  <Button variant="default" size="sm" onClick={() => onCopy(log?.output || "", t("copied"))}>
                    {t("copyLog")}
                  </Button>
                  {active && <CancelButton id={selJob.id} onConfirm={() => onCancelJob(selJob.id)} t={t} />}
                </div>
              </div>
              <div className="log-detail-prompt">{selJob.prompt}</div>
              <div className="meta-pills">
                {selJob.used_route && (
                  <span>
                    {t("routeLabel")}: {selJob.used_route}
                  </span>
                )}
                <span>
                  {t("modeLabel")}: {selJob.mode}
                </span>
                {selJob.attempts > 1 && (
                  <span>
                    {t("attemptsLabel")}: {selJob.attempts}
                  </span>
                )}
              </div>
            </div>

            <div className="log-pane-body">
              {effectiveView === "delivery" ? (
                <DeliveryView
                  key={selJob.id}
                  jobId={selJob.id}
                  deliveries={deliveries}
                  loading={loadingDeliveries}
                  jobDeliveryStatus={selJob.delivery_status}
                  jobDeliveryErrors={selJob.delivery_errors}
                  demo={demo}
                  t={t}
                />
              ) : effectiveView === "trace" ? (
                <TracePanel job={selJob} trace={log?.trace} active={active} t={t} />
              ) : !showRaw && log?.output?.trim() ? (
                <MarkdownView content={log.output} streaming={active} />
              ) : (
                <pre className="log-raw">{outputText}</pre>
              )}
            </div>
          </>
        ) : (
          <div className="empty grow">
            <div className="empty-title">{t("noJobSel")}</div>
            <div className="empty-cmd">crew-axi spawn --tier low "…"</div>
          </div>
        )}
      </div>
    </div>
  );
}
