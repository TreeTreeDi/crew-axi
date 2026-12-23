import type {
  AgentInfo,
  DraftConfig,
  JobLogPayload,
  JobSummary,
  JobsPayload,
  StatsPayload,
} from "../lib/api";

export type PreviewTab = "jobs" | "stats" | "config";
export type PreviewTheme = "dark" | "light";
export type PreviewVariant = "A" | "B" | "C";
export type ConfigSub = "routing" | "clis";

export interface PreviewFixture {
  daemonState: JobsPayload["daemonState"];
  counts: JobsPayload["counts"];
  jobs: JobSummary[];
  logs: Record<string, JobLogPayload>;
  stats: StatsPayload;
  draft: DraftConfig;
  agents: AgentInfo[];
}

export interface PreviewController {
  theme: PreviewTheme;
  setTheme: (t: PreviewTheme) => void;
  tab: PreviewTab;
  setTab: (t: PreviewTab) => void;
  configSub: ConfigSub;
  setConfigSub: (s: ConfigSub) => void;
  selectedJobId: string | null;
  setSelectedJobId: (id: string | null) => void;
  fixture: PreviewFixture;
  gpu: "live" | "paused";
  fps: number;
  wrapOk: boolean;
  toast: string;
  onCancel: (id: string) => void;
  onMoveRoute: (tier: string, idx: number, dir: -1 | 1) => void;
  onAddChip: (tier: string, tag: string) => void;
  onRemoveChip: (tier: string, tag: string) => void;
}

export const VARIANT_META: Record<PreviewVariant, { name: string; blurb: string }> = {
  A: { name: "Eclipse Observatory", blurb: "Time-spine + manuscript" },
  B: { name: "Editorial Ledger", blurb: "Index + long-form" },
  C: { name: "Signal Instrument", blurb: "Waveform + table + board" },
};
