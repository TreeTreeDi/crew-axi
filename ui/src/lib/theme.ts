export type ThemeMode = "auto" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

const STORAGE_KEY = "crew-axi-theme";

export function getSavedTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "dark" || raw === "light" || raw === "auto") return raw;
  } catch {
    // ignore
  }
  return "auto";
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "auto") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return mode;
}

export function applyTheme(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveTheme(mode);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themeMode = mode;
  root.style.colorScheme = resolved;
  return resolved;
}

export function persistTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function applyStoredTheme(): ThemeMode {
  const mode = getSavedTheme();
  applyTheme(mode);
  return mode;
}

export type AppTabOverride = "inbox" | "jobs" | "automations" | "stats" | "config";

export function readQueryOverrides(): {
  theme?: ThemeMode;
  lang?: "zh" | "en";
  tab?: AppTabOverride;
  job?: string;
  demo: boolean;
} {
  const q = new URLSearchParams(location.search);
  const themeRaw = q.get("theme");
  const langRaw = q.get("lang");
  const tabRaw = q.get("tab");
  const jobRaw = q.get("job")?.trim();
  return {
    theme: themeRaw === "dark" || themeRaw === "light" || themeRaw === "auto" ? themeRaw : undefined,
    lang: langRaw === "en" || langRaw === "zh" ? langRaw : undefined,
    tab:
      tabRaw === "inbox" || tabRaw === "jobs" || tabRaw === "automations" || tabRaw === "stats" || tabRaw === "config"
        ? tabRaw
        : undefined,
    job: jobRaw || undefined,
    demo: q.get("demo") === "1",
  };
}
