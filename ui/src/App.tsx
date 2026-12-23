import { useCallback, useEffect, useRef, useState } from "react";
import { Header, type AppTab, type StatsRange } from "./components/Header";
import { JobsView } from "./components/JobsView";
import { StatsView } from "./components/StatsView";
import { ConfigView } from "./components/ConfigView";
import {
  IS_NATIVE,
  UI_MODE,
  apiCancelJob,
  apiFetchJobLog,
  apiFetchJobs,
  apiFetchState,
  apiFetchStats,
  apiSaveConfig,
  hydrateDraft,
  postNative,
  type AgentInfo,
  type DraftConfig,
  type JobLogPayload,
  type JobsPayload,
  type ServerState,
  type StatsPayload,
  type UiCatalog,
} from "./lib/api";
import { createT, getSavedLang, type Lang } from "./lib/i18n";

export function App() {
  const [lang, setLang] = useState<Lang>(getSavedLang);
  const [tab, setTab] = useState<AppTab>("jobs");
  const [muted, setMuted] = useState(false);

  const [daemonState, setDaemonState] = useState<"running" | "unreachable">("running");
  const [counts, setCounts] = useState<JobsPayload["counts"]>({
    running: 0,
    queued: 0,
    done: 0,
    failed: 0,
    killed: 0,
  });
  const [jobs, setJobs] = useState<JobsPayload["jobs"]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobLog, setJobLog] = useState<JobLogPayload | null>(null);
  const [loadingLog, setLoadingLog] = useState(false);

  const [statsRange, setStatsRange] = useState<StatsRange>("all");
  const [statsData, setStatsData] = useState<StatsPayload | null>(null);

  const [serverState, setServerState] = useState<ServerState | null>(null);
  const [draft, setDraft] = useState<DraftConfig | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [toastMsg, setToastMsg] = useState("");
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const selRef = useRef<string | null>(null);
  selRef.current = selectedJobId;

  const t = createT(lang);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastVisible(true);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastVisible(false), 2200);
  }, []);

  const loadLog = useCallback(async (id: string, showSpinner = false) => {
    if (showSpinner) setLoadingLog(true);
    try {
      const data = await apiFetchJobLog(id);
      if (selRef.current === id) setJobLog(data);
    } catch {
      // ignore transient errors
    } finally {
      if (showSpinner) setLoadingLog(false);
    }
  }, []);

  const loadJobs = useCallback(
    async (refreshLog = false) => {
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
    [loadLog],
  );

  const loadConfig = useCallback(async () => {
    try {
      const data = await apiFetchState();
      setServerState(data);
      setDraft(hydrateDraft(data));
      setDirty(false);
    } catch {
      // ignore
    }
  }, []);

  const loadStats = useCallback(async (range: StatsRange) => {
    try {
      const data = await apiFetchStats(range);
      setStatsData(data);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.body.className = `mode-${UI_MODE}`;
    void Promise.all([loadConfig(), loadJobs(false)]);
  }, [loadConfig, loadJobs]);

  useEffect(() => {
    if (tab !== "jobs") return;
    const hasActive = counts.running > 0 || counts.queued > 0;
    const interval = hasActive ? 2000 : 6000;
    const id = window.setInterval(() => {
      void loadJobs(hasActive);
    }, interval);
    return () => window.clearInterval(id);
  }, [tab, counts.running, counts.queued, loadJobs]);

  const handleTabChange = (next: AppTab) => {
    setTab(next);
    if (next === "stats") void loadStats(statsRange);
    if (next === "jobs") void loadJobs(true);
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
    try {
      const res = await apiCancelJob(id);
      if (res.jobs) {
        setDaemonState(res.jobs.daemonState);
        setCounts(res.jobs.counts);
        setJobs(res.jobs.jobs);
      }
      if (selRef.current === id) await loadLog(id, false);
      showToast(`Cancelled ${id}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Cancel failed");
    }
  };

  const handleCopy = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(
      () => showToast(label),
      () => showToast("Copy failed"),
    );
  };

  const handleSave = useCallback(async () => {
    if (!draft || saving) return;
    setSaving(true);
    try {
      const res = await apiSaveConfig(draft);
      setServerState(res.state);
      setDraft(hydrateDraft(res.state));
      setDirty(false);
      showToast(
        t("saved") +
          (res.pueueSynced ? " · pueue" : "") +
          (res.skillSynced ? " · skill" : ""),
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [draft, saving, showToast, t]);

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
    try {
      localStorage.setItem("crew-axi-lang", next);
    } catch {
      // ignore
    }
  };

  const handleCatalogUpdated = (catalog: UiCatalog, agents: AgentInfo[]) => {
    setServerState((prev) => (prev ? { ...prev, catalog, agents } : prev));
  };

  const handleAgentsUpdated = (agents: AgentInfo[]) => {
    setServerState((prev) => (prev ? { ...prev, agents } : prev));
  };

  return (
    <div className="shell">
      <Header
        tab={tab}
        onTabChange={handleTabChange}
        runningCount={counts.running}
        statsRange={statsRange}
        onStatsRangeChange={handleStatsRangeChange}
        dirty={dirty}
        saving={saving}
        onSave={() => void handleSave()}
        onRefreshJobs={() => void loadJobs(true)}
        lang={lang}
        onToggleLang={toggleLang}
        t={t}
      />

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
        />
      )}

      {IS_NATIVE && UI_MODE === "popover" && (
        <footer className="native-foot">
          <button
            type="button"
            className="btn ghost"
            style={{ height: 22, fontSize: 11, padding: "0 6px" }}
            onClick={() => {
              setMuted((m) => !m);
              postNative({ type: "toggleMute" });
            }}
          >
            {muted ? t("notifyMuted") : t("notifyOn")}
          </button>
          <button
            type="button"
            className="btn ghost"
            style={{ height: 22, fontSize: 11, padding: "0 6px" }}
            onClick={() => postNative({ type: "quit" })}
          >
            {t("quit")}
          </button>
        </footer>
      )}

      <div className={`toast ${toastVisible ? "show" : ""}`}>{toastMsg}</div>
    </div>
  );
}
