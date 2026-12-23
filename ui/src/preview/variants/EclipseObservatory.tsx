import { useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { MarkdownView } from "../../components/MarkdownView";
import type { PreviewController } from "../types";
import { parseChips } from "../useLiveFixture";

const spring = { type: "spring" as const, stiffness: 380, damping: 34, mass: 0.8 };

export function EclipseObservatory({ c }: { c: PreviewController }) {
  const { fixture, tab, setTab, theme, setTheme, selectedJobId, setSelectedJobId } = c;
  const job = fixture.jobs.find((j) => j.id === selectedJobId) ?? fixture.jobs[1];
  const log = job ? fixture.logs[job.id] : undefined;
  const paneRef = useRef<HTMLDivElement>(null);
  const [chipDraft, setChipDraft] = useState("");

  const live = job && (job.status === "running" || job.status === "queued");

  return (
    <LayoutGroup>
      <div className="px-a">
        <header className="px-a-nav px-glass">
          <div className="px-a-brand">
            <span className="px-kicker">crew-axi</span>
            <strong>observatory</strong>
          </div>
          <div className="px-a-tabs">
            {(["jobs", "stats", "config"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`px-btn ${tab === t ? "solid" : ""}`}
                onClick={() => setTab(t)}
              >
                {t === "jobs" ? `jobs ${fixture.counts.running}` : t}
              </button>
            ))}
          </div>
          <button type="button" className="px-btn" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "light" : "eclipse"}
          </button>
        </header>

        {tab === "jobs" && (
          <div className="px-a-jobs">
            <aside className="px-a-spine">
              <div className="px-kicker">queue</div>
              {fixture.jobs.map((j) => {
                const on = j.id === job?.id;
                return (
                  <button
                    key={j.id}
                    type="button"
                    className={`px-a-tick ${on ? "on" : ""} ${j.status}`}
                    onClick={() => setSelectedJobId(j.id)}
                  >
                    {on && <motion.span layoutId="px-a-dot" className="px-a-dot" transition={spring} />}
                    <span className="px-a-id px-num">{j.id}</span>
                    <span className="px-a-tier">{j.tier}</span>
                    <span className="px-a-prompt">{j.promptPreview}</span>
                    <span className="px-a-dur px-num">{j.duration}</span>
                  </button>
                );
              })}
            </aside>

            <section className="px-a-page">
              {job && (
                <>
                  <div className="px-a-hero">
                    <motion.div layoutId={`job-${job.id}`} transition={spring} className="px-a-id px-num">
                      {job.id}
                    </motion.div>
                    <h1>{job.prompt}</h1>
                    <div className="px-a-meta">
                      <span className={`px-a-status ${job.status}`}>{job.status}</span>
                      <span className="px-num">{job.used_route ?? "—"}</span>
                      <span className="px-num">{job.duration}</span>
                    </div>
                  </div>
                  <div ref={paneRef} className="px-a-trace px-scroll">
                    {log?.trace?.errors?.length ? (
                      <div className="px-a-err">{log.trace.errors.join("\n")}</div>
                    ) : null}
                    {log?.trace?.steps?.length ? (
                      <ol className="px-a-steps">
                        {log.trace.steps.map((s) => (
                          <li key={s.id} className={s.status}>
                            <span>{s.title}</span>
                            <span className="px-num">{s.status}</span>
                          </li>
                        ))}
                      </ol>
                    ) : null}
                    {log?.trace?.message || log?.output ? (
                      <div className="px-a-md">
                        <MarkdownView
                          content={log.trace?.message || log.output}
                          streaming={Boolean(live)}
                        />
                      </div>
                    ) : (
                      <p className="px-a-empty">Queued. No trace yet.</p>
                    )}
                  </div>
                  <AnimatePresence>
                    {live && (
                      <motion.div
                        className="px-a-cancel px-live"
                        initial={{ y: 24, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 24, opacity: 0 }}
                        transition={spring}
                      >
                        <span>live · {job.tier} · {job.used_route}</span>
                        <button type="button" className="px-btn solid danger" onClick={() => c.onCancel(job.id)}>
                          cancel {job.id}
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </section>
          </div>
        )}

        {tab === "stats" && <EclipseStats c={c} />}
        {tab === "config" && (
          <EclipseConfig c={c} chipDraft={chipDraft} setChipDraft={setChipDraft} />
        )}
      </div>
    </LayoutGroup>
  );
}

function EclipseStats({ c }: { c: PreviewController }) {
  const s = c.fixture.stats.summary;
  return (
    <div className="px-a-stats px-scroll">
      <div className="px-a-kpis">
        {[
          [String(s.total), "jobs"],
          [`${s.successRate}%`, "success"],
          [String(s.fallbackCount), "fallbacks"],
          [`${Math.round(s.totalDurationSec / 3600)}h`, "async"],
        ].map(([n, l]) => (
          <div key={l}>
            <div className="px-a-giant">{n}</div>
            <div className="px-kicker">{l}</div>
          </div>
        ))}
      </div>
      <div className="px-a-bars">
        {c.fixture.stats.daily.slice(-18).map((d) => (
          <i
            key={d.date}
            title={`${d.date} ${d.total}`}
            style={{ height: `${8 + d.total * 4}px` }}
            className={d.failed + d.killed > 0 ? "bad" : ""}
          />
        ))}
      </div>
      <table className="px-a-table">
        <thead>
          <tr>
            <th>route</th>
            <th>calls</th>
            <th>ok</th>
          </tr>
        </thead>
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
  );
}

function EclipseConfig({
  c,
  chipDraft,
  setChipDraft,
}: {
  c: PreviewController;
  chipDraft: string;
  setChipDraft: (v: string) => void;
}) {
  const { fixture, configSub, setConfigSub } = c;
  return (
    <div className="px-a-config px-scroll">
      <div className="px-a-config-inner">
        <div className="px-a-sub">
          <button type="button" className={`px-btn ${configSub === "routing" ? "solid" : ""}`} onClick={() => setConfigSub("routing")}>
            routing
          </button>
          <button type="button" className={`px-btn ${configSub === "clis" ? "solid" : ""}`} onClick={() => setConfigSub("clis")}>
            cli
          </button>
        </div>
        {configSub === "routing" ? (
          Object.entries(fixture.draft.tiers).map(([tier, routes]) => (
            <section key={tier} className="px-a-tier">
              <div className="px-a-tier-h">
                <h2>{tier}</h2>
                <div className="px-a-chips">
                  {parseChips(fixture.draft.tier_notes[tier]).map((tag) => (
                    <button key={tag} type="button" className="px-chip-x" onClick={() => c.onRemoveChip(tier, tag)}>
                      {tag} ×
                    </button>
                  ))}
                  <input
                    className="px-chip-in"
                    placeholder="add tag"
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
              </div>
              <ol>
                {routes.map((r, i) => (
                  <li key={`${tier}-${i}`}>
                    <span className="px-num">{i + 1}</span>
                    <span>
                      {r.agent} / {r.model || "default"} {r.effort} {r.options ? `?${r.options}` : ""}
                    </span>
                    <span className="px-a-ords">
                      <button type="button" className="px-btn" aria-label="Move up" onClick={() => c.onMoveRoute(tier, i, -1)}>
                        ↑
                      </button>
                      <button type="button" className="px-btn" aria-label="Move down" onClick={() => c.onMoveRoute(tier, i, 1)}>
                        ↓
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ))
        ) : (
          <div className="px-a-cli">
            {fixture.agents
              .filter((a) => a.installed)
              .map((a) => (
                <div key={a.name} className="px-a-cli-row">
                  <strong className="px-num">{a.name}</strong>
                  <span>{a.enabled ? "on" : "off"}</span>
                  <span className="px-a-chips">
                    {(a.selectedModels ?? a.models).slice(0, 4).map((m) => (
                      <span key={m} className="px-chip-x">
                        {m}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
