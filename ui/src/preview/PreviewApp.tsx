import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import "./theme.css";
import { PrototypeSwitcher } from "./PrototypeSwitcher";
import type { ConfigSub, PreviewController, PreviewTab, PreviewTheme, PreviewVariant } from "./types";
import { useLiveFixture } from "./useLiveFixture";
import { EclipseObservatory } from "./variants/EclipseObservatory";
import { EditorialLedger } from "./variants/EditorialLedger";
import { SignalInstrument } from "./variants/SignalInstrument";

const SignalField = lazy(() => import("./shader/SignalField"));

function readParams(): { variant: PreviewVariant; theme: PreviewTheme; tab: PreviewTab } {
  const q = new URLSearchParams(location.search);
  const raw = (q.get("variant") ?? "A").toUpperCase();
  const variant: PreviewVariant = raw === "B" || raw === "C" ? raw : "A";
  const theme: PreviewTheme = q.get("theme") === "light" ? "light" : "dark";
  const tabRaw = q.get("tab");
  const tab: PreviewTab = tabRaw === "stats" || tabRaw === "config" ? tabRaw : "jobs";
  return { variant, theme, tab };
}

function writeParams(next: { variant: PreviewVariant; theme: PreviewTheme; tab: PreviewTab }) {
  const url = new URL(location.href);
  if (location.pathname !== "/preview") {
    url.searchParams.set("preview", "1");
  }
  url.searchParams.set("variant", next.variant);
  url.searchParams.set("theme", next.theme);
  url.searchParams.set("tab", next.tab);
  history.replaceState(null, "", url);
}

function useFps(): number {
  const [fps, setFps] = useState(60);
  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    let raf = 0;
    const loop = (t: number) => {
      frames += 1;
      if (t - last >= 1000) {
        setFps(frames);
        frames = 0;
        last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return fps;
}

function measureWrap(): boolean {
  const nodes = document.querySelectorAll<HTMLElement>(".px-btn, .px-chip-x");
  for (const el of nodes) {
    if (el.scrollWidth > el.clientWidth + 1) return false;
    if (el.clientHeight > 36) return false;
  }
  return true;
}

export function PreviewApp() {
  const initial = readParams();
  const [variant, setVariant] = useState<PreviewVariant>(initial.variant);
  const [theme, setTheme] = useState<PreviewTheme>(initial.theme);
  const [tab, setTab] = useState<PreviewTab>(initial.tab);
  const [configSub, setConfigSub] = useState<ConfigSub>("routing");
  const [selectedJobId, setSelectedJobId] = useState<string | null>("c-22");
  const [gpu, setGpu] = useState<"live" | "paused">("paused");
  const [toast, setToast] = useState("");
  const [wrapOk, setWrapOk] = useState(true);
  const fps = useFps();
  const live = useLiveFixture();

  useEffect(() => {
    writeParams({ variant, theme, tab });
    document.documentElement.dataset.previewVariant = variant;
    document.documentElement.dataset.theme = theme;
  }, [variant, theme, tab]);

  useEffect(() => {
    const id = window.setTimeout(() => setWrapOk(measureWrap()), 200);
    return () => window.clearTimeout(id);
  }, [variant, theme, tab, configSub]);

  const onCancel = useCallback(
    (id: string) => {
      live.onCancel(id);
      setToast(`Cancelled ${id}`);
      window.setTimeout(() => setToast(""), 1800);
    },
    [live],
  );

  const controller: PreviewController = useMemo(
    () => ({
      theme,
      setTheme,
      tab,
      setTab,
      configSub,
      setConfigSub,
      selectedJobId,
      setSelectedJobId,
      fixture: live.fixture,
      gpu,
      fps,
      wrapOk,
      toast,
      onCancel,
      onMoveRoute: live.onMoveRoute,
      onAddChip: live.onAddChip,
      onRemoveChip: live.onRemoveChip,
    }),
    [theme, tab, configSub, selectedJobId, live.fixture, live.onMoveRoute, live.onAddChip, live.onRemoveChip, gpu, fps, wrapOk, toast, onCancel],
  );

  const shaderMode = variant === "C" ? "instrument" : variant === "B" ? "paper" : "observatory";
  const bands: [number, number, number] = [
    live.fixture.jobs.some((j) => j.tier === "low" && (j.status === "running" || j.status === "queued")) ? 1 : 0.15,
    live.fixture.jobs.some((j) => j.tier === "med" && (j.status === "running" || j.status === "queued")) ? 1 : 0.15,
    live.fixture.jobs.some((j) => j.tier === "hard" && (j.status === "running" || j.status === "queued")) ? 1 : 0.2,
  ];

  useEffect(() => {
    (window as unknown as { __PX_MEASURE__?: unknown }).__PX_MEASURE__ = {
      fps,
      gpu,
      wrapOk,
      variant,
      theme,
      tab,
    };
  }, [fps, gpu, wrapOk, variant, theme, tab]);

  return (
    <div className="px" data-theme={theme} data-variant={variant}>
      <div className="px-root">
        <div className="px-paper" />
        <Suspense fallback={null}>
          <SignalField theme={theme} mode={shaderMode} live={live.liveLevel} bands={bands} onGpu={setGpu} />
        </Suspense>

        {variant === "A" && <EclipseObservatory c={controller} />}
        {variant === "B" && <EditorialLedger c={controller} />}
        {variant === "C" && <SignalInstrument c={controller} />}

        <div className="px-hud" aria-hidden="true">
          <span>{fps} fps</span>
          <span>gpu {gpu}</span>
          <span className={wrapOk ? "" : "bad"}>{wrapOk ? "nowrap ok" : "wrap fail"}</span>
        </div>
        {toast ? <div className="px-toast">{toast}</div> : null}
        <PrototypeSwitcher current={variant} onChange={setVariant} />
      </div>
    </div>
  );
}
