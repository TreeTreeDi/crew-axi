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

export interface DiscoveredAgent {
  name: string;
  kind: "custom" | "builtin";
  command?: string;
  binary: string;
  installed: boolean;
  binaryPath?: string;
  models: string[];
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
  exec?: ExecFn;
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
  const models: string[] = [];
  if (agent === "codex") {
    const p = join(home, ".codex", "config.toml");
    if (existsSync(p)) {
      try {
        const text = readFileSync(p, "utf8");
        const m = text.match(/^\s*model\s*=\s*"([^"]+)"/m);
        if (m?.[1]) models.push(m[1]);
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
          models.push(parsed.model.trim());
        }
      } catch {
        // ignore
      }
    }
  }
  return models;
}

export function discoverAgents(
  config: CrewConfig,
  options?: DiscoveryOptions,
): DiscoveredAgent[] {
  const cache = readProbeCache(options?.homeDir);
  const { modelsByAgent, optionsByAgent } = collectConfiguredModels(config);
  const mergedCustom = { ...DEFAULT_CUSTOM_AGENTS, ...config.agents };

  const names = new Set<string>([
    ...Object.keys(mergedCustom),
    ...BUILTIN_ACPX_AGENTS,
    ...modelsByAgent.keys(),
  ]);

  const result: DiscoveredAgent[] = [];
  for (const name of names) {
    const customCmd = mergedCustom[name];
    const kind: "custom" | "builtin" = customCmd ? "custom" : "builtin";
    const binary = customCmd ? customCmd.trim().split(/\s+/)[0] : name;
    const binaryPath = findExecutableInPath(binary, options?.pathEnv);
    const cached = cache[name];

    const modelSet = new Set<string>([
      ...(modelsByAgent.get(name) ?? []),
      ...(cached?.models ?? []),
      ...readLocalConfigModels(name, options?.homeDir),
    ]);
    const optionSet = new Set<string>([
      ...(optionsByAgent.get(name) ?? []),
      ...(cached?.optionsHint ?? []),
    ]);

    result.push({
      name,
      kind,
      command: customCmd,
      binary,
      installed: Boolean(binaryPath),
      binaryPath,
      models: Array.from(modelSet),
      optionsHint: Array.from(optionSet),
      version: cached?.version,
      lastProbedAt: cached?.probedAt,
    });
  }

  // Sort: installed first, then custom before builtin, then alphabetical
  result.sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1;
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

  const { modelsByAgent, optionsByAgent } = collectConfiguredModels(config);
  const cache = readProbeCache(options?.homeDir);
  const prev = cache[agentName];

  const models = Array.from(
    new Set<string>([
      ...(modelsByAgent.get(agentName) ?? []),
      ...readLocalConfigModels(agentName, options?.homeDir),
      ...(prev?.models ?? []),
    ]),
  );
  const optionsHint = Array.from(
    new Set<string>([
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

  return {
    agent: agentName,
    ok: true,
    version: cache[agentName].version,
    models,
    optionsHint,
    probedAt,
    detail: cache[agentName].version
      ? `Installed (${cache[agentName].version})`
      : `Installed at ${binaryPath}`,
  };
}
