import { useRef, useState } from "react";
import { LayoutGroup, motion } from "motion/react";
import { MarkdownView } from "../../components/MarkdownView";
import type { PreviewController } from "../types";
import { parseChips } from "../useLiveFixture";

const spring = { type: "spring" as const, stiffness: 280, damping: 32 };

export function EditorialLedger({ c }: { c: PreviewController }) {
  const { fixture, tab, setTab, theme, setTheme, selectedJobId, setSelectedJobId } = c;
  const job = fixture.jobs.find((j) => j.id === selectedJobId) ?? fixture.jobs[1];
  const log = job ? fixture.logs[job.id] : undefined;
  const live = job && (job.status === "running" || job.status === "queued");
  const articleRef = useRef<HTMLDivElement>(null);
  const [chipDraft, setChipDraft] = useState("");

  return (
    <LayoutGroup>
      <div className="px-b">
        <header className="px-b-mast">
          <div className="px-b-issue">
            <span>Vol. 01 · observe only</span>
            <button type="button" className="px-btn px-b-theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? "warm paper" : "night edition"}
            </button>
          </div>
          <h1>Crew AXI</h1>
          <nav className="px-b-nav">
            {(["jobs", "stats", "config"] as const).map((t) => (
              <button key={t} type="button" className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                {t}
                {tab === t && <motion.i layoutId="px-b-rule" transition={spring} />}
              </button>
            ))}
          </nav>
        </header>

        {tab === "jobs" && (
          <div className="px-b-spread">
            <ol className="px-b-index">
              {fixture.jobs.map((j, n) => (
                <li key={j.id}>
                  <button type="button" className={j.id === job?.id ? "on" : ""} onClick={() => setSelectedJobId(j.id)}>
                    <em>{String(n + 1).padStart(2, "0")}</em>
                    <span>
                      <strong>{j.promptPreview}</strong>
                      <small>
                        {j.id} · {j.tier} · {j.status}
                      </small>
                    </span>
                    <b className="px-num">{j.duration}</b>
                  </button>
                </li>
              ))}
            </ol>
            <article className="px-b-article" ref={articleRef}>
              {job && (
                <>
                  <p className="px-kicker">
                    {job.tier} / {job.status} / {job.used_route ?? "unrouted"}
                  </p>
                  <h2>{job.prompt}</h2>
                  {log?.trace?.errors?.length ? <aside className="px-b-err">{log.trace.errors.join(" — ")}</aside> : null}
                  {log?.trace?.steps?.length ? (
                    <ul className="px-b-steps">
                      {log.trace.steps.map((s) => (
                        <li key={s.id}>
                          <i /> {s.title} <span>{s.status}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="px-b-body">
                    {log?.trace?.message || log?.output ? (
                      <MarkdownView content={log.trace?.message || log.output} streaming={Boolean(live)} />
                    ) : (
                      <p>This item is still in the queue. Nothing to read yet.</p>
                    )}
                  </div>
                  {live && (
                    <div className="px-b-cancel">
                      <span>Stop this run. No follow-up prompt. Cancel is terminal.</span>
                      <button type="button" className="px-btn solid danger" onClick={() => c.onCancel(job.id)}>
                        cancel {job.id}
                      </button>
                    </div>
                  )}
                </>
              )}
            </article>
          </div>
        )}

        {tab === "stats" && (
          <div className="px-b-stats px-scroll">
            <div className="px-b-lede">
              <p>
                <span className="px-b-drop">{c.fixture.stats.summary.total}</span>
                jobs in the ledger. Success sits at {c.fixture.stats.summary.successRate} percent. Fallbacks are a
                column, not a surprise — {c.fixture.stats.summary.fallbackCount} hops this window.
              </p>
            </div>
            <div className="px-b-cols">
              <section>
                <h3>Tiers</h3>
                {c.fixture.stats.tiers.map((t) => (
                  <p key={t.tier}>
                    <strong>{t.tier}</strong> {t.total} · {t.share}%
                  </p>
                ))}
              </section>
              <section>
                <h3>Projects</h3>
                {c.fixture.stats.projects.map((p) => (
                  <p key={p.name}>
                    <strong>{p.name}</strong> {p.total}
                  </p>
                ))}
              </section>
              <section>
                <h3>Routes</h3>
                {c.fixture.stats.routes.map((r) => (
                  <p key={r.route}>
                    <span className="px-num">{r.route}</span> {r.successRate}%
                  </p>
                ))}
              </section>
            </div>
            <div className="px-b-spark">
              {c.fixture.stats.daily.map((d) => (
                <i key={d.date} style={{ height: `${4 + d.total * 3}px` }} />
              ))}
            </div>
          </div>
        )}

        {tab === "config" && (
          <div className="px-b-config px-scroll">
            <div className="px-b-config-inner">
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
              {c.configSub === "routing"
                ? Object.entries(fixture.draft.tiers).map(([tier, routes]) => (
                    <section key={tier} className="px-b-recipe">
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
                      <ol>
                        {routes.map((r, i) => (
                          <li key={`${tier}-${i}`}>
                            <span>
                              {r.agent}:{r.model || "default"}
                              {r.effort ? `:${r.effort}` : ""}
                              {r.options ? `?${r.options}` : ""}
                            </span>
                            <span>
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
                : fixture.agents
                    .filter((a) => a.installed)
                    .map((a) => (
                      <p key={a.name} className="px-b-cli">
                        <strong>{a.name}</strong> — {a.enabled ? "in the edition" : "held"} ·{" "}
                        {(a.models ?? []).join(", ")}
                      </p>
                    ))}
            </div>
          </div>
        )}
      </div>
    </LayoutGroup>
  );
}
