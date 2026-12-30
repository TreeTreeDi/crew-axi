import { useCallback, useEffect, useRef, useState } from "react";
import { Header, type AppTab, type StatsRange } from "./components/Header";
import { InboxView } from "./components/InboxView";
import { JobsView } from "./components/JobsView";
import { AutomationsView } from "./components/AutomationsView";
import { StatsView } from "./components/StatsView";
import { ConfigView } from "./components/ConfigView";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  IS_NATIVE,
  UI_MODE,
  apiAckAutomation,
  apiCancelJob,
  apiCreateAutomation,
  apiFetchAutomations,
  apiFetchInbox,
  apiFetchJobLog,
  apiFetchJobs,
  apiFetchState,
  apiFetchStats,
  apiRunAutomation,
  apiInboxAccept,
  apiInboxDefer,
  apiInboxRevise,
  apiRestartDev,
  apiSaveConfig,
  apiToggleAutomation,
  hydrateDraft,
  postNative,
  type AgentInfo,
  type AutomationsPayload,
  type CreateAutomationInput,
  type DraftConfig,
  type InboxPayload,
  type JobLogPayload,
  type JobsPayload,
  type ServerState,
  type StatsPayload,
  type UiCatalog,
} from "./lib/api";
import {
  FIXTURE_DRAFT,
  FIXTURE_INBOX,
  FIXTURE_JOBS,
  FIXTURE_LOGS,
  FIXTURE_STATE,
  FIXTURE_STATS,
} from "./lib/fixtures";
import { inboxHash, parseInboxLocation } from "./lib/inbox-route";
import { createT, getSavedLang, persistLang, type Lang } from "./lib/i18n";
import {
  applyStoredTheme,
  applyTheme,
  persistTheme,
  readQueryOverrides,
  type ThemeMode,
} from "./lib/theme";

function initialRoute(): { tab: AppTab; jobId: string | null } {
  const overrides = readQueryOverrides();
  const parsed = parseInboxLocation(location.hash, location.search);
  if (parsed.inbox || overrides.tab === "inbox") {
    return { tab: "inbox", jobId: parsed.jobId ?? overrides.job ?? null };
  }
  return { tab: overrides.tab ?? "jobs", jobId: parsed.jobId ?? overrides.job ?? null };
}

export function App() {
  const overrides = readQueryOverrides();
  const demo = overrides.demo;
  const boot = initialRoute();

  const [lang, setLang] = useState<Lang>(overrides.lang ?? getSavedLang);
  const [tab, setTab] = useState<AppTab>(boot.tab);
  const [themeMode, setThemeMode] = useState<ThemeMode>(overrides.theme ?? applyStoredTheme);
  const [muted, setMuted] = useState(false);

  const [daemonState, setDaemonState] = useState<"running" | "unreachable">(
    demo ? FIXTURE_JOBS.daemonState : "running",
  );
  const [counts, setCounts] = useState<JobsPayload["counts"]>(
    demo ? FIXTURE_JOBS.counts : { running: 0, queued: 0, done: 0, failed: 0, killed: 0 },
  );
  const [jobs, setJobs] = useState<JobsPayload["jobs"]>(demo ? FIXTURE_JOBS.jobs : []);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(demo ? "c-41" : null);
  const [jobLog, setJobLog] = useState<JobLogPayload | null>(demo ? FIXTURE_LOGS["c-41"] : null);
  const [loadingLog, setLoadingLog] = useState(false);
  const [inbox, setInbox] = useState<InboxPayload | null>(demo ? FIXTURE_INBOX : null);
  const [inboxJobId, setInboxJobId] = useState<string | null>(
    boot.jobId ?? (demo ? FIXTURE_INBOX.items[0]?.job_id ?? null : null),
  );
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [inboxBusy, setInboxBusy] = useState(false);

  const [statsRange, setStatsRange] = useState<StatsRange>("all");
  const [statsData, setStatsData] = useState<StatsPayload | null>(demo ? FIXTURE_STATS : null);
  const [automationsData, setAutomationsData] = useState<AutomationsPayload | null>(null);

  const [serverState, setServerState] = useState<ServerState | null>(demo ? FIXTURE_STATE : null);
  const [draft, setDraft] = useState<DraftConfig | null>(demo ? FIXTURE_DRAFT : null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [toastMsg, setToastMsg] = useState("");
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const selRef = useRef<string | null>(null);
  selRef.current = selectedJobId;

  const t = createT(lang);

  useEffect(() => {
    applyTheme(themeMode);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (themeMode === "auto") applyTheme("auto");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeMode]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastVisible(true);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastVisible(false), 2200);
  }, []);

  const loadLog = useCallback(
    async (id: string, showSpinner = false) => {
      if (demo) {
        setJobLog(FIXTURE_LOGS[id] ?? { ...FIXTURE_LOGS["c-41"], id, output: "", trace: undefined });
        return;
      }
      if (showSpinner) setLoadingLog(true);
      try {
        const data = await apiFetchJobLog(id);
        if (selRef.current === id) setJobLog(data);
      } catch {
        // ignore transient errors
      } finally {
        if (showSpinner) setLoadingLog(false);
      }
    },
    [demo],
  );

  const applyInbox = useCallback((data: InboxPayload, preferId?: string | null) => {
    setInbox(data);
    setInboxJobId((prev) => {
      const want = preferId ?? prev;
      if (want && data.items.some((item) => item.job_id === want)) return want;
      return data.items[0]?.job_id ?? null;
    });
  }, []);

  const loadInbox = useCallback(
    async (showSpinner = false) => {
      if (demo) return;
      if (showSpinner) setLoadingInbox(true);
      try {
        const data = await apiFetchInbox();
        applyInbox(data);
      } catch {
        // ignore transient poll errors
      } finally {
        if (showSpinner) setLoadingInbox(false);
      }
    },
    [applyInbox, demo],
  );

  const loadJobs = useCallback(
    async (refreshLog = false) => {
      if (demo) return;
      try {
        const data = await apiFetchJobs();
        setDaemonState(data.daemonState);
        setCounts(data.counts);
        setJobs(data.jobs);
        const curId = selRef.current;
        if (UI_MODE === "window" && !curId && data.jobs.length > 0) {
          setSelectedJobId(data.jobs[0].id);
          await loadLog(data.jobs[0].id, false);
        } else if (curId && !data.jobs.some((j) => j.id === curId)) {
          setSelectedJobId(null);
          setJobLog(null);
        } else if (refreshLog && curId) {
          await loadLog(curId, false);
        }
      } catch {
        // ignore transient poll errors
      }
    },
    [loadLog, demo],
  );

  const loadConfig = useCallback(async () => {
    if (demo) return;
    try {
      const data = await apiFetchState();
      setServerState(data);
      setDraft(hydrateDraft(data));
      setDirty(false);
    } catch {
      // ignore
    }
  }, [demo]);

  const loadStats = useCallback(
    async (range: StatsRange) => {
      if (demo) {
        setStatsData(FIXTURE_STATS);
        return;
      }
      try {
        const data = await apiFetchStats(range);
        setStatsData(data);
      } catch {
        // ignore
      }
    },
    [demo],
  );

  const loadAutomations = useCallback(async () => {
    if (demo) return;
    try {
      const data = await apiFetchAutomations();
      setAutomationsData(data);
    } catch {
      // ignore transient errors
    }
  }, [demo]);

  useEffect(() => {
    document.body.className = `mode-${UI_MODE}`;
    void Promise.all([loadConfig(), loadJobs(false), loadInbox(true), loadAutomations()]);
  }, [loadConfig, loadJobs, loadInbox, loadAutomations]);

  useEffect(() => {
    const onHash = () => {
      const parsed = parseInboxLocation(location.hash, location.search);
      if (parsed.inbox) {
        setTab("inbox");
        if (parsed.jobId) setInboxJobId(parsed.jobId);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (tab !== "inbox") return;
    const next = inboxHash(inboxJobId ?? undefined);
    if (location.hash !== next) {
      history.replaceState(null, "", `${location.pathname}${location.search}${next}`);
    }
  }, [tab, inboxJobId]);

  useEffect(() => {
    if (tab !== "jobs" || demo) return;
    const hasActive = counts.running > 0 || counts.queued > 0;
    const interval = hasActive ? 2000 : 6000;
    const id = window.setInterval(() => {
      void loadJobs(hasActive);
    }, interval);
    return () => window.clearInterval(id);
  }, [tab, counts.running, counts.queued, loadJobs, demo]);

  useEffect(() => {
    if (demo) return;
    const interval = tab === "inbox" ? 4000 : 8000;
    const id = window.setInterval(() => {
      void loadInbox(false);
    }, interval);
    return () => window.clearInterval(id);
  }, [tab, loadInbox, demo]);

  useEffect(() => {
    if (tab !== "automations" || demo) return;
    const id = window.setInterval(() => {
      void loadAutomations();
    }, 5000);
    return () => window.clearInterval(id);
  }, [tab, loadAutomations, demo]);

  const handleTabChange = (next: AppTab) => {
    setTab(next);
    if (next === "stats") void loadStats(statsRange);
    if (next === "jobs") void loadJobs(true);
    if (next === "automations") void loadAutomations();
    if (next === "inbox") void loadInbox(true);
    if (next !== "inbox" && location.hash.startsWith("#inbox")) {
      history.replaceState(null, "", `${location.pathname}${location.search}`);
    }
  };

  const handleCreateAutomation = async (input: CreateAutomationInput) => {
    try {
      await apiCreateAutomation(input);
      await loadAutomations();
      showToast(t("autoCreated", { name: input.name }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Create failed");
      throw e;
    }
  };

  const handleRunAutomation = async (name: string) => {
    try {
      await apiRunAutomation(name);
      await Promise.all([loadAutomations(), loadJobs(false)]);
      showToast(t("autoTriggered", { name }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Run failed");
    }
  };

  const handleToggleAutomation = async (name: string) => {
    try {
      const res = await apiToggleAutomation(name);
      await loadAutomations();
      showToast(res.item.enabled ? t("autoResumed", { name }) : t("autoPaused", { name }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Toggle failed");
    }
  };

  const handleAckAutomation = async (name: string) => {
    try {
      await apiAckAutomation(name);
      await loadAutomations();
      showToast(t("autoAcked"));
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Ack failed");
    }
  };

  const handleOpenJobFromAutomation = (jobId: string) => {
    setTab("jobs");
    setSelectedJobId(jobId);
    setJobLog(null);
    void loadJobs(false);
    void loadLog(jobId, true);
  };

  const handleRefresh = () => {
    if (tab === "inbox") void loadInbox(true);
    else void loadJobs(true);
  };

  const runInboxAction = async (
    label: string,
    action: () => Promise<InboxPayload>,
  ) => {
    setInboxBusy(true);
    try {
      const data = await action();
      applyInbox(data, null);
      showToast(label);
    } catch (e) {
      showToast(e instanceof Error ? e.message : t("inboxActionFailed"));
    } finally {
      setInboxBusy(false);
    }
  };

  const handleInboxAccept = async (id: string) => {
    if (demo) {
      const nextItems = (inbox?.items ?? []).filter((item) => item.job_id !== id);
      applyInbox({ items: nextItems, count: nextItems.length }, null);
      showToast(t("inboxAccepted", { id }));
      return;
    }
    await runInboxAction(t("inboxAccepted", { id }), () => apiInboxAccept(id));
  };

  const handleInboxRevise = async (id: string, feedback: string) => {
    if (demo) {
      const nextItems = (inbox?.items ?? []).filter((item) => item.job_id !== id);
      applyInbox({ items: nextItems, count: nextItems.length }, null);
      showToast(t("inboxRevised", { id }));
      return;
    }
    await runInboxAction(t("inboxRevised", { id }), () => apiInboxRevise(id, feedback));
  };

  const handleInboxDefer = async (id: string) => {
    if (demo) {
      const now = new Date().toISOString();
      const current = inbox?.items ?? [];
      const moved = current.find((item) => item.job_id === id);
      if (!moved) return;
      const rest = current.filter((item) => item.job_id !== id);
      const nextItems = [...rest, { ...moved, deferred_at: now }];
      applyInbox({ items: nextItems, count: nextItems.length }, null);
      showToast(t("inboxDeferred", { id }));
      return;
    }
    await runInboxAction(t("inboxDeferred", { id }), () => apiInboxDefer(id));
  };

  const handleInboxRestart = async (id: string) => {
    if (demo) {
      const current = inbox?.items ?? [];
      const nextItems = current.map((item) =>
        item.job_id === id ? { ...item, dev_alive: true, dev_status: "ready" as const } : item,
      );
      applyInbox({ items: nextItems, count: nextItems.length }, inboxJobId);
      showToast(t("inboxRestarted", { id }));
      return;
    }
    setInboxBusy(true);
    try {
      const data = await apiRestartDev(id);
      if (data.inbox) applyInbox(data.inbox, inboxJobId);
      showToast(t("inboxRestarted", { id }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : t("inboxActionFailed"));
    } finally {
      setInboxBusy(false);
    }
  };

  const handleStatsRangeChange = (r: StatsRange) => {
    setStatsRange(r);
    void loadStats(r);
  };

  const handleSelectJob = (id: string) => {
    if (UI_MODE === "popover" && selectedJobId === id) {
      setSelectedJobId(null);
      setJobLog(null);
      return;
    }
    setSelectedJobId(id);
    setJobLog(null);
    void loadLog(id, true);
  };

  const handleCancelJob = async (id: string) => {
    if (demo) {
      setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: "killed" as const } : j)));
      setCounts((c) => ({ ...c, running: Math.max(0, c.running - 1), killed: c.killed + 1 }));
      showToast(t("cancelled", { id }));
      return;
    }
    try {
      const res = await apiCancelJob(id);
      if (res.jobs) {
        setDaemonState(res.jobs.daemonState);
        setCounts(res.jobs.counts);
        setJobs(res.jobs.jobs);
      }
      if (selRef.current === id) await loadLog(id, false);
      showToast(t("cancelled", { id }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : t("cancelFailed"));
    }
  };

  const handleCopy = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(
      () => showToast(label),
      () => showToast(t("copyFailed")),
    );
  };

  const handleSave = useCallback(async () => {
    if (!draft || saving) return;
    if (demo) {
      setDirty(false);
      showToast(t("saved"));
      return;
    }
    setSaving(true);
    try {
      const res = await apiSaveConfig(draft);
      setServerState(res.state);
      setDraft(hydrateDraft(res.state));
      setDirty(false);
      showToast(
        t("saved") + (res.pueueSynced ? " · pueue" : "") + (res.skillSynced ? " · skill" : ""),
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }, [draft, saving, showToast, t, demo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && tab === "config") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, handleSave]);

  const toggleLang = () => {
    const next: Lang = lang === "zh" ? "en" : "zh";
    setLang(next);
    persistLang(next);
  };

  const handleThemeMode = (mode: ThemeMode) => {
    setThemeMode(mode);
    persistTheme(mode);
    applyTheme(mode);
  };

  const handleCatalogUpdated = (catalog: UiCatalog, agents: AgentInfo[]) => {
    setServerState((prev) => (prev ? { ...prev, catalog, agents } : prev));
  };

  const handleAgentsUpdated = (agents: AgentInfo[]) => {
    setServerState((prev) => (prev ? { ...prev, agents } : prev));
  };

  return (
    <TooltipProvider>
      <div className="shell">
        <Header
          tab={tab}
          onTabChange={handleTabChange}
          runningCount={counts.running}
          attentionCount={automationsData?.attentionCount ?? 0}
          inboxCount={inbox?.count ?? 0}
          statsRange={statsRange}
          onStatsRangeChange={handleStatsRangeChange}
          dirty={dirty}
          saving={saving}
          onSave={() => void handleSave()}
          onRefreshJobs={handleRefresh}
          lang={lang}
          onToggleLang={toggleLang}
          themeMode={themeMode}
          onThemeMode={handleThemeMode}
          t={t}
        />

        {tab === "inbox" && (
          <InboxView
            inbox={inbox}
            currentJobId={inboxJobId}
            onCurrentJobId={setInboxJobId}
            loading={loadingInbox}
            busy={inboxBusy}
            demo={demo}
            onAccept={(id) => void handleInboxAccept(id)}
            onRevise={(id, feedback) => void handleInboxRevise(id, feedback)}
            onDefer={(id) => void handleInboxDefer(id)}
            onRestartDev={(id) => void handleInboxRestart(id)}
            onCopy={handleCopy}
            t={t}
          />
        )}

        {tab === "jobs" && (
          <JobsView
            daemonState={daemonState}
            counts={counts}
            jobs={jobs}
            selectedJobId={selectedJobId}
            jobLog={jobLog}
            loadingLog={loadingLog}
            onSelectJob={handleSelectJob}
            onCancelJob={(id) => void handleCancelJob(id)}
            onCopy={handleCopy}
            demo={demo}
            t={t}
          />
        )}

        {tab === "automations" && (
          <AutomationsView
            data={automationsData}
            tiers={Object.keys(draft?.tiers ?? serverState?.config?.tiers ?? { low: [], med: [], hard: [] })}
            onCreate={handleCreateAutomation}
            onRun={(name) => void handleRunAutomation(name)}
            onToggle={(name) => void handleToggleAutomation(name)}
            onAck={(name) => void handleAckAutomation(name)}
            onOpenJob={handleOpenJobFromAutomation}
            t={t}
          />
        )}

        {tab === "stats" && <StatsView data={statsData} t={t} />}

        {tab === "config" && (
          <ConfigView
            serverState={serverState}
            draft={draft}
            onDraftChange={(next) => {
              setDraft(next);
              setDirty(true);
            }}
            onCatalogUpdated={handleCatalogUpdated}
            onAgentsUpdated={handleAgentsUpdated}
            onToast={showToast}
            t={t}
            demo={demo}
          />
        )}

        {IS_NATIVE && UI_MODE === "popover" && (
          <footer className="native-foot">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setMuted((m) => !m);
                postNative({ type: "toggleMute" });
              }}
            >
              {muted ? t("notifyMuted") : t("notifyOn")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => postNative({ type: "quit" })}>
              {t("quit")}
            </Button>
          </footer>
        )}

        <div className={`toast ${toastVisible ? "show" : ""}`}>{toastMsg}</div>
      </div>
    </TooltipProvider>
  );
}
