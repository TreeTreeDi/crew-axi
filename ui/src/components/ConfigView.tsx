import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { SegmentedControl } from "./designme/segmented-control/SegmentedControl";
import {
  apiProbeAgent,
  apiSaveCatalog,
  draftToYaml,
  type AgentInfo,
  type DraftConfig,
  type RouteObj,
  type ServerState,
  type UiCatalog,
} from "../lib/api";

interface ConfigViewProps {
  serverState: ServerState | null;
  draft: DraftConfig | null;
  onDraftChange: (next: DraftConfig) => void;
  onCatalogUpdated: (catalog: UiCatalog, agents: AgentInfo[]) => void;
  onAgentsUpdated: (agents: AgentInfo[]) => void;
  onToast: (msg: string) => void;
  t: (k: string) => string;
}

const EFFORTS = ["", "low", "medium", "high", "xhigh"];
const TIMEOUTS = [180, 300, 600, 900, 1200, 1800];

function parseTags(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[、,，]+/)) {
    const t = part.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function serializeTags(tags: string[]): string {
  return tags.join("、");
}

export function ConfigView({
  serverState,
  draft,
  onDraftChange,
  onCatalogUpdated,
  onAgentsUpdated,
  onToast,
  t,
}: ConfigViewProps) {
  const [sub, setSub] = useState<"routing" | "clis">("routing");
  const [showYaml, setShowYaml] = useState(false);
  const [openPop, setOpenPop] = useState<{ tier: string; idx: number; flipUp: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const [customAgent, setCustomAgent] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  const [cliInputs, setCliInputs] = useState<Record<string, string>>({});
  const [addingTagTier, setAddingTagTier] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState("");
  const popSearchRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);

  const openTagInput = (tier: string) => {
    setAddingTagTier(tier);
    setTagInput("");
    setTimeout(() => tagInputRef.current?.focus(), 0);
  };

  const commitTag = (tier: string, rawVal: string, keepOpen = true) => {
    if (!draft) return;
    const incoming = parseTags(rawVal);
    if (incoming.length > 0) {
      const existing = parseTags(draft.tier_notes[tier]);
      const merged = [...existing];
      for (const tag of incoming) {
        if (!merged.includes(tag)) merged.push(tag);
      }
      onDraftChange({
        ...draft,
        tier_notes: { ...draft.tier_notes, [tier]: serializeTags(merged) },
      });
    }
    setTagInput("");
    if (!keepOpen) setAddingTagTier(null);
  };

  const removeTag = (tier: string, tag: string) => {
    if (!draft) return;
    const next = parseTags(draft.tier_notes[tier]).filter((x) => x !== tag);
    onDraftChange({
      ...draft,
      tier_notes: { ...draft.tier_notes, [tier]: serializeTags(next) },
    });
  };

  useEffect(() => {
    const onDocClick = () => setOpenPop(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPop(null);
    };
    document.addEventListener("click", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!draft || !serverState) {
    return (
      <div className="empty">
        <div className="empty-title">Loading…</div>
      </div>
    );
  }

  const allAgents = serverState.agents ?? [];
  const installed = allAgents.filter((a) => a.installed);
  const missing = allAgents.filter((a) => !a.installed);
  const enabledCount = installed.filter((a) => a.enabled).length;

  const isInstalled = (name: string) =>
    allAgents.find((a) => a.name === name)?.installed ?? false;

  const updateRoute = (tier: string, idx: number, patch: Partial<RouteObj>) => {
    const list = [...draft.tiers[tier]];
    list[idx] = { ...list[idx], ...patch };
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const moveRoute = (tier: string, idx: number, dir: -1 | 1) => {
    const list = [...draft.tiers[tier]];
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const delRoute = (tier: string, idx: number) => {
    const list = [...draft.tiers[tier]];
    if (list.length <= 1) {
      onToast("Keep at least 1 route");
      return;
    }
    list.splice(idx, 1);
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const addRoute = (tier: string) => {
    const first = installed[0];
    const nextList = [
      ...draft.tiers[tier],
      { agent: first?.name || "codex", model: first?.models?.[0] || "", effort: "", options: "" },
    ];
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: nextList } });
    setQuery("");
    setCustomAgent(first?.name || "codex");
    setCustomModel(first?.models?.[0] || "");
    setOpenPop({ tier, idx: nextList.length - 1, flipUp: false });
    setTimeout(() => popSearchRef.current?.focus(), 0);
  };

  const addTier = () => {
    const n = window.prompt("New tier name (e.g. review):");
    if (!n?.trim()) return;
    const key = n.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!key || draft.tiers[key]) return;
    const first = installed[0];
    onDraftChange({
      ...draft,
      tiers: {
        ...draft.tiers,
        [key]: [{ agent: first?.name || "codex", model: first?.models?.[0] || "", effort: "", options: "" }],
      },
    });
  };

  const togglePopover = (tier: string, idx: number, r: RouteObj, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (openPop?.tier === tier && openPop.idx === idx) {
      setOpenPop(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const flipUp = window.innerHeight - rect.bottom < 300;
    setQuery("");
    setCustomAgent(r.agent);
    setCustomModel(r.model);
    setOpenPop({ tier, idx, flipUp });
    setTimeout(() => popSearchRef.current?.focus(), 0);
  };

  const saveCatalogPatch = async (patch: Partial<UiCatalog>) => {
    const cur = serverState.catalog ?? { enabledAgents: [], selectedModels: {}, customModels: {} };
    const next: UiCatalog = {
      enabledAgents: patch.enabledAgents ?? cur.enabledAgents,
      selectedModels: patch.selectedModels ?? cur.selectedModels,
      customModels: patch.customModels ?? cur.customModels,
    };
    try {
      const res = await apiSaveCatalog(next);
      onCatalogUpdated(res.catalog, res.agents);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Catalog error");
    }
  };

  const toggleAgentEnabled = (name: string) => {
    const cur = serverState.catalog?.enabledAgents ?? [];
    const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name];
    void saveCatalogPatch({ enabledAgents: next });
  };

  const toggleModelSelected = (agentName: string, modelId: string) => {
    const curMap = { ...(serverState.catalog?.selectedModels ?? {}) };
    const list = [...(curMap[agentName] ?? [])];
    const i = list.indexOf(modelId);
    if (i >= 0) list.splice(i, 1);
    else list.push(modelId);
    if (list.length > 0) curMap[agentName] = list;
    else delete curMap[agentName];
    void saveCatalogPatch({ selectedModels: curMap });
  };

  const clearModelSelection = (agentName: string) => {
    const curMap = { ...(serverState.catalog?.selectedModels ?? {}) };
    delete curMap[agentName];
    void saveCatalogPatch({ selectedModels: curMap });
  };

  const addCustomModelForAgent = (agentName: string) => {
    const val = (cliInputs[agentName] ?? "").trim();
    if (!val) return;
    const customMap = { ...(serverState.catalog?.customModels ?? {}) };
    const list = [...(customMap[agentName] ?? [])];
    if (!list.includes(val)) list.push(val);
    customMap[agentName] = list;
    const selMap = { ...(serverState.catalog?.selectedModels ?? {}) };
    if (selMap[agentName]?.length && !selMap[agentName].includes(val)) {
      selMap[agentName] = [...selMap[agentName], val];
    }
    setCliInputs((prev) => ({ ...prev, [agentName]: "" }));
    void saveCatalogPatch({ customModels: customMap, selectedModels: selMap });
    onToast(`Added ${val}`);
  };

  const syncAgent = async (agentName: string) => {
    if (probing[agentName]) return;
    setProbing((p) => ({ ...p, [agentName]: true }));
    try {
      const res = await apiProbeAgent(agentName);
      if (res.agents) onAgentsUpdated(res.agents);
      onToast(res.probe?.detail || `Synced ${agentName}`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setProbing((p) => {
        const next = { ...p };
        delete next[agentName];
        return next;
      });
    }
  };

  const subBar = (
    <div className="config-sub-bar">
      <SegmentedControl<"routing" | "clis">
        label="Config section"
        value={sub}
        onValueChange={(v) => {
          setSub(v);
          setOpenPop(null);
        }}
        options={[
          { value: "routing", label: t("routing") },
          { value: "clis", label: `${t("clis")} (${enabledCount})` },
        ]}
      />
      {sub === "routing" && (
        <button
          type="button"
          className="btn ghost"
          style={{ height: 24, fontSize: 11 }}
          onClick={() => setSub("clis")}
        >
          {t("manageClis")}
        </button>
      )}
    </div>
  );

  if (sub === "clis") {
    return (
      <div className="config-wrap">
        <div className="config-inner">
          {subBar}
          <div className="cli-list">
            {installed.map((a) => {
              const selCount = (a.selectedModels ?? []).length;
              const totalCount = (a.models ?? []).length;
              const countText =
                selCount > 0 ? `${selCount} / ${totalCount}` : `${totalCount}`;
              const selSet = new Set(a.selectedModels ?? []);
              const selectedList = (a.selectedModels ?? []).filter((m) => a.models.includes(m));
              const unselectedList = a.models.filter((m) => !selSet.has(m));
              const renderChip = (m: string, isOn: boolean) => {
                const eff = a.effortsByModel?.[m];
                return (
                  <button
                    key={m}
                    type="button"
                    className={`m-chip ${isOn ? "on" : ""}`}
                    title={eff?.length ? `efforts: ${eff.join(", ")}` : undefined}
                    onClick={() => toggleModelSelected(a.name, m)}
                  >
                    {m}
                  </button>
                );
              };

              return (
                <div key={a.name} className="cli-card">
                  <div className="cli-head">
                    <div className="cli-head-left">
                      <button
                        type="button"
                        className={`sw ${a.enabled ? "on" : ""}`}
                        role="switch"
                        aria-checked={a.enabled}
                        aria-label={`Toggle ${a.name}`}
                        onClick={() => toggleAgentEnabled(a.name)}
                      />
                      <span className="cli-name">{a.name}</span>
                      <span className="cli-kind">{a.kind}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="cli-meta">{countText}</span>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 24, fontSize: 11, padding: "0 9px" }}
                        onClick={() => void syncAgent(a.name)}
                      >
                        {probing[a.name] ? t("syncing") : t("sync")}
                      </button>
                    </div>
                  </div>
                  {a.enabled && (
                    <div className="cli-body">
                      {totalCount > 0 ? (
                        selCount > 0 ? (
                          <>
                            <div className="cli-group-lbl">
                              <span>
                                {t("selected")} ({selectedList.length})
                              </span>
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ height: 20, fontSize: 11, padding: "0 4px" }}
                                onClick={() => clearModelSelection(a.name)}
                              >
                                {t("clear")}
                              </button>
                            </div>
                            <div className="cli-chips">{selectedList.map((m) => renderChip(m, true))}</div>
                            {unselectedList.length > 0 && (
                              <div className="cli-group-sep">
                                <div className="cli-group-lbl">
                                  <span>
                                    {t("available")} ({unselectedList.length})
                                  </span>
                                </div>
                                <div className="cli-chips">
                                  {unselectedList.map((m) => renderChip(m, false))}
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="cli-group-lbl">
                              <span>{t("allShown")}</span>
                            </div>
                            <div className="cli-chips">{a.models.map((m) => renderChip(m, false))}</div>
                          </>
                        )
                      ) : (
                        <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                          {t("noCached")}
                        </div>
                      )}
                      <div className="cli-add-row">
                        <input
                          className="inp"
                          style={{ height: 26, fontSize: 11.5 }}
                          placeholder={t("addCustomModel")}
                          value={cliInputs[a.name] ?? ""}
                          onChange={(e) =>
                            setCliInputs((prev) => ({ ...prev, [a.name]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") addCustomModelForAgent(a.name);
                          }}
                        />
                        <button
                          type="button"
                          className="btn"
                          style={{ height: 26, fontSize: 11.5 }}
                          onClick={() => addCustomModelForAgent(a.name)}
                        >
                          {t("add")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {missing.length > 0 && (
              <details style={{ marginTop: 4, padding: "0 4px" }}>
                <summary className="mono" style={{ fontSize: 11, color: "var(--muted)", cursor: "pointer" }}>
                  {t("uninstalled")} ({missing.length})
                </summary>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 8 }}>
                  {missing.map((a) => (
                    <span key={a.name} className="cli-kind">
                      {a.name}
                    </span>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>
      </div>
    );
  }

  const pickerAgents = allAgents.filter((a) => a.enabled || showAllAgents);
  const q = query.trim().toLowerCase();
  const pickerItems: Array<{ agent: string; model: string; installed: boolean }> = [];
  for (const a of pickerAgents) {
    const list = a.pickerModels?.length ? a.pickerModels : a.models;
    for (const m of list) {
      if (!q || `${a.name}/${m}`.toLowerCase().includes(q)) {
        pickerItems.push({ agent: a.name, model: m, installed: a.installed });
      }
    }
    if (!q || `${a.name}/default`.toLowerCase().includes(q)) {
      pickerItems.push({ agent: a.name, model: "", installed: a.installed });
    }
  }

  return (
    <div className="config-wrap">
      <div className="config-inner">
        {subBar}
        <div className="config-sheet">
          {Object.entries(draft.tiers).map(([tier, routes]) => (
            <div key={tier} className="tier-sec">
              <div className="tier-bar">
                <div className="tier-bar-left">
                  <span className="tier-name">{tier}</span>
                  <div className="tier-tags">
                    {parseTags(draft.tier_notes[tier]).map((tag) => (
                      <span key={tag} className="tier-tag">
                        <span>{tag}</span>
                        <button
                          type="button"
                          className="tier-tag-x"
                          aria-label={`Remove ${tag}`}
                          onClick={() => removeTag(tier, tag)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    {addingTagTier === tier ? (
                      <input
                        ref={tagInputRef}
                        className="tier-tag-input"
                        value={tagInput}
                        placeholder={t("tagPlaceholder")}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (/[、,，]/.test(v)) {
                            commitTag(tier, v, true);
                          } else {
                            setTagInput(v);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitTag(tier, tagInput, true);
                          } else if (e.key === "Escape") {
                            setTagInput("");
                            setAddingTagTier(null);
                          } else if (e.key === "Backspace" && !tagInput) {
                            const list = parseTags(draft.tier_notes[tier]);
                            if (list.length > 0) removeTag(tier, list[list.length - 1]);
                          }
                        }}
                        onBlur={() => commitTag(tier, tagInput, false)}
                      />
                    ) : (
                      <button
                        type="button"
                        className="tier-tag-add"
                        onClick={() => openTagInput(tier)}
                      >
                        <Plus size={10} />
                        <span>{t("addTag")}</span>
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn ghost icon"
                  style={{ height: 22, width: 22 }}
                  onClick={() => addRoute(tier)}
                  aria-label="Add route"
                >
                  <Plus size={12} />
                </button>
              </div>

              {routes.map((r, i) => {
                const open = openPop?.tier === tier && openPop.idx === i;
                const isAgy = r.agent === "antigravity" || r.agent === "agy";
                const isOrch = /orchestrator/i.test(r.model || "");
                const effortLabel = r.effort
                  ? r.effort
                  : isAgy && !isOrch
                    ? t("mediumDefault")
                    : "+effort";
                return (
                  <div key={`${tier}-${i}`} className="route-row">
                    <div className="route-left">
                      <span className="idx">{i + 1}</span>
                      <button
                        type="button"
                        className="pill"
                        onClick={(e) => togglePopover(tier, i, r, e)}
                      >
                        <i className={`dot ${isInstalled(r.agent) ? "" : "missing"}`} />
                        <span>{r.agent}</span>
                        <span style={{ opacity: 0.35 }}>/</span>
                        <span className="mono" style={{ fontSize: 11.5 }}>
                          {r.model || "default"}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`pill chip ${r.effort ? "on" : ""}`}
                        onClick={() => {
                          const nextIdx = (EFFORTS.indexOf(r.effort) + 1) % EFFORTS.length;
                          updateRoute(tier, i, { effort: EFFORTS[nextIdx] });
                        }}
                      >
                        {effortLabel}
                      </button>
                      <button
                        type="button"
                        className={`pill chip ${r.options ? "on" : ""}`}
                        onClick={() =>
                          updateRoute(tier, i, { options: r.options ? "" : "fast=true" })
                        }
                      >
                        {r.options ? `?${r.options}` : "+fast"}
                      </button>
                    </div>
                    <div className="row-acts">
                      <button
                        type="button"
                        className="ic"
                        aria-label="Move up"
                        onClick={() => moveRoute(tier, i, -1)}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        className="ic"
                        aria-label="Move down"
                        onClick={() => moveRoute(tier, i, 1)}
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        className="ic del"
                        aria-label="Remove route"
                        onClick={() => delRoute(tier, i)}
                      >
                        <X size={12} />
                      </button>
                    </div>

                    {open && (
                      <div
                        className={`pop ${openPop.flipUp ? "flip-up" : ""}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          ref={popSearchRef}
                          className="inp"
                          placeholder={t("searchPlaceholder")}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        <div className="pop-list">
                          {pickerItems.length === 0 ? (
                            <div className="mono" style={{ fontSize: 11, color: "var(--muted)", padding: 8 }}>
                              {t("noMatch")}
                            </div>
                          ) : (
                            pickerItems.map((it) => {
                              const on = it.agent === r.agent && it.model === r.model;
                              return (
                                <button
                                  key={`${it.agent}:${it.model}`}
                                  type="button"
                                  className={`pop-item ${on ? "on" : ""}`}
                                  onClick={() => {
                                    updateRoute(tier, i, { agent: it.agent, model: it.model });
                                    setOpenPop(null);
                                  }}
                                >
                                  <i className={`dot ${it.installed ? "" : "missing"}`} />
                                  <span>
                                    {it.agent} / {it.model || "default"}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ height: 22, fontSize: 11, padding: "0 4px" }}
                            onClick={() => setShowAllAgents((v) => !v)}
                          >
                            {showAllAgents ? t("enabledOnly") : t("showAll")}
                          </button>
                        </div>
                        <div className="pop-custom">
                          <input
                            className="inp"
                            style={{ width: 96, height: 26, fontSize: 11.5 }}
                            value={customAgent}
                            onChange={(e) => setCustomAgent(e.target.value)}
                            placeholder="agent"
                          />
                          <input
                            className="inp"
                            style={{ flex: 1, height: 26, fontSize: 11.5 }}
                            value={customModel}
                            onChange={(e) => setCustomModel(e.target.value)}
                            placeholder="model"
                          />
                          <button
                            type="button"
                            className="btn primary"
                            style={{ height: 26, fontSize: 11.5 }}
                            onClick={() => {
                              if (!customAgent.trim()) return;
                              updateRoute(tier, i, {
                                agent: customAgent.trim(),
                                model: customModel.trim(),
                              });
                              setOpenPop(null);
                            }}
                          >
                            Set
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}

          <div className="foot">
            <div className="foot-left">
              <span className="step">
                <span style={{ color: "var(--muted)" }}>{t("parallel")}</span>
                <button
                  type="button"
                  aria-label="Decrease parallel"
                  onClick={() =>
                    onDraftChange({ ...draft, parallel: Math.max(1, draft.parallel - 1) })
                  }
                >
                  −
                </button>
                <span className="mono" style={{ minWidth: 16, textAlign: "center" }}>
                  {draft.parallel}
                </span>
                <button
                  type="button"
                  aria-label="Increase parallel"
                  onClick={() =>
                    onDraftChange({ ...draft, parallel: Math.min(16, draft.parallel + 1) })
                  }
                >
                  +
                </button>
              </span>
              <button
                type="button"
                className="btn ghost mono"
                style={{ height: 22, padding: "0 6px", fontSize: 11.5 }}
                onClick={() => {
                  const next = TIMEOUTS[(TIMEOUTS.indexOf(draft.default_timeout) + 1) % TIMEOUTS.length];
                  onDraftChange({ ...draft, default_timeout: next });
                }}
              >
                {draft.default_timeout}s
              </button>
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className="btn ghost"
                style={{ height: 22, padding: "0 6px", fontSize: 11.5 }}
                onClick={addTier}
              >
                {t("addTier")}
              </button>
              <button
                type="button"
                className="btn ghost mono"
                style={{ height: 22, padding: "0 6px", fontSize: 11.5 }}
                onClick={() => setShowYaml((v) => !v)}
              >
                YAML
              </button>
            </div>
          </div>
        </div>

        {showYaml && <pre className="yaml-box">{draftToYaml(draft)}</pre>}
      </div>
    </div>
  );
}
