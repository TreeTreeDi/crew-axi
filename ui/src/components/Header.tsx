import { Languages, Maximize, Monitor, Moon, RotateCw, Sun } from "kubai-icons-react/line";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { IS_NATIVE, UI_MODE, postNative } from "@/lib/api";
import type { Translator, Lang } from "@/lib/i18n";
import type { ThemeMode } from "@/lib/theme";

export type AppTab = "inbox" | "jobs" | "automations" | "stats" | "config";
export type StatsRange = "7d" | "30d" | "all";

interface HeaderProps {
  tab: AppTab;
  onTabChange: (tab: AppTab) => void;
  runningCount: number;
  attentionCount?: number;
  inboxCount: number;
  statsRange: StatsRange;
  onStatsRangeChange: (r: StatsRange) => void;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onRefreshJobs: () => void;
  lang: Lang;
  onToggleLang: () => void;
  themeMode: ThemeMode;
  onThemeMode: (mode: ThemeMode) => void;
  t: Translator;
}

export function Header({
  tab,
  onTabChange,
  runningCount,
  attentionCount = 0,
  inboxCount,
  statsRange,
  onStatsRangeChange,
  dirty,
  saving,
  onSave,
  onRefreshJobs,
  lang,
  onToggleLang,
  themeMode,
  onThemeMode,
  t,
}: HeaderProps) {
  const openWindow = () => {
    if (IS_NATIVE) postNative({ type: "openWindow" });
    else window.open("/?mode=window", "_blank", "noopener");
  };

  return (
    <header className="head">
      <div className="head-left">
        <div className="brand">
          <img src="/icon.png" alt="" className="brand-icon" />
          <span>crew-axi</span>
        </div>
        <SegmentedControl<AppTab>
          label={t("navigation")}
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
            {
              value: "inbox",
              label: (
                <span className="seg-label-wrap">
                  {t("inbox")}
                  {inboxCount > 0 && <span className="seg-badge">{inboxCount}</span>}
                </span>
              ),
            },
            {
              value: "automations",
              label: (
                <span className="seg-label-wrap">
                  {t("automations")}
                  {attentionCount > 0 && <span className="seg-badge">{attentionCount}</span>}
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
          <Button variant={dirty ? "primary" : "default"} onClick={onSave}>
            {saving ? t("saving") : dirty ? t("save") : t("saved")}
          </Button>
        )}
        {tab === "stats" && (
          <SegmentedControl<StatsRange>
            label={t("statsRange")}
            value={statsRange}
            onValueChange={onStatsRangeChange}
            options={[
              { value: "7d", label: "7D" },
              { value: "30d", label: "30D" },
              { value: "all", label: t("all") },
            ]}
          />
        )}
        {(tab === "jobs" || tab === "inbox") && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon" onClick={onRefreshJobs} aria-label={t("refresh")} />
              }
            >
              <RotateCw size={13} trigger="parent" />
            </TooltipTrigger>
            <TooltipContent>{t("refresh")}</TooltipContent>
          </Tooltip>
        )}
        <SegmentedControl<ThemeMode>
          label={t("theme")}
          value={themeMode}
          onValueChange={onThemeMode}
          options={[
            { value: "auto", label: <Monitor size={13} trigger="none" />, title: t("themeAuto") },
            { value: "dark", label: <Moon size={13} trigger="none" />, title: t("themeDark") },
            { value: "light", label: <Sun size={13} trigger="none" />, title: t("themeLight") },
          ]}
        />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="sm" onClick={onToggleLang} aria-label={t("switchLanguage")} />
            }
          >
            <Languages size={13} trigger="parent" />
            {lang === "zh" ? "EN" : "中"}
          </TooltipTrigger>
          <TooltipContent>{t("switchLanguage")}</TooltipContent>
        </Tooltip>
        {UI_MODE === "popover" && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="default" size="icon" onClick={openWindow} aria-label={t("openWindow")} />
              }
            >
              <Maximize size={12} trigger="parent" />
            </TooltipTrigger>
            <TooltipContent>{t("openWindow")}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </header>
  );
}
