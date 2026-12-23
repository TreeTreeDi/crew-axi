import { Maximize2, RefreshCw } from "lucide-react";
import { SegmentedControl } from "./designme/segmented-control/SegmentedControl";
import { IS_NATIVE, UI_MODE, postNative } from "../lib/api";
import type { Lang } from "../lib/i18n";

export type AppTab = "jobs" | "stats" | "config";
export type StatsRange = "7d" | "30d" | "all";

interface HeaderProps {
  tab: AppTab;
  onTabChange: (tab: AppTab) => void;
  runningCount: number;
  statsRange: StatsRange;
  onStatsRangeChange: (r: StatsRange) => void;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onRefreshJobs: () => void;
  lang: Lang;
  onToggleLang: () => void;
  t: (k: string) => string;
}

export function Header({
  tab,
  onTabChange,
  runningCount,
  statsRange,
  onStatsRangeChange,
  dirty,
  saving,
  onSave,
  onRefreshJobs,
  lang,
  onToggleLang,
  t,
}: HeaderProps) {
  const openWindow = () => {
    if (IS_NATIVE) {
      postNative({ type: "openWindow" });
    } else {
      window.open("/?mode=window", "_blank", "noopener");
    }
  };

  return (
    <header className="head">
      <div className="head-left">
        <div className="brand">
          <img src="/icon.png" alt="crew-axi" className="brand-icon" />
          <span>crew-axi</span>
        </div>
        <SegmentedControl<AppTab>
          label="Navigation"
          value={tab}
          onValueChange={onTabChange}
          options={[
            {
              value: "jobs",
              label: (
                <span className="seg-label-wrap">
                  {t("jobs")}
                  {runningCount > 0 && <span className="seg-badge">{runningCount}</span>}
                </span>
              ),
            },
            { value: "stats", label: t("stats") },
            { value: "config", label: t("config") },
          ]}
        />
      </div>

      <div className="head-right">
        {tab === "config" && (
          <button type="button" className={`btn ${dirty ? "primary" : ""}`} onClick={onSave}>
            {saving ? t("saving") : dirty ? t("save") : t("saved")}
          </button>
        )}
        {tab === "stats" && (
          <SegmentedControl<StatsRange>
            label="Stats range"
            value={statsRange}
            onValueChange={onStatsRangeChange}
            options={[
              { value: "7d", label: "7D" },
              { value: "30d", label: "30D" },
              { value: "all", label: t("all") },
            ]}
          />
        )}
        {tab === "jobs" && (
          <button
            type="button"
            className="btn ghost icon"
            onClick={onRefreshJobs}
            title={t("refresh")}
            aria-label={t("refresh")}
          >
            <RefreshCw size={13} />
          </button>
        )}
        <button
          type="button"
          className="btn ghost mono"
          style={{ height: 25, fontSize: 11, padding: "0 7px" }}
          onClick={onToggleLang}
          title="Switch language"
        >
          {lang === "zh" ? "EN" : "中"}
        </button>
        {UI_MODE === "popover" && (
          <button
            type="button"
            className="btn icon"
            onClick={openWindow}
            title={t("openWindow")}
            aria-label={t("openWindow")}
          >
            <Maximize2 size={12} />
          </button>
        )}
      </div>
    </header>
  );
}
