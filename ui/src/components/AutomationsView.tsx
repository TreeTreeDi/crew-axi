import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  AutomationItem,
  AutomationRunItem,
  AutomationsPayload,
  CreateAutomationInput,
} from "@/lib/api";
import type { Translator } from "@/lib/i18n";

interface AutomationsViewProps {
  data: AutomationsPayload | null;
  tiers: string[];
  onCreate: (input: CreateAutomationInput) => Promise<void>;
  onRun: (name: string) => void;
  onToggle: (name: string) => void;
  onAck: (name: string) => void;
  onOpenJob: (jobId: string) => void;
  t: Translator;
}

function outcomeColor(outcome: AutomationRunItem["outcome"]): string {
  switch (outcome) {
    case "skipped":
      return "var(--faint)";
    case "quiet":
      return "var(--ok)";
    case "running":
      return "var(--run)";
    case "attention":
      return "var(--warn)";
    case "failed":
      return "var(--danger)";
  }
}

function outcomeHeight(outcome: AutomationRunItem["outcome"]): number {
  switch (outcome) {
    case "skipped":
      return 10;
    case "quiet":
      return 18;
    case "running":
      return 20;
    case "attention":
    case "failed":
      return 24;
  }
}

function outcomeLabel(outcome: AutomationRunItem["outcome"], t: Translator): string {
  switch (outcome) {
    case "skipped":
      return t("autoSkipped");
    case "quiet":
      return t("autoQuiet");
    case "running":
      return t("autoRunning");
    case "attention":
      return t("autoAttention");
    case "failed":
      return t("autoFailed");
  }
}

function triggerDotColor(item: AutomationItem): string {
  if (item.tripped || item.last_outcome === "failed") return "var(--danger)";
  if (item.runs.some((r) => r.outcome === "attention" && !r.acked)) return "var(--warn)";
  if (!item.enabled) return "var(--faint)";
  return "var(--ok)";
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function AutomationsView({
  data,
  tiers,
  onCreate,
  onRun,
  onToggle,
  onAck,
  onOpenJob,
  t,
}: AutomationsViewProps) {
  const items = data?.items ?? [];
  const [selectedName, setSelectedName] = useState<string | null>(items[0]?.name ?? null);
  const [selectedRunIdx, setSelectedRunIdx] = useState<number>(0);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formName, setFormName] = useState("");
  const [formKind, setFormKind] = useState<"schedule" | "hook" | "once">("schedule");
  const [formEvery, setFormEvery] = useState("10m");
  const [formOnceBy, setFormOnceBy] = useState("+20m");
  const [formTier, setFormTier] = useState(tiers[0] ?? "low");
  const [formPrompt, setFormPrompt] = useState("");
  const [formPrecheck, setFormPrecheck] = useState("");
  const [formCwd, setFormCwd] = useState("");
  const [formAllowWrite, setFormAllowWrite] = useState(false);

  const handleSubmitCreate = async () => {
    if (!formName.trim() || !formPrompt.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: formName.trim(),
        kind: formKind,
        every: formKind === "schedule" ? formEvery.trim() || "10m" : undefined,
        once_by: formKind === "once" ? formOnceBy.trim() || "+20m" : undefined,
        tier: formTier,
        prompt: formPrompt.trim(),
        precheck: formPrecheck.trim() || undefined,
        cwd: formCwd.trim() || undefined,
        allow_write: formAllowWrite,
      });
      setSelectedName(formName.trim());
      setFormName("");
      setFormPrompt("");
      setFormPrecheck("");
      setFormAllowWrite(false);
      setCreating(false);
    } finally {
      setSubmitting(false);
    }
  };

  const renderCreateForm = () => (
    <div
      style={{
        maxWidth: 520,
        width: "100%",
        margin: "24px auto",
        padding: "20px 22px",
        borderRadius: 14,
        background: "var(--sheet)",
        boxShadow: "var(--shadow-sheet)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        textAlign: "left",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <strong style={{ fontSize: 15 }}>{t("autoNew")}</strong>
        <Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
          {t("cancel")}
        </Button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
        <input
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          placeholder="ci-watch"
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--sheet-sub)",
            color: "var(--ink)",
            fontFamily: "var(--mono)",
            fontSize: 12.5,
          }}
        />
        <select
          value={formTier}
          onChange={(e) => setFormTier(e.target.value)}
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--sheet-sub)",
            color: "var(--ink)",
            fontFamily: "var(--mono)",
            fontSize: 12,
          }}
        >
          {(tiers.length ? tiers : ["low", "med", "hard"]).map((tier) => (
            <option key={tier} value={tier}>
              {tier}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <SegmentedControl<"schedule" | "hook" | "once">
          label={t("autoNew")}
          value={formKind}
          onValueChange={setFormKind}
          options={[
            { value: "schedule", label: t("autoKindSchedule") },
            { value: "hook", label: t("autoKindHook") },
            { value: "once", label: t("autoKindOnce") },
          ]}
        />
        {formKind === "schedule" && (
          <input
            value={formEvery}
            onChange={(e) => setFormEvery(e.target.value)}
            placeholder="10m"
            style={{
              width: 88,
              padding: "5px 9px",
              borderRadius: 8,
              border: "1px solid var(--line)",
              background: "var(--sheet-sub)",
              color: "var(--ink)",
              fontFamily: "var(--mono)",
              fontSize: 12,
            }}
          />
        )}
        {formKind === "once" && (
          <input
            value={formOnceBy}
            onChange={(e) => setFormOnceBy(e.target.value)}
            placeholder="+20m"
            style={{
              width: 110,
              padding: "5px 9px",
              borderRadius: 8,
              border: "1px solid var(--line)",
              background: "var(--sheet-sub)",
              color: "var(--ink)",
              fontFamily: "var(--mono)",
              fontSize: 12,
            }}
          />
        )}
      </div>

      <textarea
        rows={3}
        value={formPrompt}
        onChange={(e) => setFormPrompt(e.target.value)}
        placeholder="排查失败 CI；存量 flaky 建议 retry，真实报错第一行输出 ATTENTION:"
        style={{
          padding: "8px 10px",
          borderRadius: 8,
          border: "1px solid var(--line)",
          background: "var(--sheet-sub)",
          color: "var(--ink)",
          fontSize: 12.5,
          resize: "vertical",
        }}
      />

      <details style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
        <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--muted)" }}>
          {t("autoAdvanced")}
        </summary>
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <input
            value={formPrecheck}
            onChange={(e) => setFormPrecheck(e.target.value)}
            placeholder="0-token precheck (e.g. dtis pipeline --has-failed)"
            style={{
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid var(--line)",
              background: "var(--sheet-sub)",
              color: "var(--ink)",
              fontFamily: "var(--mono)",
              fontSize: 11.5,
            }}
          />
          <input
            value={formCwd}
            onChange={(e) => setFormCwd(e.target.value)}
            placeholder="cwd (default: current directory)"
            style={{
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid var(--line)",
              background: "var(--sheet-sub)",
              color: "var(--ink)",
              fontFamily: "var(--mono)",
              fontSize: 11.5,
            }}
          />
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ink-2)" }}>
            <input
              type="checkbox"
              checked={formAllowWrite}
              onChange={(e) => setFormAllowWrite(e.target.checked)}
            />
            {t("autoWritable")} (--allow-write)
          </label>
        </div>
      </details>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button
          variant="primary"
          size="sm"
          disabled={submitting || !formName.trim() || !formPrompt.trim()}
          onClick={() => void handleSubmitCreate()}
        >
          {t("autoCreateBtn")}
        </Button>
      </div>
    </div>
  );

  useEffect(() => {
    if (!items.length) {
      setSelectedName(null);
      return;
    }
    if (!selectedName || !items.some((i) => i.name === selectedName)) {
      setSelectedName(items[0].name);
      setSelectedRunIdx(Math.max(0, items[0].runs.length - 1));
    }
  }, [items, selectedName]);

  const selected = items.find((i) => i.name === selectedName) ?? items[0] ?? null;

  const openAlerts = items.filter(
    (a) =>
      a.tripped ||
      a.runs.some((r) => (r.outcome === "attention" || r.outcome === "failed") && !r.acked),
  );
  const primaryAlert = openAlerts[0];

  if (creating) {
    return <main className="panel">{renderCreateForm()}</main>;
  }

  if (!items.length) {
    return (
      <main
        className="panel"
        style={{
          padding: "44px 24px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
          textAlign: "center",
        }}
      >
        <p style={{ color: "var(--muted)", fontSize: 13 }}>{t("autoEmpty")}</p>
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          + {t("autoNew")}
        </Button>
      </main>
    );
  }

  const runs = selected?.runs.slice(-16) ?? [];
  const safeIdx = runs.length > 0 ? Math.min(selectedRunIdx, runs.length - 1) : -1;
  const activeRun = safeIdx >= 0 ? runs[safeIdx] : null;
  const padBars = Math.max(0, 16 - runs.length);
  const itemTotal = (selected?.skipped_count ?? 0) + (selected?.triggered_count ?? 0);
  const itemSavedPct =
    itemTotal > 0 ? Math.round(((selected?.skipped_count ?? 0) / itemTotal) * 100) : 0;

  return (
    <main className="panel" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* 1-line quiet / attention banner + 0-token visual meter */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "10px 16px",
          borderBottom: "1px solid var(--line)",
          background: primaryAlert
            ? "color-mix(in srgb, var(--warn) 6%, var(--sheet))"
            : "var(--sheet-sub)",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              background: primaryAlert ? "var(--warn)" : "var(--ok)",
              flexShrink: 0,
            }}
          />
          {primaryAlert ? (
            <span style={{ fontSize: 13 }}>
              <strong>{primaryAlert.name}</strong>
              <span style={{ color: "var(--ink-2)", marginLeft: 8 }}>
                {primaryAlert.runs[primaryAlert.runs.length - 1]?.summary ?? t("autoTripped")}
              </span>
            </span>
          ) : (
            <span style={{ fontSize: 13 }}>
              <strong>{t("allQuiet")}</strong>
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--muted)",
            }}
          >
            <span>{t("autoSaved")}</span>
            <div
              style={{
                width: 72,
                height: 6,
                borderRadius: 999,
                background: "var(--line)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${data?.savedPct ?? 0}%`,
                  height: "100%",
                  background: "var(--ok)",
                  borderRadius: 999,
                }}
              />
            </div>
            <span style={{ fontFamily: "var(--mono)", color: "var(--ink)", fontWeight: 600 }}>
              {data?.savedPct ?? 0}%
            </span>
          </div>
          {primaryAlert && (
            <Button variant="primary" size="sm" onClick={() => onAck(primaryAlert.name)}>
              {t("autoAck")}
            </Button>
          )}
          <Button variant="default" size="sm" onClick={() => setCreating(true)}>
            + {t("autoNew")}
          </Button>
        </div>
      </div>

      {/* Master-Detail Split */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "260px minmax(0, 1fr)",
          minHeight: 380,
          flex: 1,
        }}
      >
        {/* Left: Ultra-clean trigger list */}
        <div style={{ padding: 8, borderRight: "1px solid var(--line)", overflowY: "auto" }}>
          {items.map((item) => {
            const isSel = item.name === selected?.name;
            const spark = item.runs.slice(-10);
            return (
              <div
                key={item.name}
                onClick={() => {
                  setSelectedName(item.name);
                  setSelectedRunIdx(Math.max(0, Math.min(15, item.runs.length - 1)));
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "10px 10px",
                  borderRadius: 10,
                  cursor: "pointer",
                  background: isSel ? "var(--row-sel)" : "transparent",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 999,
                      background: triggerDotColor(item),
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 550,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item.name}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)" }}>
                      {item.cadence ?? item.once_by ?? item.kind}
                    </div>
                  </div>
                </div>
                <div style={{ display: "inline-flex", alignItems: "flex-end", gap: 2, height: 14 }}>
                  {spark.map((r) => (
                    <span
                      key={r.id}
                      style={{
                        width: 3,
                        height: r.outcome === "skipped" ? 5 : r.outcome === "quiet" ? 10 : 14,
                        borderRadius: 1.5,
                        background: outcomeColor(r.outcome),
                        opacity: r.outcome === "skipped" ? 0.45 : 0.9,
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right: Visual-First Inspector */}
        {selected && (
          <div style={{ padding: "20px 22px", display: "flex", flexDirection: "column", gap: 18 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontSize: 16, fontWeight: 650 }}>{selected.name}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className="pill" style={{ fontFamily: "var(--mono)", fontSize: 11 }} />
                      }
                    >
                      {selected.cadence ?? selected.once_by ?? selected.kind}
                    </TooltipTrigger>
                    <TooltipContent>
                      {selected.kind} · grace {selected.missed_grace_minutes}m
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger render={<span className="pill" style={{ fontSize: 11 }} />}>
                      {selected.tripped
                        ? t("autoTripped")
                        : selected.read_only
                          ? t("autoReadOnly")
                          : t("autoWritable")}
                    </TooltipTrigger>
                    <TooltipContent>
                      {selected.read_only ? "--read-only" : "--allow-write"} · breaker{" "}
                      {selected.consecutive_failures}/{selected.circuit_breaker_threshold}
                    </TooltipContent>
                  </Tooltip>

                  <span className="pill" style={{ fontFamily: "var(--mono)", fontSize: 11 }}>
                    {selected.tier}
                  </span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Button variant="default" size="sm" onClick={() => onRun(selected.name)}>
                  ▶ {t("autoRunNow")}
                </Button>
                <Button
                  variant={selected.enabled ? "ghost" : "primary"}
                  size="sm"
                  onClick={() => onToggle(selected.name)}
                >
                  {selected.enabled ? "Pause" : "Resume"}
                </Button>
              </div>
            </div>

            {/* Clickable 16-bar heartbeat strip */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 11.5,
                  color: "var(--muted)",
                }}
              >
                <span>{t("autoHeartbeat")}</span>
                {itemTotal > 0 && (
                  <span style={{ fontFamily: "var(--mono)" }}>
                    {t("autoSaved")} {itemSavedPct}%
                  </span>
                )}
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(16, minmax(0, 1fr))",
                  gap: 5,
                  height: 36,
                  alignItems: "end",
                  padding: "6px 8px",
                  borderRadius: 10,
                  background: "var(--sheet-sub)",
                  border: "1px solid var(--line)",
                }}
              >
                {Array.from({ length: padBars }).map((_, i) => (
                  <span
                    key={`pad-${i}`}
                    style={{ height: 4, borderRadius: 2, background: "var(--line)" }}
                  />
                ))}
                {runs.map((r, i) => (
                  <button
                    key={r.id}
                    type="button"
                    title={`${formatShortTime(r.ts)} · ${r.summary}`}
                    onClick={() => setSelectedRunIdx(i)}
                    style={{
                      border: 0,
                      borderRadius: 4,
                      height: outcomeHeight(r.outcome),
                      background: outcomeColor(r.outcome),
                      opacity: r.outcome === "skipped" ? 0.45 : 0.92,
                      cursor: "pointer",
                      outline: i === safeIdx ? "2px solid var(--ink)" : "none",
                      outlineOffset: 2,
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Single Selected Run Output Card */}
            {activeRun && (
              <div
                style={{
                  borderRadius: 12,
                  padding: "12px 14px",
                  background: "var(--sheet-sub)",
                  border: "1px solid var(--line)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="pill" style={{ fontSize: 11 }}>
                      {outcomeLabel(activeRun.outcome, t)}
                    </span>
                    <span style={{ fontFamily: "var(--mono)", fontSize: 11.5, color: "var(--muted)" }}>
                      {formatShortTime(activeRun.ts)}
                      {activeRun.duration_sec !== undefined ? ` · ${activeRun.duration_sec}s` : ""}
                    </span>
                  </div>
                  {activeRun.job_id && (
                    <Button variant="ghost" size="sm" onClick={() => onOpenJob(activeRun.job_id!)}>
                      {t("autoViewTrace")} {activeRun.job_id} ↗
                    </Button>
                  )}
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.55 }}>{activeRun.summary}</div>
              </div>
            )}

            {/* Collapsed Config Details */}
            <details style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--muted)" }}>
                {t("autoConfigSummary")}
              </summary>
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                <pre
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: 11.5,
                    background: "var(--sheet-sub)",
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    padding: "8px 10px",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {`precheck: ${selected.precheck ?? "none"}\ncwd: ${selected.cwd}`}
                </pre>
                <pre
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: 11.5,
                    background: "var(--sheet-sub)",
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    padding: "8px 10px",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {selected.prompt}
                </pre>
              </div>
            </details>
          </div>
        )}
      </div>
    </main>
  );
}
