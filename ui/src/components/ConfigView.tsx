import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "kubai-icons-react/line";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  apiProbeAgent,
  apiSaveCatalog,
  apiUpgradeAcpx,
  draftToYaml,
  inferVendor,
  type AcpxUpdateStatus,
  type AgentInfo,
  type DraftConfig,
  type RouteObj,
  type ServerState,
  type UiCatalog,
} from "@/lib/api";
import { dodgeOffset, indexFromDelta, moveItem } from "@/lib/reorder";
import type { Translator } from "@/lib/i18n";
import { MulticaView } from "@/components/MulticaView";
import { SopView } from "@/components/SopView";

interface ConfigViewProps {
  serverState: ServerState | null;
  draft: DraftConfig | null;
  onDraftChange: (next: DraftConfig) => void;
  onCatalogUpdated: (catalog: UiCatalog, agents: AgentInfo[]) => void;
  onAgentsUpdated: (agents: AgentInfo[]) => void;
  onToast: (msg: string) => void;
  t: Translator;
  demo?: boolean;
}

const TIER_KEYS = ["low", "med", "hard"] as const;
const EFFORTS = ["", "low", "medium", "high", "xhigh"];
const TIMEOUTS = [180, 300, 600, 900, 1200, 1800];

function parseTags(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[、,，]+/)) {
    const tag = part.trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

function serializeTags(tags: string[]): string {
  return tags.join("、");
}

function ConfigFrame({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    <div className="config-layout">
      <div className="config-toolbar">
        <div className="config-inner">{bar}</div>
      </div>
      <div className="config-wrap">
        <div className="config-inner">{children}</div>
      </div>
    </div>
  );
}

function RouteList({
  tier,
  routes,
  onMove,
  onDelete,
  t,
  children,
}: {
  tier: string;
  routes: RouteObj[];
  onMove: (from: number, to: number) => void;
  onDelete: (idx: number) => void;
  t: Translator;
  children: (r: RouteObj, i: number) => ReactNode;
}) {
  const startY = useRef(0);
  const [drag, setDrag] = useState<{ from: number; dy: number; height: number } | null>(null);
  const reduce =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const over = drag ? indexFromDelta(drag.from, drag.dy, drag.height, routes.length) : -1;

  const onPointerDown = (i: number, e: PointerEvent<HTMLButtonElement>) => {
    const row = e.currentTarget.closest(".route-row") as HTMLElement | null;
    if (!row) return;
    startY.current = e.clientY;
    row.setPointerCapture(e.pointerId);
    setDrag({ from: i, dy: 0, height: row.offsetHeight });
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setDrag({ ...drag, dy: e.clientY - startY.current });
  };

  const endDrag = () => {
    if (!drag) return;
    const to = indexFromDelta(drag.from, drag.dy, drag.height, routes.length);
    if (to !== drag.from) onMove(drag.from, to);
    setDrag(null);
  };

  return (
    <div className="route-list" onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
      {routes.map((r, i) => {
        const isDrag = drag?.from === i;
        const dodge = drag && !isDrag ? dodgeOffset(i, drag.from, over, drag.height) : 0;
        const y = isDrag ? drag.dy : dodge;
        return (
          <div
            key={`${tier}-${i}-${r.agent}-${r.model}`}
            className={`route-row${isDrag ? " is-dragging" : ""}${dodge ? " is-dodging" : ""}`}
            style={{
              transform: y ? `translateY(${y}px)` : undefined,
              transition: reduce || isDrag ? "none" : undefined,
            }}
          >
            <div className="route-left">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="drag-handle"
                      aria-label={t("dragHandle")}
                      onPointerDown={(e) => onPointerDown(i, e)}
                    />
                  }
                >
                  <GripVertical size={13} trigger="none" />
                </TooltipTrigger>
                <TooltipContent>{t("dragHandle")}</TooltipContent>
              </Tooltip>
              <span className="idx">{i + 1}</span>
              {children(r, i)}
            </div>
            <div className="row-acts">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="ic"
                      aria-label={t("moveUp")}
                      disabled={i === 0}
                      onClick={() => onMove(i, i - 1)}
                    />
                  }
                >
                  <ArrowUp size={11} trigger="parent" />
                </TooltipTrigger>
                <TooltipContent>{t("moveUp")}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="ic"
                      aria-label={t("moveDown")}
                      disabled={i === routes.length - 1}
                      onClick={() => onMove(i, i + 1)}
                    />
                  }
                >
                  <ArrowDown size={11} trigger="parent" />
                </TooltipTrigger>
                <TooltipContent>{t("moveDown")}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="ic del"
                      aria-label={t("removeRoute")}
                      disabled={routes.length <= 1}
                      onClick={() => onDelete(i)}
                    />
                  }
                >
                  <X size={12} trigger="parent" />
                </TooltipTrigger>
                <TooltipContent>{t("removeRoute")}</TooltipContent>
              </Tooltip>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ConfigView({
  serverState,
  draft,
  onDraftChange,
  onCatalogUpdated,
  onAgentsUpdated,
  onToast,
  t,
  demo = false,
}: ConfigViewProps) {
  const [sub, setSub] = useState<"routing" | "clis" | "sop" | "multica">("routing");
  const [showYaml, setShowYaml] = useState(false);
  const [openPop, setOpenPop] = useState<{ kind: "tier" | "group"; key: string; idx: number } | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const newGroupRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [customAgent, setCustomAgent] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  const [upgradingAcpx, setUpgradingAcpx] = useState(false);
  const [acpxOverride, setAcpxOverride] = useState<AcpxUpdateStatus | null>(null);
  const [cliInputs, setCliInputs] = useState<Record<string, string>>({});
  const [addingTagTier, setAddingTagTier] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState("");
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPop(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!draft || !serverState) {
    return (
      <div className="empty">
        <div className="empty-title">{t("loading")}</div>
      </div>
    );
  }

  const allAgents = serverState.agents ?? [];
  const installed = allAgents.filter((a) => a.installed);
  const missing = allAgents.filter((a) => !a.installed);
  const enabledCount = installed.filter((a) => a.enabled).length;

  const isInstalled = (name: string) => allAgents.find((a) => a.name === name)?.installed ?? false;

  const updateRoute = (tier: string, idx: number, patch: Partial<RouteObj>) => {
    const list = [...(draft.tiers[tier] ?? [])];
    list[idx] = { ...list[idx], ...patch };
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const moveRoute = (tier: string, from: number, to: number) => {
    const list = moveItem(draft.tiers[tier] ?? [], from, to);
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const delRoute = (tier: string, idx: number) => {
    const list = [...(draft.tiers[tier] ?? [])];
    if (list.length <= 1) {
      onToast(t("keepOneRoute"));
      return;
    }
    list.splice(idx, 1);
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: list } });
  };

  const addRoute = (tier: string) => {
    const first = installed[0];
    const nextList = [
      ...(draft.tiers[tier] ?? []),
      { agent: first?.name || "codex", model: first?.models?.[0] || "", effort: "", options: "" },
    ];
    onDraftChange({ ...draft, tiers: { ...draft.tiers, [tier]: nextList } });
    setQuery("");
    setCustomAgent(first?.name || "codex");
    setCustomModel(first?.models?.[0] || "");
    setOpenPop({ kind: "tier", key: tier, idx: nextList.length - 1 });
  };

  const updateGroupRoute = (groupKey: string, idx: number, patch: Partial<RouteObj>) => {
    const list = [...(draft.groups[groupKey] ?? [])];
    list[idx] = { ...list[idx], ...patch };
    onDraftChange({ ...draft, groups: { ...draft.groups, [groupKey]: list } });
  };

  const moveGroupRoute = (groupKey: string, from: number, to: number) => {
    const list = moveItem(draft.groups[groupKey] ?? [], from, to);
    onDraftChange({ ...draft, groups: { ...draft.groups, [groupKey]: list } });
  };

  const delGroupRoute = (groupKey: string, idx: number) => {
    const list = [...(draft.groups[groupKey] ?? [])];
    if (list.length <= 1) {
      onToast(t("groupKeepOneRoute"));
      return;
    }
    list.splice(idx, 1);
    onDraftChange({ ...draft, groups: { ...draft.groups, [groupKey]: list } });
  };

  const addGroupRoute = (groupKey: string) => {
    const existingVendors = new Set((draft.groups[groupKey] ?? []).map(inferVendor));
    const pick =
      installed.find((a) => !existingVendors.has(inferVendor({ agent: a.name, model: a.models?.[0] || "" }))) ??
      installed[0];
    const nextList = [
      ...(draft.groups[groupKey] ?? []),
      { agent: pick?.name || "codex", model: pick?.models?.[0] || "", effort: "", options: "" },
    ];
    onDraftChange({ ...draft, groups: { ...draft.groups, [groupKey]: nextList } });
    setQuery("");
    setCustomAgent(pick?.name || "codex");
    setCustomModel(pick?.models?.[0] || "");
    setOpenPop({ kind: "group", key: groupKey, idx: nextList.length - 1 });
  };

  const deleteGroup = (groupKey: string) => {
    const nextGroups = { ...draft.groups };
    delete nextGroups[groupKey];
    if (openPop?.kind === "group" && openPop.key === groupKey) setOpenPop(null);
    onDraftChange({ ...draft, groups: nextGroups });
  };

  const commitNewGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      onToast(t("groupInvalidName"));
      return;
    }
    if (draft.groups[name]) {
      onToast(t("groupDuplicate"));
      return;
    }
    const first = installed[0];
    const initialRoute: RouteObj = {
      agent: first?.name || "codex",
      model: first?.models?.[0] || "",
      effort: "",
      options: "",
    };
    onDraftChange({
      ...draft,
      groups: { ...draft.groups, [name]: [initialRoute] },
    });
    setNewGroupName("");
    setCreatingGroup(false);
    setQuery("");
    setCustomAgent(initialRoute.agent);
    setCustomModel(initialRoute.model);
    setOpenPop({ kind: "group", key: name, idx: 0 });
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
      onToast(e instanceof Error ? e.message : t("catalogError"));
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
    onToast(t("addedModel", { name: val }));
  };

  const syncAgent = async (agentName: string) => {
    if (probing[agentName]) return;
    setProbing((p) => ({ ...p, [agentName]: true }));
    try {
      const res = await apiProbeAgent(agentName);
      if (res.agents) onAgentsUpdated(res.agents);
      onToast(res.probe?.detail || t("syncedAgent", { name: agentName }));
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("syncFailed"));
    } finally {
      setProbing((p) => {
        const next = { ...p };
        delete next[agentName];
        return next;
      });
    }
  };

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

  const acpxUpdate = acpxOverride ?? serverState.acpxUpdate ?? null;
  const acpxOutdated = Boolean(acpxUpdate?.outdated && acpxUpdate.installed && acpxUpdate.latest);

  const runUpgradeAcpx = async () => {
    if (upgradingAcpx) return;
    setUpgradingAcpx(true);
    try {
      const res = await apiUpgradeAcpx();
      if (res.acpxUpdate) setAcpxOverride(res.acpxUpdate);
      onToast(t("acpxUpgraded", { version: res.acpxUpdate?.installed || "latest" }));
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("acpxUpgradeFailed"));
    } finally {
      setUpgradingAcpx(false);
    }
  };

  const subBar = (
    <div className="config-sub-bar">
      <SegmentedControl<"routing" | "clis" | "sop" | "multica">
        label={t("configSection")}
        value={sub}
        onValueChange={(v) => {
          setSub(v);
          setOpenPop(null);
        }}
        options={[
          { value: "routing", label: t("routing") },
          { value: "clis", label: (
              <span className="seg-label-wrap">
                {t("clis")} ({enabledCount})
                {acpxOutdated && <i className="acpx-dot" />}
              </span>
            ) },
          { value: "sop", label: t("sop") },
          { value: "multica", label: t("multica") },
        ]}
      />
      {sub === "routing" && (
        <Button variant="ghost" size="sm" onClick={() => setSub("clis")}>
          {t("manageClis")}
        </Button>
      )}
    </div>
  );

  if (sub === "sop") {
    return (
      <ConfigFrame bar={subBar}>
        <SopView demo={demo} onToast={onToast} t={t} />
      </ConfigFrame>
    );
  }

  if (sub === "multica") {
    return (
      <ConfigFrame bar={subBar}>
        <MulticaView demo={demo} onToast={onToast} t={t} />
      </ConfigFrame>
    );
  }

  if (sub === "clis") {
    return (
      <ConfigFrame bar={subBar}>
          <div className="cli-list">
            {acpxOutdated && acpxUpdate && (
              <div className="acpx-update-bar">
                <div className="acpx-update-text">
                  <span className="acpx-update-title">
                    {t("acpxOutdatedTitle", {
                      installed: acpxUpdate.installed ?? "",
                      latest: acpxUpdate.latest ?? "",
                    })}
                  </span>
                  <span className="acpx-update-hint">{t("acpxOutdatedHint")}</span>
                </div>
                <div className="cluster">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      void navigator.clipboard?.writeText(acpxUpdate.upgrade_cmd);
                      onToast(t("copied"));
                    }}
                  >
                    {t("copy")}
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={upgradingAcpx}
                    onClick={() => void runUpgradeAcpx()}
                  >
                    {upgradingAcpx ? t("acpxUpgrading") : t("acpxUpgradeBtn")}
                  </Button>
                </div>
              </div>
            )}
            {installed.map((a) => {
              const selCount = (a.selectedModels ?? []).length;
              const totalCount = (a.models ?? []).length;
              const countText = selCount > 0 ? `${selCount} / ${totalCount}` : `${totalCount}`;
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
                      <Switch
                        checked={a.enabled}
                        onCheckedChange={() => toggleAgentEnabled(a.name)}
                        aria-label={t("toggleAgent", { name: a.name })}
                      />
                      <span className="cli-name">{a.name}</span>
                      <span className="cli-kind">{a.kind}</span>
                    </div>
                    <div className="cli-head-right">
                      <span className="cli-meta">{countText}</span>
                      <Button size="sm" onClick={() => void syncAgent(a.name)}>
                        {probing[a.name] ? t("syncing") : t("sync")}
                      </Button>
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
                              <Button variant="ghost" size="xs" onClick={() => clearModelSelection(a.name)}>
                                {t("clear")}
                              </Button>
                            </div>
                            <div className="cli-chips">{selectedList.map((m) => renderChip(m, true))}</div>
                            {unselectedList.length > 0 && (
                              <div className="cli-group-sep">
                                <div className="cli-group-lbl">
                                  <span>
                                    {t("available")} ({unselectedList.length})
                                  </span>
                                </div>
                                <div className="cli-chips">{unselectedList.map((m) => renderChip(m, false))}</div>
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
                        <div className="text-meta">{t("noCached")}</div>
                      )}
                      <div className="cli-add-row">
                        <Input
                          placeholder={t("addCustomModel")}
                          value={cliInputs[a.name] ?? ""}
                          onChange={(e) => setCliInputs((prev) => ({ ...prev, [a.name]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") addCustomModelForAgent(a.name);
                          }}
                        />
                        <Button size="sm" onClick={() => addCustomModelForAgent(a.name)}>
                          {t("add")}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {missing.length > 0 && (
              <details className="uninstalled">
                <summary>
                  {t("uninstalled")} ({missing.length})
                </summary>
                <div className="uninstalled-list">
                  {missing.map((a) => (
                    <span key={a.name} className="cli-kind">
                      {a.name}
                    </span>
                  ))}
                </div>
              </details>
            )}
          </div>
      </ConfigFrame>
    );
  }

  const renderRouteControls = (
    kind: "tier" | "group",
    key: string,
    r: RouteObj,
    i: number,
    showVendor: boolean,
  ) => {
    const effortLabel = r.effort || t("addEffort");
    const open = openPop?.kind === kind && openPop.key === key && openPop.idx === i;
    const applyPatch = (patch: Partial<RouteObj>) =>
      kind === "tier" ? updateRoute(key, i, patch) : updateGroupRoute(key, i, patch);

    return (
      <>
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (next) {
              setQuery("");
              setCustomAgent(r.agent);
              setCustomModel(r.model);
              setOpenPop({ kind, key, idx: i });
            } else if (open) {
              setOpenPop(null);
            }
          }}
        >
          <PopoverTrigger render={<button type="button" className="pill" />}>
            <i className={`dot ${isInstalled(r.agent) ? "" : "missing"}`} />
            <span>{r.agent}</span>
            <span className="slash">/</span>
            <span className="mono">{r.model || t("defaultModel")}</span>
          </PopoverTrigger>
          <PopoverContent className="w-[300px]" align="start">
            <Input
              placeholder={t("searchPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="pop-list" data-kubai-still="">
              {pickerItems.length === 0 ? (
                <div className="pop-empty">{t("noMatch")}</div>
              ) : (
                pickerItems.map((it) => {
                  const on = it.agent === r.agent && it.model === r.model;
                  return (
                    <button
                      key={`${it.agent}:${it.model}`}
                      type="button"
                      className={`pop-item ${on ? "on" : ""}`}
                      onClick={() => {
                        applyPatch({ agent: it.agent, model: it.model });
                        setOpenPop(null);
                      }}
                    >
                      <i className={`dot ${it.installed ? "" : "missing"}`} />
                      <span>
                        {it.agent} / {it.model || t("defaultModel")}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            <Button variant="ghost" size="xs" onClick={() => setShowAllAgents((v) => !v)}>
              {showAllAgents ? t("enabledOnly") : t("showAll")}
            </Button>
            <div className="pop-custom">
              <Input
                className="pop-agent"
                value={customAgent}
                onChange={(e) => setCustomAgent(e.target.value)}
                placeholder={t("agentPlaceholder")}
              />
              <Input
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder={t("modelPlaceholder")}
              />
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  if (!customAgent.trim()) return;
                  applyPatch({
                    agent: customAgent.trim(),
                    model: customModel.trim(),
                  });
                  setOpenPop(null);
                }}
              >
                {t("setRoute")}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        {showVendor && <span className="vendor-tag">{inferVendor(r)}</span>}
        <button
          type="button"
          className={`pill chip ${r.effort ? "on" : ""}`}
          onClick={() => {
            const nextIdx = (EFFORTS.indexOf(r.effort) + 1) % EFFORTS.length;
            applyPatch({ effort: EFFORTS[nextIdx] });
          }}
        >
          {effortLabel}
        </button>
        <button
          type="button"
          className={`pill chip ${r.options ? "on" : ""}`}
          onClick={() => applyPatch({ options: r.options ? "" : "fast=true" })}
        >
          {r.options ? `?${r.options}` : t("addFast")}
        </button>
      </>
    );
  };

  const groupEntries = Object.entries(draft.groups ?? {});

  return (
    <ConfigFrame bar={subBar}>
        <div className="config-sec-head">
          <div className="config-sec-title-wrap">
            <span className="config-sec-title">{t("tiersSectionTitle")}</span>
            <span className="config-sec-hint">{t("tiersSectionHint")}</span>
          </div>
        </div>
        <div className="config-sheet">
          {TIER_KEYS.map((tier) => {
            const routes = draft.tiers[tier] ?? [];
            return (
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
                            aria-label={t("removeTag", { tag })}
                            onClick={() => removeTag(tier, tag)}
                          >
                            <X size={10} trigger="parent" />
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
                            if (/[、,，]/.test(v)) commitTag(tier, v, true);
                            else setTagInput(v);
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
                        <button type="button" className="tier-tag-add" onClick={() => openTagInput(tier)}>
                          <Plus size={10} trigger="parent" />
                          <span>{t("addTag")}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button variant="ghost" size="icon-xs" onClick={() => addRoute(tier)} aria-label={t("addRoute")} />
                      }
                    >
                      <Plus size={12} trigger="parent" />
                    </TooltipTrigger>
                    <TooltipContent>{t("addRoute")}</TooltipContent>
                  </Tooltip>
                </div>

                <RouteList
                  tier={tier}
                  routes={routes}
                  onMove={(from, to) => moveRoute(tier, from, to)}
                  onDelete={(idx) => delRoute(tier, idx)}
                  t={t}
                >
                  {(r, i) => renderRouteControls("tier", tier, r, i, false)}
                </RouteList>
              </div>
            );
          })}

          <div className="foot">
            <div className="foot-left">
              <span className="step">
                <span className="step-lbl">{t("parallel")}</span>
                <button
                  type="button"
                  aria-label={t("decreaseParallel")}
                  onClick={() => onDraftChange({ ...draft, parallel: Math.max(1, draft.parallel - 1) })}
                >
                  −
                </button>
                <span className="mono step-val">{draft.parallel}</span>
                <button
                  type="button"
                  aria-label={t("increaseParallel")}
                  onClick={() => onDraftChange({ ...draft, parallel: Math.min(16, draft.parallel + 1) })}
                >
                  +
                </button>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const next = TIMEOUTS[(TIMEOUTS.indexOf(draft.default_timeout) + 1) % TIMEOUTS.length];
                  onDraftChange({ ...draft, default_timeout: next });
                }}
              >
                {draft.default_timeout}s
              </Button>
            </div>
            <div className="foot-right">
              <Button variant="ghost" size="sm" onClick={() => setShowYaml((v) => !v)}>
                {showYaml ? t("hideYaml") : t("yaml")}
              </Button>
            </div>
          </div>
        </div>

        <div className="config-sec-head config-sec-head-spaced">
          <div className="config-sec-title-wrap">
            <span className="config-sec-title">{t("groupsSectionTitle")}</span>
            <span className="config-sec-hint">{t("groupsSectionHint")}</span>
          </div>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setCreatingGroup(true);
              setNewGroupName("");
              setTimeout(() => newGroupRef.current?.focus(), 0);
            }}
          >
            <Plus size={11} trigger="parent" />
            <span>{t("newGroup")}</span>
          </Button>
        </div>
        <div className="config-sheet">
          {creatingGroup && (
            <div className="group-create-row">
              <Input
                ref={newGroupRef}
                value={newGroupName}
                placeholder={t("groupNamePlaceholder")}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitNewGroup();
                  } else if (e.key === "Escape") {
                    setCreatingGroup(false);
                    setNewGroupName("");
                  }
                }}
              />
              <Button variant="primary" size="sm" onClick={commitNewGroup}>
                {t("groupCreateBtn")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCreatingGroup(false);
                  setNewGroupName("");
                }}
              >
                {t("cancel")}
              </Button>
            </div>
          )}

          {groupEntries.length === 0 && !creatingGroup ? (
            <div className="group-empty">{t("groupEmpty")}</div>
          ) : (
            groupEntries.map(([gName, routes]) => {
              const vendors = Array.from(new Set(routes.map(inferVendor)));
              return (
                <div key={gName} className="tier-sec">
                  <div className="tier-bar">
                    <div className="tier-bar-left">
                      <span className="tier-name">{gName}</span>
                      <span className="group-meta-pill">
                        {vendors.join(" · ")}
                      </span>
                    </div>
                    <div className="cluster">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => addGroupRoute(gName)}
                              aria-label={t("addRoute")}
                            />
                          }
                        >
                          <Plus size={12} trigger="parent" />
                        </TooltipTrigger>
                        <TooltipContent>{t("addRoute")}</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => deleteGroup(gName)}
                              aria-label={t("groupDelete")}
                            />
                          }
                        >
                          <X size={12} trigger="parent" />
                        </TooltipTrigger>
                        <TooltipContent>{t("groupDelete")}</TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                  <RouteList
                    tier={`group:${gName}`}
                    routes={routes}
                    onMove={(from, to) => moveGroupRoute(gName, from, to)}
                    onDelete={(idx) => delGroupRoute(gName, idx)}
                    t={t}
                  >
                    {(r, i) => renderRouteControls("group", gName, r, i, true)}
                  </RouteList>
                </div>
              );
            })
          )}
        </div>

        {showYaml && <pre className="yaml-box">{draftToYaml(draft)}</pre>}
    </ConfigFrame>
  );
}
