import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Maximize2 } from "lucide-react";
import { ReasoningTrail, type PlanStep } from "./designme/reasoning-trail/ReasoningTrail";
import { SegmentedControl } from "./designme/segmented-control/SegmentedControl";
import { StatusPill, type StatusPillState } from "./designme/status-pill/StatusPill";
import { TraceView, type TraceSpan } from "./designme/trace-view/TraceView";
import { MarkdownView } from "./MarkdownView";
import {
  IS_NATIVE,
  UI_MODE,
  dedupeStepDetail,
  postNative,
  trimThoughtCleanly,
  type JobLogPayload,
  type JobSummary,
  type TraceSummary,
} from "../lib/api";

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
  t: (k: string) => string;
}

type LogViewMode = "auto" | "output" | "trace";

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
  t: (k: string) => string;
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
      <div className="empty" style={{ margin: "auto" }}>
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
        <ReasoningTrail
          running={active}
          title={t("plan")}
          plan={planSteps}
          defaultOpen={true}
          bare={false}
        />
      )}

      {spans.length > 0 && (
        <TraceView
          title={`${t("steps")} (${spans.length})`}
          spans={spans}
          status={active ? `${t("working")} · ${spans.length}` : `${t("done")} · ${spans.length}`}
        />
      )}

      {trace.errors.length > 0 && (
        <div className="trace-errors">{trace.errors.join("\n")}</div>
      )}

      {cleanThought && (
        <div className="trace-thought-box">
          <button
            type="button"
            className="trace-thought-toggle"
            aria-expanded={thoughtOpen}
            onClick={() => setThoughtOpen((v) => !v)}
          >
            <span>{t("thinking")}</span>
            {thoughtOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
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
  t,
}: JobsViewProps) {
  const [logView, setLogView] = useState<LogViewMode>("auto");
  const [showRaw, setShowRaw] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLogView("auto");
    setShowRaw(false);
  }, [selectedJobId]);

  const selJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const log = selJob && jobLog?.id === selJob.id ? jobLog : null;
  const active = Boolean(selJob && (selJob.status === "running" || selJob.status === "queued"));
  const traceCount = log?.trace?.steps.length ?? 0;

  const effectiveView: "output" | "trace" =
    logView !== "auto"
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
    const visible = jobs.slice(0, 12);
    return (
      <div className="sheet">
        {daemonState === "unreachable" && (
          <div className="warn-bar">
            <span>pueued unreachable</span>
            <span className="mono">brew services start pueue</span>
          </div>
        )}
        <div className="sheet-scroll-body">
          {visible.length === 0 ? (
            <div className="empty">
              <div className="empty-title">{t("noJobs")}</div>
              <div className="empty-cmd">crew-axi spawn --tier low "…"</div>
            </div>
          ) : (
            visible.map((j) => {
              const sel = selectedJobId === j.id;
              const isAct = j.status === "running" || j.status === "queued";
              const jLog = sel && jobLog?.id === j.id ? jobLog : null;
              return (
                <div key={j.id} className="job-item">
                  <button
                    type="button"
                    className={`job-row ${sel ? "sel" : ""}`}
                    onClick={() => onSelectJob(j.id)}
                  >
                    <div className="job-row-top">
                      <div className="job-meta-left">
                        <i className={`s-dot ${j.status}`} />
                        <span className="job-id">{j.id}</span>
                        <span className="job-tier">{j.tier}</span>
                      </div>
                      <span className="job-dur">{j.duration}</span>
                    </div>
                    <div className="job-prompt">{j.promptPreview || j.prompt}</div>
                    <div className="job-sub">
                      <span>{j.used_route || j.status}</span>
                      <span style={{ color: isAct ? "var(--ok)" : undefined }}>{j.status}</span>
                    </div>
                  </button>
                  {sel && (
                    <div className="job-inline-log">
                      <div className="inline-log-bar">
                        <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>
                          {j.used_route || j.mode}
                        </span>
                        <div style={{ display: "flex", gap: 5 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ height: 22, fontSize: 11 }}
                            onClick={() => onCopy(jLog?.output || "", t("copied"))}
                          >
                            {t("copy")}
                          </button>
                          {isAct && (
                            <button
                              type="button"
                              className="btn danger"
                              style={{ height: 22, fontSize: 11, padding: "0 7px" }}
                              onClick={() => onCancelJob(j.id)}
                            >
                              {t("cancel")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn ghost icon"
                            style={{ height: 22, width: 22 }}
                            onClick={openWindow}
                            aria-label={t("openWindow")}
                          >
                            <Maximize2 size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="inline-log-body">
                        {jLog?.output?.trim() ? (
                          <MarkdownView content={jLog.output} streaming={isAct} compact />
                        ) : (
                          <pre className="log-raw" style={{ fontSize: 11 }}>{outputText}</pre>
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
            {t("queue")} ({jobs.length})
          </span>
          <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>
            {counts.running}r · {counts.queued}q
          </span>
        </div>
        {daemonState === "unreachable" && (
          <div className="warn-bar">
            <span>pueued down</span>
          </div>
        )}
        <div className="sheet-scroll-body">
          {jobs.length === 0 ? (
            <div className="empty">
              <div className="empty-title">{t("noJobs")}</div>
            </div>
          ) : (
            jobs.map((j) => {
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
                      </div>
                      <span className="job-dur">{j.duration}</span>
                    </div>
                    <div className="job-prompt">{j.promptPreview || j.prompt}</div>
                    <div className="job-sub">
                      <span>{j.used_route || j.status}</span>
                      <span style={{ color: isAct ? "var(--ok)" : undefined }}>{j.status}</span>
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="jobs-pane">
        {selJob ? (
          <>
            <div className="log-detail-head">
              <div className="log-detail-meta">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
                    {selJob.id}
                  </span>
                  <span className={`status-pill-tag ${selJob.status}`}>{selJob.status}</span>
                  <span className="job-tier">{selJob.tier}</span>
                  <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                    {selJob.duration}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <SegmentedControl<"output" | "trace">
                    label="Output view"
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
                    ]}
                  />
                  {effectiveView === "output" && log?.output?.trim() && (
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ height: 25, fontSize: 11.5 }}
                      onClick={() => setShowRaw((v) => !v)}
                    >
                      {showRaw ? t("renderedMode") : t("rawMode")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 25, fontSize: 11.5 }}
                    onClick={() => onCopy(log?.output || "", t("copied"))}
                  >
                    {t("copyLog")}
                  </button>
                  {active && (
                    <button
                      type="button"
                      className="btn danger"
                      style={{ height: 25, fontSize: 11.5 }}
                      onClick={() => onCancelJob(selJob.id)}
                    >
                      {t("cancel")}
                    </button>
                  )}
                </div>
              </div>
              <div className="log-detail-prompt">{selJob.prompt}</div>
              <div className="meta-pills">
                {selJob.used_route && <span>route: {selJob.used_route}</span>}
                <span>mode: {selJob.mode}</span>
                {selJob.attempts > 1 && <span>attempts: {selJob.attempts}</span>}
              </div>
            </div>

            <div ref={paneRef} className="log-pane-body">
              {effectiveView === "trace" ? (
                <TracePanel job={selJob} trace={log?.trace} active={active} t={t} />
              ) : !showRaw && log?.output?.trim() ? (
                <MarkdownView content={log.output} streaming={active} />
              ) : (
                <pre className="log-raw">{outputText}</pre>
              )}
            </div>
          </>
        ) : (
          <div className="empty" style={{ margin: "auto" }}>
            <div className="empty-title">{t("noJobSel")}</div>
            <div className="empty-cmd">crew-axi spawn --tier low "…"</div>
          </div>
        )}
      </div>
    </div>
  );
}
