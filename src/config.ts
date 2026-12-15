import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { AxiError } from "axi-sdk-js";
import type { CrewConfig, LoadedConfig, RouteSpec } from "./types.js";

export const DEFAULT_CONFIG: CrewConfig = {
  group: "crew-axi",
  parallel: 4,
  default_timeout: 900,
  tiers: {
    low: ["grok-build:grok-4.5", "gemini:flash"],
    med: ["antigravity:gemini-4-neon", "grok-build:grok-4.6"],
    hard: ["codex:gpt-6.2-sol:high", "antigravity:gemini-4-neon"],
  },
  agents: {
    antigravity: "agy acp",
    agy: "agy acp",
  },
};

export interface ConfigPathOptions {
  homeDir?: string;
  cwd?: string;
  globalConfigPath?: string;
}

export function getGlobalConfigPath(options?: ConfigPathOptions): string {
  if (options?.globalConfigPath) {
    return options.globalConfigPath;
  }
  const home = options?.homeDir ?? process.env.HOME ?? homedir();
  return join(home, ".config", "crew-axi", "config.yaml");
}

export function findProjectConfigPath(startDir?: string): string | undefined {
  let current = resolve(startDir ?? process.cwd());
  while (true) {
    const candidate = join(current, ".crew-axi.yaml");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

interface RawYamlConfig {
  group?: unknown;
  parallel?: unknown;
  default_timeout?: unknown;
  tiers?: unknown;
  agents?: unknown;
}

function readYamlFile(path: string): RawYamlConfig {
  const rawText = readFileSync(path, "utf8");
  const parsed = parse(rawText);
  if (parsed == null) {
    return {};
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AxiError(
      `Invalid config file format at ${path}: expected a YAML mapping`,
      "VALIDATION_ERROR",
      [`Fix YAML syntax in ${path}`],
    );
  }
  return parsed as RawYamlConfig;
}

function normalizeTiers(raw: unknown, filePath: string): Record<string, string[]> {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AxiError(
      `Invalid "tiers" in ${filePath}: expected a mapping of tier name to route list`,
      "VALIDATION_ERROR",
    );
  }
  const result: Record<string, string[]> = {};
  for (const [tier, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string") {
      const items = parseRouteListString(value);
      if (items.length > 0) result[tier] = items;
    } else if (Array.isArray(value)) {
      const items = value
        .map((v) => String(v).trim())
        .filter((v) => v.length > 0);
      if (items.length > 0) result[tier] = items;
    } else {
      throw new AxiError(
        `Invalid routes for tier "${tier}" in ${filePath}: expected list of route strings`,
        "VALIDATION_ERROR",
      );
    }
  }
  return result;
}

function normalizeAgents(raw: unknown, filePath: string): Record<string, string> {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AxiError(
      `Invalid "agents" in ${filePath}: expected a mapping of agent name to ACP command`,
      "VALIDATION_ERROR",
    );
  }
  const result: Record<string, string> = {};
  for (const [name, cmd] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof cmd === "string" && cmd.trim().length > 0) {
      result[name.trim()] = cmd.trim();
    }
  }
  return result;
}

export function parseRouteListString(input: string): string[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function parseRoute(route: string): RouteSpec {
  const trimmed = route.trim();
  if (!trimmed) {
    throw new AxiError("Route string cannot be empty", "VALIDATION_ERROR", [
      "Use format <agent>[:<model>[:<effort>]], e.g. codex:gpt-6.2-sol:high",
    ]);
  }
  const parts = trimmed.split(":").map((p) => p.trim());
  if (parts.length > 3 || !parts[0]) {
    throw new AxiError(
      `Invalid route "${route}": expected <agent>[:<model>[:<effort>]]`,
      "VALIDATION_ERROR",
      [
        "Examples: codex, grok-build:grok-4.5, codex:gpt-6.2-sol:high",
      ],
    );
  }
  const [agent, model, effort] = parts;
  const spec: RouteSpec = { raw: trimmed, agent };
  if (model) spec.model = model;
  if (effort) spec.effort = effort;
  return spec;
}

export function loadConfig(options?: ConfigPathOptions): LoadedConfig {
  const globalPath = getGlobalConfigPath(options);
  const globalExists = existsSync(globalPath);
  const projectPath = findProjectConfigPath(options?.cwd);
  const projectExists = Boolean(projectPath && existsSync(projectPath));

  const config: CrewConfig = {
    group: DEFAULT_CONFIG.group,
    parallel: DEFAULT_CONFIG.parallel,
    default_timeout: DEFAULT_CONFIG.default_timeout,
    tiers: { ...DEFAULT_CONFIG.tiers },
    agents: { ...DEFAULT_CONFIG.agents },
  };

  const sources: LoadedConfig["sources"] = {
    group: "default",
    parallel: "default",
    default_timeout: "default",
    tiers: {},
  };
  for (const tier of Object.keys(DEFAULT_CONFIG.tiers)) {
    sources.tiers[tier] = "default";
  }

  const applyLayer = (
    raw: RawYamlConfig,
    layer: "global" | "project",
    path: string,
  ) => {
    if (typeof raw.group === "string" && raw.group.trim().length > 0) {
      config.group = raw.group.trim();
      sources.group = layer;
    }
    if (typeof raw.parallel === "number" && Number.isInteger(raw.parallel) && raw.parallel >= 0) {
      config.parallel = raw.parallel;
      sources.parallel = layer;
    }
    if (
      typeof raw.default_timeout === "number" &&
      Number.isFinite(raw.default_timeout) &&
      raw.default_timeout > 0
    ) {
      config.default_timeout = Math.floor(raw.default_timeout);
      sources.default_timeout = layer;
    }
    if (raw.tiers !== undefined) {
      const tiers = normalizeTiers(raw.tiers, path);
      for (const [tier, routes] of Object.entries(tiers)) {
        config.tiers[tier] = routes;
        sources.tiers[tier] = layer;
      }
    }
    if (raw.agents !== undefined) {
      const agents = normalizeAgents(raw.agents, path);
      Object.assign(config.agents, agents);
    }
  };

  if (globalExists) {
    applyLayer(readYamlFile(globalPath), "global", globalPath);
  }
  if (projectExists && projectPath) {
    applyLayer(readYamlFile(projectPath), "project", projectPath);
  }

  // Validate all routes eagerly
  for (const routes of Object.values(config.tiers)) {
    for (const r of routes) {
      parseRoute(r);
    }
  }

  return {
    config,
    globalPath,
    globalExists,
    projectPath,
    projectExists,
    sources,
  };
}

export function resolveTierRoutes(config: CrewConfig, tier: string): RouteSpec[] {
  const routes = config.tiers[tier];
  if (!routes || routes.length === 0) {
    const available = Object.keys(config.tiers).join(", ");
    throw new AxiError(
      `Unknown tier "${tier}". Available tiers: ${available || "(none)"}`,
      "VALIDATION_ERROR",
      [
        "crew-axi config show",
        `crew-axi config set tier.${tier} "codex:gpt-6.2-sol:high"`,
      ],
    );
  }
  return routes.map(parseRoute);
}

export function writeConfigPatch(
  targetPath: string,
  patch: Partial<Pick<CrewConfig, "group" | "parallel" | "default_timeout">> & {
    tierUpdate?: { name: string; routes: string[] };
  },
): void {
  let current: Record<string, unknown> = {};
  if (existsSync(targetPath)) {
    current = readYamlFile(targetPath) as Record<string, unknown>;
  }
  if (patch.group !== undefined) current.group = patch.group;
  if (patch.parallel !== undefined) current.parallel = patch.parallel;
  if (patch.default_timeout !== undefined) current.default_timeout = patch.default_timeout;
  if (patch.tierUpdate) {
    const existingTiers =
      current.tiers && typeof current.tiers === "object" && !Array.isArray(current.tiers)
        ? { ...(current.tiers as Record<string, unknown>) }
        : {};
    existingTiers[patch.tierUpdate.name] = patch.tierUpdate.routes;
    current.tiers = existingTiers;
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, stringify(current), "utf8");
}
