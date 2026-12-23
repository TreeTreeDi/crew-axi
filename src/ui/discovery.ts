import { spawn } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { BUILTIN_ACPX_AGENTS, DEFAULT_CUSTOM_AGENTS } from "../acpx.js";
import { parseRoute } from "../config.js";
import { defaultExec } from "../exec.js";
import type { CrewConfig, ExecFn } from "../types.js";

export interface UiCatalog {
  enabledAgents: string[];
  selectedModels: Record<string, string[]>;
  customModels: Record<string, string[]>;
}

export interface DiscoveredAgent {
  name: string;
  kind: "custom" | "builtin";
  command?: string;
  binary: string;
  installed: boolean;
  enabled: boolean;
  binaryPath?: string;
  models: string[];
  selectedModels: string[];
  customModels: string[];
  pickerModels: string[];
  effortsByModel: Record<string, string[]>;
  optionsHint: string[];
  version?: string;
  lastProbedAt?: string;
}

export interface ProbeCacheEntry {
  version?: string;
  models: string[];
  optionsHint: string[];
  probedAt: string;
}

export type ProbeCache = Record<string, ProbeCacheEntry>;

export interface DiscoveryOptions {
  homeDir?: string;
  pathEnv?: string;
  cwd?: string;
  exec?: ExecFn;
  catalog?: UiCatalog;
  extraModelsByAgent?: Map<string, string[]>;
}

const BUILTIN_ACP_PROBE_COMMANDS: Record<string, string[]> = {
  "grok-build": ["grok", "agent", "stdio"],
  kimi: ["kimi", "acp"],
  qwen: ["qwen", "--acp"],
};

export function getUiCatalogPath(homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".config", "crew-axi", "ui-catalog.json");
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

function normalizeStringArrayMap(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key) continue;
    const arr = normalizeStringArray(v);
    if (arr.length > 0) out[key] = arr;
  }
  return out;
}

export function defaultEnabledAgentsFromConfig(config: CrewConfig): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const routes of Object.values(config.tiers)) {
    for (const raw of routes) {
      try {
        const spec = parseRoute(raw);
        if (spec.agent && !seen.has(spec.agent)) {
          seen.add(spec.agent);
          out.push(spec.agent);
        }
      } catch {
        // ignore invalid route
      }
    }
  }
  return out;
}

export function readUiCatalog(config: CrewConfig, homeDir?: string): UiCatalog {
  const path = getUiCatalogPath(homeDir);
  if (!existsSync(path)) {
    return {
      enabledAgents: defaultEnabledAgentsFromConfig(config),
      selectedModels: {},
      customModels: {},
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return {
      enabledAgents:
        parsed.enabledAgents !== undefined
          ? normalizeStringArray(parsed.enabledAgents)
          : defaultEnabledAgentsFromConfig(config),
      selectedModels: normalizeStringArrayMap(parsed.selectedModels),
      customModels: normalizeStringArrayMap(parsed.customModels),
    };
  } catch {
    return {
      enabledAgents: defaultEnabledAgentsFromConfig(config),
      selectedModels: {},
      customModels: {},
    };
  }
}

export function writeUiCatalog(catalog: UiCatalog, homeDir?: string): UiCatalog {
  const normalized: UiCatalog = {
    enabledAgents: normalizeStringArray(catalog.enabledAgents),
    selectedModels: normalizeStringArrayMap(catalog.selectedModels),
    customModels: normalizeStringArrayMap(catalog.customModels),
  };
  const path = getUiCatalogPath(homeDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}

export function getProbeCachePath(homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".cache", "crew-axi", "probe.json");
}

export function readProbeCache(homeDir?: string): ProbeCache {
  const path = getProbeCachePath(homeDir);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as ProbeCache) : {};
  } catch {
    return {};
  }
}

export function writeProbeCache(cache: ProbeCache, homeDir?: string): void {
  const path = getProbeCachePath(homeDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache, null, 2), "utf8");
}

export function findExecutableInPath(
  binary: string,
  pathEnv?: string,
): string | undefined {
  if (!binary) return undefined;
  if (binary.includes("/")) {
    try {
      accessSync(binary, constants.X_OK);
      return binary;
    } catch {
      return undefined;
    }
  }
  const dirs = (pathEnv ?? process.env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, binary);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }
  return undefined;
}

function collectConfiguredModels(config: CrewConfig): {
  modelsByAgent: Map<string, Set<string>>;
  optionsByAgent: Map<string, Set<string>>;
} {
  const modelsByAgent = new Map<string, Set<string>>();
  const optionsByAgent = new Map<string, Set<string>>();

  for (const routes of Object.values(config.tiers)) {
    for (const raw of routes) {
      try {
        const spec = parseRoute(raw);
        if (spec.model) {
          let set = modelsByAgent.get(spec.agent);
          if (!set) {
            set = new Set();
            modelsByAgent.set(spec.agent, set);
          }
          set.add(spec.model);
        }
        if (spec.options) {
          let oset = optionsByAgent.get(spec.agent);
          if (!oset) {
            oset = new Set();
            optionsByAgent.set(spec.agent, oset);
          }
          for (const [k, v] of Object.entries(spec.options)) {
            oset.add(`${k}=${v}`);
          }
        }
      } catch {
        // ignore invalid route
      }
    }
  }
  return { modelsByAgent, optionsByAgent };
}

function readLocalConfigModels(agent: string, homeDir?: string): string[] {
  const home = homeDir ?? process.env.HOME ?? homedir();
  const models = new Set<string>();
  if (agent === "codex") {
    const cachePath = join(home, ".codex", "models_cache.json");
    if (existsSync(cachePath)) {
      try {
        const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as {
          models?: Array<{ slug?: unknown }>;
        };
        if (Array.isArray(parsed.models)) {
          for (const entry of parsed.models) {
            if (typeof entry?.slug === "string" && entry.slug.trim()) {
              models.add(entry.slug.trim());
            }
          }
        }
      } catch {
        // ignore unreadable cache
      }
    }
    const p = join(home, ".codex", "config.toml");
    if (existsSync(p)) {
      try {
        const text = readFileSync(p, "utf8");
        const m = text.match(/^\s*model\s*=\s*"([^"]+)"/m);
        if (m?.[1]) models.add(m[1]);
      } catch {
        // ignore
      }
    }
  } else if (agent === "claude") {
    const p = join(home, ".claude", "settings.json");
    if (existsSync(p)) {
      try {
        const parsed = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
        if (typeof parsed.model === "string" && parsed.model.trim()) {
          models.add(parsed.model.trim());
        }
      } catch {
        // ignore
      }
    }
  }
  return Array.from(models);
}

export function resolveProbeCommand(
  agentName: string,
  config: CrewConfig,
): string[] | undefined {
  const mergedCustom = { ...DEFAULT_CUSTOM_AGENTS, ...config.agents };
  if (mergedCustom[agentName]) {
    const parts = mergedCustom[agentName].trim().split(/\s+/).filter(Boolean);
    return parts.length > 0 ? parts : undefined;
  }
  if (BUILTIN_ACP_PROBE_COMMANDS[agentName]) {
    return [...BUILTIN_ACP_PROBE_COMMANDS[agentName]];
  }
  return undefined;
}

export async function probeAcpModels(
  commandParts: string[],
  cwd: string,
  timeoutMs = 8000,
): Promise<{ models: string[]; optionsHint: string[] }> {
  if (commandParts.length === 0) return { models: [], optionsHint: [] };
  return new Promise((resolve) => {
    let settled = false;
    let buf = "";
    let child: ReturnType<typeof spawn> | undefined;

    const finish = (res: { models: string[]; optionsHint: string[] }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => finish({ models: [], optionsHint: [] }), timeoutMs);

    try {
      child = spawn(commandParts[0], commandParts.slice(1), {
        cwd,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      finish({ models: [], optionsHint: [] });
      return;
    }

    child.on("error", () => finish({ models: [], optionsHint: [] }));
    child.on("close", () => finish({ models: [], optionsHint: [] }));

    child.stdout?.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number;
            result?: {
              models?: { availableModels?: Array<{ modelId?: unknown }> };
              configOptions?: Array<{ id?: unknown }>;
            };
          };
          if (msg.id === 1) {
            child?.stdin?.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "session/new",
                params: { cwd, mcpServers: [] },
              }) + "\n",
            );
          } else if (msg.id === 2) {
            const modelsSet = new Set<string>();
            const avail = msg.result?.models?.availableModels;
            if (Array.isArray(avail)) {
              for (const m of avail) {
                if (typeof m?.modelId === "string" && m.modelId.trim()) {
                  modelsSet.add(m.modelId.trim());
                }
              }
            }
            const optsSet = new Set<string>();
            const cfgOpts = msg.result?.configOptions;
            if (Array.isArray(cfgOpts)) {
              for (const o of cfgOpts) {
                if (typeof o?.id === "string" && o.id.trim() && o.id !== "model") {
                  optsSet.add(o.id.trim());
                }
              }
            }
            finish({
              models: Array.from(modelsSet),
              optionsHint: Array.from(optsSet),
            });
            return;
          }
        } catch {
          // ignore non-JSON stdout lines
        }
      }
    });

    try {
      child.stdin?.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: 1, clientCapabilities: {} },
        }) + "\n",
      );
    } catch {
      finish({ models: [], optionsHint: [] });
    }
  });
}

const EFFORT_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh)$/;
const EFFORT_ORDER = ["low", "medium", "high", "xhigh"];

function collapseEffortVariants(models: string[]): {
  baseModels: string[];
  effortsByModel: Record<string, string[]>;
} {
  const baseModels: string[] = [];
  const seenBase = new Set<string>();
  const effortsSets = new Map<string, Set<string>>();

  for (const m of models) {
    const match = EFFORT_SUFFIX_RE.exec(m);
    if (match) {
      const base = match[1];
      const effort = match[2];
      if (!seenBase.has(base)) {
        seenBase.add(base);
        baseModels.push(base);
      }
      let set = effortsSets.get(base);
      if (!set) {
        set = new Set();
        effortsSets.set(base, set);
      }
      set.add(effort);
    } else if (!seenBase.has(m)) {
      seenBase.add(m);
      baseModels.push(m);
    }
  }

  const effortsByModel: Record<string, string[]> = {};
  for (const [base, set] of effortsSets.entries()) {
    effortsByModel[base] = EFFORT_ORDER.filter((e) => set.has(e));
  }
  return { baseModels, effortsByModel };
}

function stripEffortSuffix(model: string): string {
  const match = EFFORT_SUFFIX_RE.exec(model);
  return match ? match[1] : model;
}

export function discoverAgents(
  config: CrewConfig,
  options?: DiscoveryOptions,
): DiscoveredAgent[] {
  const cache = readProbeCache(options?.homeDir);
  const catalog = options?.catalog ?? readUiCatalog(config, options?.homeDir);
  const enabledSet = new Set(catalog.enabledAgents);
  const { modelsByAgent, optionsByAgent } = collectConfiguredModels(config);
  const mergedCustom = { ...DEFAULT_CUSTOM_AGENTS, ...config.agents };

  const names = new Set<string>([
    ...Object.keys(mergedCustom),
    ...BUILTIN_ACPX_AGENTS,
    ...modelsByAgent.keys(),
    ...catalog.enabledAgents,
  ]);

  const result: DiscoveredAgent[] = [];
  for (const name of names) {
    if (
      name === "agy" &&
      names.has("antigravity") &&
      !modelsByAgent.has("agy") &&
      !enabledSet.has("agy")
    ) {
      continue;
    }
    const customCmd = mergedCustom[name];
    const kind: "custom" | "builtin" = customCmd ? "custom" : "builtin";
    const binary = customCmd ? customCmd.trim().split(/\s+/)[0] : name;
    const binaryPath = findExecutableInPath(binary, options?.pathEnv);
    const cached = cache[name];
    const customModels = catalog.customModels[name] ?? [];
    const selectedModels = catalog.selectedModels[name] ?? [];

    const modelSet = new Set<string>([
      ...(modelsByAgent.get(name) ?? []),
      ...customModels,
      ...(options?.extraModelsByAgent?.get(name) ?? []),
      ...(cached?.models ?? []),
      ...readLocalConfigModels(name, options?.homeDir),
    ]);
    const optionSet = new Set<string>([
      ...(optionsByAgent.get(name) ?? []),
      ...(cached?.optionsHint ?? []),
    ]);

    const rawModels = Array.from(modelSet);
    const shouldCollapseEfforts =
      name === "antigravity" || name === "agy" || binary === "agy";

    let models = rawModels;
    let normalizedSelected = selectedModels;
    let effortsByModel: Record<string, string[]> = {};

    if (shouldCollapseEfforts) {
      const collapsed = collapseEffortVariants(rawModels);
      models = collapsed.baseModels;
      effortsByModel = collapsed.effortsByModel;
      normalizedSelected = Array.from(
        new Set(selectedModels.map(stripEffortSuffix)),
      );
    }

    const pickerModels =
      normalizedSelected.length > 0 ? [...normalizedSelected] : [...models];

    result.push({
      name,
      kind,
      command: customCmd,
      binary,
      installed: Boolean(binaryPath),
      enabled: enabledSet.has(name),
      binaryPath,
      models,
      selectedModels: normalizedSelected,
      customModels,
      pickerModels,
      effortsByModel,
      optionsHint: Array.from(optionSet),
      version: cached?.version,
      lastProbedAt: cached?.probedAt,
    });
  }

  // Sort: installed first, enabled first, custom before builtin, then alphabetical
  result.sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1;
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === "custom" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return result;
}

export async function probeAgent(
  agentName: string,
  config: CrewConfig,
  options?: DiscoveryOptions,
): Promise<{
  agent: string;
  ok: boolean;
  version?: string;
  models: string[];
  optionsHint: string[];
  probedAt: string;
  detail: string;
}> {
  const exec = options?.exec ?? defaultExec;
  const mergedCustom = { ...DEFAULT_CUSTOM_AGENTS, ...config.agents };
  const customCmd = mergedCustom[agentName];
  const binary = customCmd ? customCmd.trim().split(/\s+/)[0] : agentName;
  const binaryPath = findExecutableInPath(binary, options?.pathEnv);
  const probedAt = new Date().toISOString();

  if (!binaryPath) {
    return {
      agent: agentName,
      ok: false,
      models: [],
      optionsHint: [],
      probedAt,
      detail: `Binary "${binary}" not found in PATH`,
    };
  }

  const verRes = await exec(binaryPath, ["--version"], { timeoutMs: 5000 }).catch(
    () => ({ exitCode: 1, stdout: "", stderr: "" }),
  );
  const firstLine = (verRes.stdout || verRes.stderr)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);

  let acpModels: string[] = [];
  let acpOptions: string[] = [];
  const probeCmd = resolveProbeCommand(agentName, config);
  if (probeCmd && findExecutableInPath(probeCmd[0], options?.pathEnv)) {
    const acpRes = await probeAcpModels(
      probeCmd,
      options?.cwd ?? process.cwd(),
      8000,
    );
    acpModels = acpRes.models;
    acpOptions = acpRes.optionsHint;
  }

  const { modelsByAgent, optionsByAgent } = collectConfiguredModels(config);
  const cache = readProbeCache(options?.homeDir);
  const prev = cache[agentName];

  const models = Array.from(
    new Set<string>([
      ...acpModels,
      ...readLocalConfigModels(agentName, options?.homeDir),
      ...(modelsByAgent.get(agentName) ?? []),
      ...(prev?.models ?? []),
    ]),
  );
  const optionsHint = Array.from(
    new Set<string>([
      ...acpOptions,
      ...(optionsByAgent.get(agentName) ?? []),
      ...(prev?.optionsHint ?? []),
    ]),
  );

  cache[agentName] = {
    version: verRes.exitCode === 0 ? firstLine : undefined,
    models,
    optionsHint,
    probedAt,
  };
  writeProbeCache(cache, options?.homeDir);

  const detail =
    acpModels.length > 0
      ? `Synced ${acpModels.length} models`
      : models.length > 0
        ? `Synced ${models.length} models`
        : cache[agentName].version
          ? `Installed (${cache[agentName].version})`
          : `Installed at ${binaryPath}`;

  return {
    agent: agentName,
    ok: true,
    version: cache[agentName].version,
    models,
    optionsHint,
    probedAt,
    detail,
  };
}
