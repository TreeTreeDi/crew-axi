import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { AxiError } from "axi-sdk-js";
import type {
  CrewConfig,
  LoadedConfig,
  MulticaConfig,
  RouteObjectInput,
  RouteSpec,
} from "./types.js";

export const DEFAULT_DEV_TTL_MINUTES = 60;

export const DEFAULT_CONFIG: CrewConfig = {
  group: "crew-axi",
  parallel: 4,
  default_timeout: 900,
  dev_ttl_minutes: DEFAULT_DEV_TTL_MINUTES,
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
  dev_ttl_minutes?: unknown;
  default_sop?: unknown;
  tiers?: unknown;
  groups?: unknown;
  tier_notes?: unknown;
  agents?: unknown;
  multica?: unknown;
}

const MULTICA_OPTIONAL_KEYS = [
  "cli_bin",
  "server_url",
  "workspace",
  "default_project",
  "default_agent",
  "issue_template",
] as const;

type MulticaOptionalKey = (typeof MULTICA_OPTIONAL_KEYS)[number];

export const DEFAULT_MULTICA: MulticaConfig = { enabled: false };

export function isMulticaEnabled(
  config?: { multica?: MulticaConfig; enabled?: boolean } | null,
): boolean {
  if (!config) return false;
  if (config.multica) return config.multica.enabled === true;
  return config.enabled === true;
}

function optionalMulticaString(raw: unknown, key: string, filePath: string): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "string") {
    throw new AxiError(
      `Invalid multica.${key} in ${filePath}: expected a string`,
      "VALIDATION_ERROR",
    );
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeMultica(raw: unknown, filePath = "config"): MulticaConfig {
  if (raw == null) return { enabled: false };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AxiError(
      `Invalid "multica" in ${filePath}: expected a mapping`,
      "VALIDATION_ERROR",
      ["Example:\nmultica:\n  enabled: false\n  server_url: https://api.multica.ai"],
    );
  }
  const obj = raw as Record<string, unknown>;
  const out: MulticaConfig = {
    enabled: obj.enabled === true,
  };
  for (const key of MULTICA_OPTIONAL_KEYS) {
    if (!(key in obj)) continue;
    const value = optionalMulticaString(obj[key], key, filePath);
    if (value) out[key] = value;
  }
  return out;
}

export function compactMultica(cfg: MulticaConfig): MulticaConfig {
  const out: MulticaConfig = { enabled: cfg.enabled === true };
  for (const key of MULTICA_OPTIONAL_KEYS) {
    const value = cfg[key]?.trim();
    if (value) out[key] = value;
  }
  return out;
}

export function mergeMultica(
  base: MulticaConfig | undefined,
  overlay: unknown,
  filePath = "config",
): MulticaConfig {
  if (overlay == null) return base ? compactMultica(base) : { enabled: false };
  if (typeof overlay !== "object" || Array.isArray(overlay)) {
    throw new AxiError(
      `Invalid "multica" in ${filePath}: expected a mapping`,
      "VALIDATION_ERROR",
    );
  }
  const obj = overlay as Record<string, unknown>;
  const next: MulticaConfig = {
    enabled: "enabled" in obj ? obj.enabled === true : base?.enabled === true,
  };
  for (const key of MULTICA_OPTIONAL_KEYS) {
    if (key in obj) {
      const value = optionalMulticaString(obj[key], key, filePath);
      if (value) next[key] = value;
    } else if (base?.[key]) {
      next[key] = base[key];
    }
  }
  return compactMultica(next);
}

function normalizeDevTtlMinutes(raw: unknown, filePath?: string): number | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    const where = filePath ? ` in ${filePath}` : "";
    throw new AxiError(
      `Invalid "dev_ttl_minutes"${where}: expected a positive integer (minutes)`,
      "VALIDATION_ERROR",
      ["Example: dev_ttl_minutes: 60"],
    );
  }
  return raw;
}

function normalizeDefaultSop(raw: unknown): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "string") {
    throw new AxiError(
      'Invalid "default_sop": expected a string slug',
      "VALIDATION_ERROR",
    );
  }
  const id = raw.trim().toLowerCase();
  if (!id) return undefined;
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(id) || id.includes("..")) {
    throw new AxiError(
      `Invalid default_sop "${raw}": expected a lowercase slug`,
      "VALIDATION_ERROR",
      ['Example: default_sop: "development"'],
    );
  }
  return id;
}

function normalizeTierNotes(raw: unknown): Record<string, string> {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [tier, note] of Object.entries(raw as Record<string, unknown>)) {
    const key = tier.trim();
    if (key && typeof note === "string") {
      const trimmed = note.trim();
      if (trimmed) out[key] = trimmed;
    }
  }
  return out;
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
      const items = parseRouteListString(value).map((item) => parseRoute(item).raw);
      if (items.length > 0) result[tier] = items;
    } else if (Array.isArray(value)) {
      const items: string[] = [];
      for (const entry of value) {
        if (typeof entry === "string") {
          const trimmed = entry.trim();
          if (trimmed.length > 0) {
            items.push(parseRoute(trimmed).raw);
          }
        } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          items.push(parseRoute(entry as RouteObjectInput).raw);
        } else {
          throw new AxiError(
            `Invalid route entry in tier "${tier}" (${filePath}): expected route string or object`,
            "VALIDATION_ERROR",
            [
              'String syntax: "grok-build:grok-4.6?fast=true"',
              'Object syntax: { agent: "grok-build", model: "grok-4.6", options: { fast: true } }',
            ],
          );
        }
      }
      if (items.length > 0) result[tier] = items;
    } else {
      throw new AxiError(
        `Invalid routes for tier "${tier}" in ${filePath}: expected list of route strings or objects`,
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

const ALLOWED_ROUTE_OBJECT_KEYS = new Set(["agent", "model", "effort", "options"]);

export function formatRoute(spec: Omit<RouteSpec, "raw">): string {
  let base = spec.agent;
  if (spec.model) {
    base += `:${spec.model}`;
    if (spec.effort) {
      base += `:${spec.effort}`;
    }
  } else if (spec.effort) {
    base += `::${spec.effort}`;
  }

  const entries = spec.options ? Object.entries(spec.options) : [];
  if (entries.length === 0) {
    return base;
  }
  const query = entries.map(([k, v]) => `${k}=${v}`).join("&");
  return `${base}?${query}`;
}

function parseQueryOptions(queryPart: string, rawRoute: string): Record<string, string> {
  if (!queryPart) {
    throw new AxiError(
      `Invalid route "${rawRoute}": empty query string after "?"`,
      "VALIDATION_ERROR",
      ["Example: grok-build:grok-4.6?fast=true&reasoning_effort=low"],
    );
  }
  const options: Record<string, string> = {};
  const pairs = queryPart.split("&");
  for (const pair of pairs) {
    if (!pair) {
      throw new AxiError(
        `Invalid route "${rawRoute}": empty option pair in query string`,
        "VALIDATION_ERROR",
        ["Example: grok-build:grok-4.6?fast=true&reasoning_effort=low"],
      );
    }
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) {
      throw new AxiError(
        `Invalid option "${pair}" in route "${rawRoute}": expected key=value`,
        "VALIDATION_ERROR",
        ["Example: grok-build:grok-4.6?fast=true&reasoning_effort=low"],
      );
    }
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (!key || !val) {
      throw new AxiError(
        `Invalid option "${pair}" in route "${rawRoute}": key and value must be non-empty`,
        "VALIDATION_ERROR",
        ["Example: grok-build:grok-4.6?fast=true&reasoning_effort=low"],
      );
    }
    options[key] = val;
  }
  return options;
}

function parseRouteObject(input: RouteObjectInput): RouteSpec {
  const record = input as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_ROUTE_OBJECT_KEYS.has(key)) {
      throw new AxiError(
        `Unknown route property "${key}". Allowed properties: agent, model, effort, options`,
        "VALIDATION_ERROR",
        ['Example: { agent: "grok-build", model: "grok-4.6", options: { fast: true } }'],
      );
    }
  }

  if (typeof record.agent !== "string" || !record.agent.trim()) {
    throw new AxiError(
      'Invalid route object: "agent" must be a non-empty string',
      "VALIDATION_ERROR",
      ['Example: { agent: "grok-build", model: "grok-4.6", options: { fast: true } }'],
    );
  }
  const agent = record.agent.trim();

  let model: string | undefined;
  if (record.model !== undefined && record.model !== null) {
    if (typeof record.model !== "string" || !record.model.trim()) {
      throw new AxiError(
        `Invalid route object for "${agent}": "model" must be a non-empty string`,
        "VALIDATION_ERROR",
      );
    }
    model = record.model.trim();
  }

  let effort: string | undefined;
  if (record.effort !== undefined && record.effort !== null) {
    if (typeof record.effort !== "string" || !record.effort.trim()) {
      throw new AxiError(
        `Invalid route object for "${agent}": "effort" must be a non-empty string`,
        "VALIDATION_ERROR",
      );
    }
    effort = record.effort.trim();
  }

  let options: Record<string, string> | undefined;
  if (record.options !== undefined && record.options !== null) {
    if (typeof record.options !== "object" || Array.isArray(record.options)) {
      throw new AxiError(
        `Invalid route object for "${agent}": "options" must be a key-value mapping`,
        "VALIDATION_ERROR",
      );
    }
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(record.options as Record<string, unknown>)) {
      const key = k.trim();
      if (!key) {
        throw new AxiError(
          `Invalid route object for "${agent}": option key cannot be empty`,
          "VALIDATION_ERROR",
        );
      }
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
        throw new AxiError(
          `Invalid option "${key}" for "${agent}": value must be string, number, or boolean`,
          "VALIDATION_ERROR",
        );
      }
      const val = String(v).trim();
      if (!val) {
        throw new AxiError(
          `Invalid option "${key}" for "${agent}": value cannot be empty`,
          "VALIDATION_ERROR",
        );
      }
      normalized[key] = val;
    }
    if (Object.keys(normalized).length > 0) {
      options = normalized;
    }
  }

  const baseSpec: Omit<RouteSpec, "raw"> = { agent };
  if (model) baseSpec.model = model;
  if (effort) baseSpec.effort = effort;
  if (options) baseSpec.options = options;

  return {
    raw: formatRoute(baseSpec),
    ...baseSpec,
  };
}

export function parseRoute(route: string | RouteObjectInput): RouteSpec {
  if (typeof route !== "string") {
    if (route && typeof route === "object" && !Array.isArray(route)) {
      return parseRouteObject(route);
    }
    throw new AxiError("Route must be a string or route object", "VALIDATION_ERROR", [
      "Use format <agent>[:<model>[:<effort>]][?k=v&k2=v2]",
    ]);
  }

  const trimmed = route.trim();
  if (!trimmed) {
    throw new AxiError("Route string cannot be empty", "VALIDATION_ERROR", [
      "Use format <agent>[:<model>[:<effort>]][?k=v&k2=v2], e.g. codex:gpt-6.2-sol:high",
    ]);
  }

  const qIdx = trimmed.indexOf("?");
  const basePart = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx).trim();
  const queryPart = qIdx === -1 ? undefined : trimmed.slice(qIdx + 1).trim();

  const parts = basePart.split(":").map((p) => p.trim());
  if (parts.length > 3 || !parts[0]) {
    throw new AxiError(
      `Invalid route "${route}": expected <agent>[:<model>[:<effort>]][?k=v&k2=v2]`,
      "VALIDATION_ERROR",
      [
        "Examples: codex, grok-build:grok-4.6?fast=true, codex:gpt-6.2-sol:high",
      ],
    );
  }
  const [agent, model, effort] = parts;
  const options =
    queryPart !== undefined ? parseQueryOptions(queryPart, trimmed) : undefined;

  const baseSpec: Omit<RouteSpec, "raw"> = { agent };
  if (model) baseSpec.model = model;
  if (effort) baseSpec.effort = effort;
  if (options) baseSpec.options = options;

  return {
    raw: formatRoute(baseSpec),
    ...baseSpec,
  };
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
    dev_ttl_minutes: DEFAULT_CONFIG.dev_ttl_minutes,
    tiers: { ...DEFAULT_CONFIG.tiers },
    groups: {},
    tier_notes: {},
    agents: { ...DEFAULT_CONFIG.agents },
  };

  const sources: LoadedConfig["sources"] = {
    group: "default",
    parallel: "default",
    default_timeout: "default",
    dev_ttl_minutes: "default",
    default_sop: "default",
    multica: "default",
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
    if (raw.dev_ttl_minutes !== undefined) {
      const ttl = normalizeDevTtlMinutes(raw.dev_ttl_minutes, path);
      if (ttl !== undefined) {
        config.dev_ttl_minutes = ttl;
        sources.dev_ttl_minutes = layer;
      }
    }
    if (raw.default_sop !== undefined) {
      const sopId = normalizeDefaultSop(raw.default_sop);
      if (sopId) {
        config.default_sop = sopId;
        sources.default_sop = layer;
      } else {
        delete config.default_sop;
        sources.default_sop = layer;
      }
    }
    if (raw.tiers !== undefined) {
      const tiers = normalizeTiers(raw.tiers, path);
      for (const [tier, routes] of Object.entries(tiers)) {
        config.tiers[tier] = routes;
        sources.tiers[tier] = layer;
      }
    }
    if (raw.groups !== undefined) {
      const groups = normalizeTiers(raw.groups, path);
      config.groups = config.groups ?? {};
      for (const [groupName, routes] of Object.entries(groups)) {
        config.groups[groupName] = routes;
      }
    }
    if (raw.tier_notes !== undefined) {
      const notes = normalizeTierNotes(raw.tier_notes);
      config.tier_notes = { ...config.tier_notes, ...notes };
    }
    if (raw.agents !== undefined) {
      const agents = normalizeAgents(raw.agents, path);
      Object.assign(config.agents, agents);
    }
    if (raw.multica !== undefined) {
      config.multica = mergeMultica(config.multica, raw.multica, path);
      sources.multica = layer;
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

export function inferVendor(route: RouteSpec): string {
  const hay = `${route.agent} ${route.model ?? ""}`.toLowerCase();
  if (/(?:^|[\s:/_-])(codex|openai|gpt-|o[134](?:$|[\s:/_-]))/.test(hay)) return "openai";
  if (/(?:^|[\s:/_-])(claude|anthropic|sonnet|opus|haiku)/.test(hay)) return "anthropic";
  if (/(?:^|[\s:/_-])(antigravity|gemini|google|agy)/.test(hay)) return "google";
  if (/(?:^|[\s:/_-])(grok|xai)/.test(hay)) return "xai";
  if (/(?:^|[\s:/_-])deepseek/.test(hay)) return "deepseek";
  return route.agent.toLowerCase();
}

function filterRoutesByVendor(
  routes: RouteSpec[],
  excludeVendors?: string[],
): RouteSpec[] {
  if (!excludeVendors || excludeVendors.length === 0) return routes;
  const banned = new Set(
    excludeVendors.map((v) => v.trim().toLowerCase()).filter(Boolean),
  );
  if (banned.size === 0) return routes;
  return routes.filter((r) => {
    const vendor = inferVendor(r);
    return !banned.has(vendor) && !banned.has(r.agent.toLowerCase());
  });
}

export function resolveTierRoutes(
  config: CrewConfig,
  tier: string,
  excludeVendors?: string[],
): RouteSpec[] {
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
  const parsed = routes.map(parseRoute);
  const filtered = filterRoutesByVendor(parsed, excludeVendors);
  if (filtered.length === 0) {
    const allVendors = [...new Set(parsed.map(inferVendor))].join(", ");
    throw new AxiError(
      `No routes left in tier "${tier}" after excluding vendors [${(excludeVendors ?? []).join(", ")}] (tier vendors: ${allVendors})`,
      "VALIDATION_ERROR",
      ["crew-axi config show"],
    );
  }
  return filtered;
}

export function resolveGroupRoutes(
  config: CrewConfig,
  groupName: string,
  excludeVendors?: string[],
): RouteSpec[] {
  const groups = config.groups ?? {};
  const routes = groups[groupName];
  if (!routes || routes.length === 0) {
    const available = Object.keys(groups).join(", ");
    throw new AxiError(
      `Unknown multi-model group "${groupName}". Available groups: ${available || "(none)"}`,
      "VALIDATION_ERROR",
      [
        "crew-axi config show",
        `crew-axi config set group.${groupName} "codex:gpt-5.4, grok-build:grok-4.6?fast=true"`,
      ],
    );
  }
  const parsed = routes.map(parseRoute);
  const filtered = filterRoutesByVendor(parsed, excludeVendors);
  if (filtered.length === 0) {
    throw new AxiError(
      `No routes left in group "${groupName}" after excluding vendors [${(excludeVendors ?? []).join(", ")}]`,
      "VALIDATION_ERROR",
    );
  }
  return filtered;
}

export function writeConfigPatch(
  targetPath: string,
  patch: Partial<Pick<CrewConfig, "group" | "parallel" | "default_timeout" | "dev_ttl_minutes" | "default_sop" | "multica">> & {
    tierUpdate?: { name: string; routes: string[] };
    groupUpdate?: { name: string; routes: string[] };
  },
): void {
  let current: Record<string, unknown> = {};
  if (existsSync(targetPath)) {
    current = readYamlFile(targetPath) as Record<string, unknown>;
  }
  if (patch.group !== undefined) current.group = patch.group;
  if (patch.parallel !== undefined) current.parallel = patch.parallel;
  if (patch.default_timeout !== undefined) current.default_timeout = patch.default_timeout;
  if (patch.dev_ttl_minutes !== undefined) current.dev_ttl_minutes = patch.dev_ttl_minutes;
  if (patch.default_sop !== undefined) {
    const sopId = normalizeDefaultSop(patch.default_sop);
    if (sopId) current.default_sop = sopId;
    else delete current.default_sop;
  }
  if (patch.multica !== undefined) {
    current.multica = compactMultica(normalizeMultica(patch.multica, targetPath));
  }
  if (patch.tierUpdate) {
    const existingTiers =
      current.tiers && typeof current.tiers === "object" && !Array.isArray(current.tiers)
        ? { ...(current.tiers as Record<string, unknown>) }
        : {};
    existingTiers[patch.tierUpdate.name] = patch.tierUpdate.routes;
    current.tiers = existingTiers;
  }
  if (patch.groupUpdate) {
    const existingGroups =
      current.groups && typeof current.groups === "object" && !Array.isArray(current.groups)
        ? { ...(current.groups as Record<string, unknown>) }
        : {};
    existingGroups[patch.groupUpdate.name] = patch.groupUpdate.routes;
    current.groups = existingGroups;
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, stringify(current), "utf8");
}

export interface FullConfigWriteInput {
  group: string;
  parallel: number;
  default_timeout: number;
  tiers: Record<string, string[]>;
  groups?: Record<string, string[]>;
  tier_notes?: Record<string, string>;
  agents?: Record<string, string>;
  default_sop?: string;
  /** When omitted, an existing `dev_ttl_minutes` value on disk is preserved. */
  dev_ttl_minutes?: number;
  /** When omitted, an existing `multica` block on disk is preserved. */
  multica?: MulticaConfig;
}

export function writeConfigFile(
  targetPath: string,
  input: FullConfigWriteInput,
): CrewConfig {
  const group = typeof input.group === "string" ? input.group.trim() : "";
  if (!group) {
    throw new AxiError("group cannot be empty", "VALIDATION_ERROR");
  }
  if (!Number.isInteger(input.parallel) || input.parallel < 0) {
    throw new AxiError(
      `Invalid parallel value "${input.parallel}": expected non-negative integer`,
      "VALIDATION_ERROR",
    );
  }
  if (!Number.isFinite(input.default_timeout) || input.default_timeout <= 0) {
    throw new AxiError(
      `Invalid default_timeout "${input.default_timeout}": expected positive seconds`,
      "VALIDATION_ERROR",
    );
  }

  const normalizedTiers: Record<string, string[]> = {};
  for (const [rawTier, routes] of Object.entries(input.tiers ?? {})) {
    const tierName = rawTier.trim();
    if (!tierName) {
      throw new AxiError("Tier name cannot be empty", "VALIDATION_ERROR");
    }
    if (!Array.isArray(routes) || routes.length === 0) {
      throw new AxiError(
        `Tier "${tierName}" must have at least one route`,
        "VALIDATION_ERROR",
      );
    }
    normalizedTiers[tierName] = routes.map((r) => parseRoute(r).raw);
  }
  if (Object.keys(normalizedTiers).length === 0) {
    throw new AxiError("At least one tier is required", "VALIDATION_ERROR");
  }

  const normalizedAgents: Record<string, string> = {};
  for (const [rawName, rawCmd] of Object.entries(input.agents ?? {})) {
    const name = rawName.trim();
    const cmd = typeof rawCmd === "string" ? rawCmd.trim() : "";
    if (name && cmd) {
      normalizedAgents[name] = cmd;
    }
  }

  const normalizedNotes = normalizeTierNotes(input.tier_notes);
  const filteredNotes: Record<string, string> = {};
  for (const [k, v] of Object.entries(normalizedNotes)) {
    if (normalizedTiers[k]) filteredNotes[k] = v;
  }

  const doc: CrewConfig = {
    group,
    parallel: input.parallel,
    default_timeout: Math.floor(input.default_timeout),
    dev_ttl_minutes: DEFAULT_DEV_TTL_MINUTES,
    tiers: normalizedTiers,
    agents: normalizedAgents,
  };
  if (Object.keys(filteredNotes).length > 0) {
    doc.tier_notes = filteredNotes;
  }
  const defaultSop = normalizeDefaultSop(input.default_sop);
  if (defaultSop) {
    doc.default_sop = defaultSop;
  }

  let existingTtl: number | undefined;
  let existingMultica: MulticaConfig | undefined;
  let existingGroups: Record<string, string[]> | undefined;
  if (existsSync(targetPath)) {
    try {
      const existing = readYamlFile(targetPath);
      existingTtl = normalizeDevTtlMinutes(existing.dev_ttl_minutes);
      if (existing.multica !== undefined) {
        existingMultica = normalizeMultica(existing.multica, targetPath);
      }
      if (existing.groups !== undefined) {
        existingGroups = normalizeTiers(existing.groups, targetPath);
      }
    } catch {
      existingTtl = undefined;
      existingMultica = undefined;
      existingGroups = undefined;
    }
  }
  if (input.groups !== undefined) {
    const normalizedGroups: Record<string, string[]> = {};
    for (const [rawGroup, routes] of Object.entries(input.groups)) {
      const groupName = rawGroup.trim();
      if (!groupName) {
        throw new AxiError("Group name cannot be empty", "VALIDATION_ERROR");
      }
      if (!Array.isArray(routes) || routes.length === 0) {
        throw new AxiError(
          `Group "${groupName}" must have at least one route`,
          "VALIDATION_ERROR",
        );
      }
      normalizedGroups[groupName] = routes.map((r) => parseRoute(r).raw);
    }
    if (Object.keys(normalizedGroups).length > 0) {
      doc.groups = normalizedGroups;
    }
  } else if (existingGroups && Object.keys(existingGroups).length > 0) {
    doc.groups = existingGroups;
  }
  const ttl =
    input.dev_ttl_minutes !== undefined
      ? normalizeDevTtlMinutes(input.dev_ttl_minutes)
      : existingTtl;
  doc.dev_ttl_minutes = ttl ?? DEFAULT_DEV_TTL_MINUTES;

  const multica =
    input.multica !== undefined
      ? compactMultica(normalizeMultica(input.multica, targetPath))
      : existingMultica
        ? compactMultica(existingMultica)
        : undefined;
  if (multica) {
    doc.multica = multica;
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, stringify(doc), "utf8");
  return doc;
}
