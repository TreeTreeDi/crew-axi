import { useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { MarkdownView } from "../../components/MarkdownView";
import type { PreviewController } from "../types";
import { parseChips } from "../useLiveFixture";

const spring = { type: "spring" as const, stiffness: 420, damping: 36 };

export function SignalInstrument({ c }: { c: PreviewController }) {
  const { fixture, tab, setTab, theme, setTheme, selectedJobId, setSelectedJobId } = c;
  const job = fixture.jobs.find((j) => j.id === selectedJobId) ?? fixture.jobs[1];
  const log = job ? fixture.logs[job.id] : undefined;
  const live = job && (job.status === "running" || job.status === "queued");
  const traceRef = useRef<HTMLDivElement>(null);
  const [chipDraft, setChipDraft] = useState("");

  const bands = useMemo<[number, number, number]>(() => {
    const run = { low: 0, med: 0, hard: 0 };
    for (const j of fixture.jobs) {
      if (j.status === "running" || j.status === "queued") {
        if (j.tier === "low" || j.tier === "med" || j.tier === "hard") run[j.tier] += 1;
      }
    }
    return [Math.min(1, run.low), Math.min(1, run.med / 1.2), Math.min(1, run.hard / 1.2)];
  }, [fixture.jobs]);

  return (
    <LayoutGroup>
      <div className="px-c" data-bands={bands.join(",")}>
        <header className="px-c-bar px-glass">
          <span className="px-c-logo px-num">AXI</span>
          <div className="px-c-tabs">
            {(["jobs", "stats", "config"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`px-btn ${tab === t ? "solid" : ""}`}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="px-c-readout px-num">
            <span className={bands[0] > 0.2 ? "hot" : ""}>L {Math.round(bands[0])}</span>
            <span className={bands[1] > 0.2 ? "hot" : ""}>M {Math.round(bands[1])}</span>
            <span className={bands[2] > 0.2 ? "hot" : ""}>H {Math.round(bands[2])}</span>
          </div>
          <button type="button" className="px-btn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "day" : "night"}
          </button>
        </header>

        {tab === "jobs" && (
          <div className="px-c-jobs">
            <div className="px-c-table-wrap px-scroll">
              <table className="px-c-table">
                <thead>
                  <tr>
                    <th>id</th>
                    <th>tier</th>
                    <th>status</th>
                    <th>prompt</th>
                    <th>route</th>
                    <th>time</th>
                  </tr>
                </thead>
                <tbody>
                  {fixture.jobs.map((j) => {
                    const on = j.id === job?.id;
                    return (
                      <tr
                        key={j.id}
                        className={`${on ? "on" : ""} ${j.status}`}
                        onClick={() => setSelectedJobId(j.id)}
                      >
                        <td className="px-num">{j.id}</td>
                        <td className="px-c-tier">{j.tier}</td>
                        <td>
                          {on && <motion.span layoutId="px-c-sel" className="px-c-sel" transition={spring} />}
                          {j.status}
                        </td>
                        <td>{j.promptPreview}</td>
                        <td className="px-num">{j.used_route ?? "—"}</td>
                        <td className="px-num">{j.duration}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <aside className="px-c-drawer px-glass">
              {job && (
                <>
                  <div className="px-c-drawer-h">
                    <strong className="px-num">{job.id}</strong>
                    <span>{job.status}</span>
                  </div>
                  <div ref={traceRef} className="px-c-trace">
                    {log?.trace?.steps?.map((s) => (
                      <div key={s.id} className={`px-c-step ${s.status}`}>
                        {s.title}
                        <small>{s.status}</small>
                      </div>
                    ))}
                    {log?.trace?.errors?.length ? <pre className="px-a-err">{log.trace.errors.join("\n")}</pre> : null}
                    {log?.trace?.message || log?.output ? (
                      <MarkdownView content={log.trace?.message || log.output} streaming={Boolean(live)} />
                    ) : (
                      <p className="px-a-empty">No signal.</p>
                    )}
                  </div>
                  <AnimatePresence>
                    {live && (
                      <motion.div className="px-c-cancel" layoutId="px-c-cancel" transition={spring}>
                        <button type="button" className="px-btn solid danger" onClick={() => c.onCancel(job.id)}>
                          cancel {job.id}
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </aside>
          </div>
        )}

        {tab === "stats" && (
          <div className="px-c-stats px-scroll">
            <div className="px-c-cluster">
              {[
                ["TOTAL", c.fixture.stats.summary.total],
                ["OK%", c.fixture.stats.summary.successRate],
                ["FB", c.fixture.stats.summary.fallbackCount],
                ["RUN", c.fixture.counts.running],
              ].map(([k, v]) => (
                <div key={String(k)} className="px-c-dial px-glass">
                  <span className="px-kicker">{k}</span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            <table className="px-c-table">
              <tbody>
                {c.fixture.stats.routes.map((r) => (
                  <tr key={r.route}>
                    <td className="px-num">{r.route}</td>
                    <td className="px-num">{r.total}</td>
                    <td className="px-num">{r.successRate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === "config" && (
          <div className="px-c-config px-scroll">
            <div className="px-c-config-inner">
              <div className="px-a-sub">
                <button
                  type="button"
                  className={`px-btn ${c.configSub === "routing" ? "solid" : ""}`}
                  onClick={() => c.setConfigSub("routing")}
                >
                  routing
                </button>
                <button
                  type="button"
                  className={`px-btn ${c.configSub === "clis" ? "solid" : ""}`}
                  onClick={() => c.setConfigSub("clis")}
                >
                  cli
                </button>
              </div>
              {c.configSub === "routing" ? (
                <div className="px-c-board">
                  {Object.entries(fixture.draft.tiers).map(([tier, routes]) => (
                    <section key={tier}>
                      <h3>{tier}</h3>
                      <div className="px-a-chips">
                        {parseChips(fixture.draft.tier_notes[tier]).map((tag) => (
                          <button key={tag} type="button" className="px-chip-x" onClick={() => c.onRemoveChip(tier, tag)}>
                            {tag} ×
                          </button>
                        ))}
                        <input
                          className="px-chip-in"
                          placeholder="tag"
                          value={chipDraft}
                          onChange={(e) => setChipDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              c.onAddChip(tier, chipDraft);
                              setChipDraft("");
                            }
                          }}
                        />
                      </div>
                      {routes.map((r, i) => (
                        <div key={`${tier}-${i}`} className="px-c-route">
                          <span className="px-num">
                            {i + 1} {r.agent}/{r.model || "default"}
                          </span>
                          <span>
                            <button type="button" className="px-btn" aria-label="Move up" onClick={() => c.onMoveRoute(tier, i, -1)}>
                              ↑
                            </button>
                            <button type="button" className="px-btn" aria-label="Move down" onClick={() => c.onMoveRoute(tier, i, 1)}>
                              ↓
                            </button>
                          </span>
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              ) : (
                <div className="px-c-cli">
                  {fixture.agents
                    .filter((a) => a.installed)
                    .map((a) => (
                      <div key={a.name} className="px-c-dial px-glass">
                        <span className="px-kicker">{a.enabled ? "live" : "mute"}</span>
                        <b>{a.name}</b>
                        <small>{(a.selectedModels ?? a.models).join(" · ")}</small>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </LayoutGroup>
  );
}
