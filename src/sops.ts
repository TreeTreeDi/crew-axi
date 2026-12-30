import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { AxiError } from "axi-sdk-js";
import {
  findProjectConfigPath,
  getGlobalConfigPath,
  loadConfig,
  writeConfigPatch,
  type ConfigPathOptions,
} from "./config.js";
import type { JobStore } from "./store.js";
import type { SopDeliveryMode } from "./types.js";

export type { SopDeliveryMode } from "./types.js";
export const SOP_DELIVERY_MODES = ["direct", "inbox", "on_demand"] as const;

export const SOP_ID_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
export const SOP_REQUIRE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
export const JOB_SNAPSHOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const KNOWN_SOP_REQUIRES = ["screenshots", "dev_url"] as const;
export const STARTER_SOP_IDS = ["development", "bugfix", "review"] as const;

export type SopSource = "global" | "project";

export interface SopFrontmatter {
  id: string;
  name: string;
  description: string;
  requires: string[];
  delivery_mode: SopDeliveryMode;
}

export interface ParsedSop extends SopFrontmatter {
  body: string;
  markdown: string;
}

export interface SopListItem extends SopFrontmatter {
  source: SopSource;
  isDefault: boolean;
  overridden: boolean;
  path: string;
}

export interface ResolvedSop extends ParsedSop {
  source: SopSource;
  isDefault: boolean;
  overridden: boolean;
  path: string;
}

export interface SopWriteInput {
  id: string;
  name: string;
  description?: string;
  requires?: unknown;
  delivery_mode?: unknown;
  body?: string;
  scope?: SopSource;
}

export interface SopPathOptions extends ConfigPathOptions {
  globalSopsDir?: string;
  projectSopsDir?: string;
}

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/;

const STARTER_FIELDS: Record<(typeof STARTER_SOP_IDS)[number], Omit<SopFrontmatter, "id"> & { body: string }> = {
  development: {
    name: "Development",
    description:
      "Implement a user-visible change end to end, with screenshots and a live preview URL.",
    requires: ["screenshots", "dev_url"],
    delivery_mode: "inbox",
    body: `# Development

You are implementing a product change. Ship a working slice, not a plan.

## Before you code

- Restate the user-visible outcome in one sentence.
- Identify the files, routes, and states this change will touch.
- Do not add chat, steer, spawn, or accept/revise controls in CrewAXI.app.

## While you work

- Keep \`low\` / \`med\` / \`hard\` tiers and \`tier_notes\` intact unless the task says otherwise.
- Prefer the smallest change that fully meets the request.
- Do not preserve backward compatibility unless asked.

## Done when

- Automated tests cover the new behavior.
- \`npm run typecheck\`, \`npm test\`, and \`npm run build\` pass.
- You captured screenshots of the changed UI.
- You recorded the running dev URL.
`,
  },
  bugfix: {
    name: "Bugfix",
    description:
      "Reproduce and fix a defect, proving the fix with screenshots and a live preview URL.",
    requires: ["screenshots", "dev_url"],
    delivery_mode: "inbox",
    body: `# Bugfix

You are fixing a defect. Reproduce it, patch the cause, and prove the fix.

## Before you code

- Write the failing behavior and the expected behavior in one sentence each.
- Find the smallest reproduction (route, fixture, or command).
- Do not add unrelated refactors, compatibility shims, or new controls.

## While you work

- Fix the cause, not the symptom.
- Add or update a regression test that would have caught this bug.
- Keep CrewAXI.app observe + config + cancel. Do not add chat or spawn UI.

## Done when

- The reproduction no longer fails.
- Regression coverage is in place.
- \`npm run typecheck\`, \`npm test\`, and \`npm run build\` pass.
- You captured screenshots of the fixed UI (and the broken path if it still exists as a control).
- You recorded the running dev URL.
`,
  },
  review: {
    name: "Review",
    description: "Read-only review of a change. No screenshots or live URL required.",
    requires: [],
    delivery_mode: "direct",
    body: `# Review

You are reviewing a change. Do not edit files unless the prompt explicitly asks for a patch.

## What to look for

- Correctness against the stated request, including edge states.
- Tests that actually cover the new behavior.
- Scope creep, leftover debug code, and accidental UI or CLI controls.

## How to report

- Lead with the verdict: approve, request changes, or block.
- Cite files and symbols, not vibes.
- Separate must-fix from nice-to-have.

## Constraints

- This SOP has no delivery artifacts (\`requires: []\`).
- Do not spawn nested \`crew-axi\` jobs.
`,
  },
};

export function assertSopId(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AxiError("SOP id is required", "VALIDATION_ERROR");
  }
  const id = raw.trim().toLowerCase();
  if (!id) {
    throw new AxiError("SOP id cannot be empty", "VALIDATION_ERROR");
  }
  if (
    id.includes("..") ||
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("\0") ||
    id.endsWith(".md")
  ) {
    throw new AxiError(
      `Invalid SOP id "${raw}": path separators, "..", and extensions are not allowed`,
      "VALIDATION_ERROR",
      ['Use a slug such as "development" or "bugfix"'],
    );
  }
  if (!SOP_ID_PATTERN.test(id)) {
    throw new AxiError(
      `Invalid SOP id "${raw}": expected a lowercase slug (letters, digits, hyphen)`,
      "VALIDATION_ERROR",
      ['Example: "development"'],
    );
  }
  return id;
}

export function assertJobSnapshotId(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AxiError("Job id is required", "VALIDATION_ERROR");
  }
  const id = raw.trim();
  if (!JOB_SNAPSHOT_ID_PATTERN.test(id) || id.includes("..") || id.includes("/") || id.includes("\\")) {
    throw new AxiError(
      `Invalid job id "${raw}" for SOP snapshot`,
      "VALIDATION_ERROR",
    );
  }
  return id;
}

export function assertSopRequire(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AxiError("SOP require item must be a string", "VALIDATION_ERROR");
  }
  const item = raw.trim().toLowerCase();
  if (!SOP_REQUIRE_PATTERN.test(item)) {
    throw new AxiError(
      `Invalid SOP require "${raw}": expected a lowercase slug (letters, digits, underscore)`,
      "VALIDATION_ERROR",
      ['Known requires: "screenshots", "dev_url"'],
    );
  }
  return item;
}

export function normalizeRequires(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new AxiError(
      'SOP "requires" must be an array of strings',
      "VALIDATION_ERROR",
      ['Example: ["screenshots", "dev_url"]'],
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const req = assertSopRequire(item);
    if (!seen.has(req)) {
      seen.add(req);
      out.push(req);
    }
  }
  return out;
}

/**
 * Fallback when a custom SOP file omits `delivery_mode`:
 * `direct` if `requires` is empty (review-like), otherwise `inbox`.
 */
export function inferDeliveryMode(requires: string[]): SopDeliveryMode {
  return requires.length === 0 ? "direct" : "inbox";
}

export function parseDeliveryMode(raw: unknown, requires: string[]): SopDeliveryMode {
  if (raw == null || raw === "") {
    return inferDeliveryMode(requires);
  }
  if (typeof raw !== "string") {
    throw new AxiError(
      'SOP "delivery_mode" must be "direct", "inbox", or "on_demand"',
      "VALIDATION_ERROR",
    );
  }
  const mode = raw.trim().toLowerCase();
  if (mode === "direct" || mode === "inbox" || mode === "on_demand") {
    return mode;
  }
  throw new AxiError(
    `Invalid delivery_mode "${raw}": expected direct, inbox, or on_demand`,
    "VALIDATION_ERROR",
  );
}

export function parseSopScope(raw: unknown, fallback: SopSource = "global"): SopSource {
  if (raw == null || raw === "") return fallback;
  if (raw === "global" || raw === "project") return raw;
  throw new AxiError(
    `Invalid SOP scope "${String(raw)}": expected "global" or "project"`,
    "VALIDATION_ERROR",
  );
}

export function getGlobalSopsDir(options?: SopPathOptions): string {
  if (options?.globalSopsDir) return resolve(options.globalSopsDir);
  return join(dirname(getGlobalConfigPath(options)), "sops");
}

export function findProjectSopsDir(startDir?: string): string | undefined {
  const start = resolve(startDir ?? process.cwd());
  const yamlPath = findProjectConfigPath(start);
  if (yamlPath) {
    return join(dirname(yamlPath), ".crew-axi", "sops");
  }
  let current = start;
  while (true) {
    const candidate = join(current, ".crew-axi", "sops");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export function resolveProjectSopsDir(options?: SopPathOptions): string {
  if (options?.projectSopsDir) return resolve(options.projectSopsDir);
  return findProjectSopsDir(options?.cwd) ?? join(resolve(options?.cwd ?? process.cwd()), ".crew-axi", "sops");
}

function assertInsideDir(root: string, candidate: string): string {
  const resolvedRoot = resolve(root);
  const resolved = resolve(candidate);
  const rel = relative(resolvedRoot, resolved);
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    rel.split(sep).includes("..")
  ) {
    throw new AxiError("Refusing path outside the SOP directory", "VALIDATION_ERROR");
  }
  return resolved;
}

export function sopFilePath(dir: string, id: string): string {
  const safeId = assertSopId(id);
  return assertInsideDir(dir, join(dir, `${safeId}.md`));
}

export function serializeSopMarkdown(input: {
  id: string;
  name: string;
  description: string;
  requires: string[];
  delivery_mode?: SopDeliveryMode;
  body: string;
}): string {
  const id = assertSopId(input.id);
  const name = input.name.trim();
  if (!name) {
    throw new AxiError("SOP name cannot be empty", "VALIDATION_ERROR");
  }
  const description = input.description.trim();
  const requires = normalizeRequires(input.requires);
  const delivery_mode = parseDeliveryMode(input.delivery_mode, requires);
  const frontmatter = stringifyYaml(
    { id, name, description, requires, delivery_mode },
    { lineWidth: 0 },
  ).trimEnd();
  const body = input.body.replace(/^\uFEFF/, "").replace(/^\n+/, "").replace(/\s+$/, "");
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

export function parseSopMarkdown(markdown: string, expectedId?: string): ParsedSop {
  if (typeof markdown !== "string" || !markdown.trim()) {
    throw new AxiError("SOP markdown cannot be empty", "VALIDATION_ERROR");
  }
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) {
    throw new AxiError(
      "SOP markdown must start with YAML frontmatter delimited by ---",
      "VALIDATION_ERROR",
    );
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1]);
  } catch {
    throw new AxiError("SOP frontmatter is not valid YAML", "VALIDATION_ERROR");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AxiError("SOP frontmatter must be a YAML mapping", "VALIDATION_ERROR");
  }
  const raw = parsed as Record<string, unknown>;
  const id = assertSopId(raw.id ?? expectedId);
  if (expectedId && id !== assertSopId(expectedId)) {
    throw new AxiError(
      `SOP frontmatter id "${id}" does not match file id "${expectedId}"`,
      "VALIDATION_ERROR",
    );
  }
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) {
    throw new AxiError(`SOP "${id}" is missing a name`, "VALIDATION_ERROR");
  }
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const requires = normalizeRequires(raw.requires ?? []);
  const delivery_mode = parseDeliveryMode(raw.delivery_mode, requires);
  const body = markdown.slice(match[0].length).replace(/^\n+/, "");
  const canonical = serializeSopMarkdown({ id, name, description, requires, delivery_mode, body });
  return { id, name, description, requires, delivery_mode, body, markdown: canonical };
}

function listMarkdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md") && !name.startsWith("."))
    .sort();
}

function readSopFile(dir: string, fileName: string): ParsedSop | undefined {
  const idFromName = fileName.slice(0, -3);
  try {
    assertSopId(idFromName);
  } catch {
    return undefined;
  }
  const filePath = sopFilePath(dir, idFromName);
  if (!existsSync(filePath)) return undefined;
  try {
    const raw = readFileSync(filePath, "utf8");
    return parseSopMarkdown(raw, idFromName);
  } catch {
    return undefined;
  }
}

export function ensureStarterSops(options?: SopPathOptions): string[] {
  const dir = getGlobalSopsDir(options);
  const existed = existsSync(dir);
  mkdirSync(dir, { recursive: true });
  if (existed) return [];
  const written: string[] = [];
  for (const id of STARTER_SOP_IDS) {
    const path = sopFilePath(dir, id);
    if (existsSync(path)) continue;
    const fields = STARTER_FIELDS[id];
    writeFileSync(
      path,
      serializeSopMarkdown({ id, ...fields }),
      "utf8",
    );
    written.push(id);
  }
  return written;
}

function resolvedDefaultSop(options?: SopPathOptions): string | undefined {
  const loaded = loadConfig(options);
  const raw = loaded.config.default_sop;
  if (!raw) return undefined;
  try {
    return assertSopId(raw);
  } catch {
    return undefined;
  }
}

export function listSops(options?: SopPathOptions): SopListItem[] {
  ensureStarterSops(options);
  const defaultId = resolvedDefaultSop(options);
  const globalDir = getGlobalSopsDir(options);
  const projectDir = findProjectSopsDir(options?.cwd);
  const globalById = new Map<string, { sop: ParsedSop; path: string }>();
  const projectById = new Map<string, { sop: ParsedSop; path: string }>();

  for (const file of listMarkdownFiles(globalDir)) {
    const sop = readSopFile(globalDir, file);
    if (!sop) continue;
    globalById.set(sop.id, { sop, path: sopFilePath(globalDir, sop.id) });
  }
  if (projectDir && existsSync(projectDir)) {
    for (const file of listMarkdownFiles(projectDir)) {
      const sop = readSopFile(projectDir, file);
      if (!sop) continue;
      projectById.set(sop.id, { sop, path: sopFilePath(projectDir, sop.id) });
    }
  }

  const ids = new Set([...globalById.keys(), ...projectById.keys()]);
  const items: SopListItem[] = [];
  for (const id of ids) {
    const project = projectById.get(id);
    const global = globalById.get(id);
    const chosen = project ?? global;
    if (!chosen) continue;
    items.push({
      id: chosen.sop.id,
      name: chosen.sop.name,
      description: chosen.sop.description,
      requires: chosen.sop.requires,
      delivery_mode: chosen.sop.delivery_mode,
      source: project ? "project" : "global",
      isDefault: defaultId === id,
      overridden: Boolean(project && global),
      path: chosen.path,
    });
  }
  return items.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export function getSop(
  id: string,
  options?: SopPathOptions & { scope?: SopSource },
): ResolvedSop {
  ensureStarterSops(options);
  const safeId = assertSopId(id);
  const defaultId = resolvedDefaultSop(options);
  const globalDir = getGlobalSopsDir(options);
  const projectDir = findProjectSopsDir(options?.cwd);
  const globalPath = sopFilePath(globalDir, safeId);
  const projectPath = projectDir ? sopFilePath(projectDir, safeId) : undefined;
  const globalExists = existsSync(globalPath);
  const projectExists = Boolean(projectPath && existsSync(projectPath));

  const want = options?.scope;
  let source: SopSource;
  let path: string;
  if (want === "global") {
    if (!globalExists) {
      throw new AxiError(`SOP "${safeId}" not found in global SOPs`, "NOT_FOUND");
    }
    source = "global";
    path = globalPath;
  } else if (want === "project") {
    if (!projectExists || !projectPath) {
      throw new AxiError(`SOP "${safeId}" not found in project SOPs`, "NOT_FOUND");
    }
    source = "project";
    path = projectPath;
  } else if (projectExists && projectPath) {
    source = "project";
    path = projectPath;
  } else if (globalExists) {
    source = "global";
    path = globalPath;
  } else {
    throw new AxiError(`SOP "${safeId}" not found`, "NOT_FOUND");
  }

  const parsed = parseSopMarkdown(readFileSync(path, "utf8"), safeId);
  return {
    ...parsed,
    source,
    isDefault: defaultId === safeId,
    overridden: globalExists && projectExists,
    path,
  };
}

function writeSopToDir(dir: string, input: SopWriteInput): ResolvedSop {
  const id = assertSopId(input.id);
  const name = input.name.trim();
  if (!name) {
    throw new AxiError("SOP name cannot be empty", "VALIDATION_ERROR");
  }
  const requires = normalizeRequires(input.requires ?? []);
  const markdown = serializeSopMarkdown({
    id,
    name,
    description: (input.description ?? "").trim(),
    requires,
    delivery_mode: parseDeliveryMode(input.delivery_mode, requires),
    body: input.body ?? "",
  });
  mkdirSync(dir, { recursive: true });
  const path = sopFilePath(dir, id);
  writeFileSync(path, markdown, "utf8");
  const parsed = parseSopMarkdown(markdown, id);
  return {
    ...parsed,
    source: "global",
    isDefault: false,
    overridden: false,
    path,
  };
}

export function createSop(input: SopWriteInput, options?: SopPathOptions): ResolvedSop {
  ensureStarterSops(options);
  const id = assertSopId(input.id);
  const scope = parseSopScope(input.scope, "global");
  const dir = scope === "project" ? resolveProjectSopsDir(options) : getGlobalSopsDir(options);
  const path = sopFilePath(dir, id);
  if (existsSync(path)) {
    throw new AxiError(`SOP "${id}" already exists in ${scope} SOPs`, "CONFLICT");
  }
  writeSopToDir(dir, { ...input, id });
  return getSop(id, { ...options, scope });
}

export function updateSop(input: SopWriteInput, options?: SopPathOptions): ResolvedSop {
  const id = assertSopId(input.id);
  const existing = getSop(id, options);
  const scope = parseSopScope(input.scope, existing.source);
  const dir = scope === "project" ? resolveProjectSopsDir(options) : getGlobalSopsDir(options);
  writeSopToDir(dir, {
    id,
    name: input.name,
    description: input.description ?? existing.description,
    requires: input.requires ?? existing.requires,
    delivery_mode: input.delivery_mode ?? existing.delivery_mode,
    body: input.body ?? existing.body,
    scope,
  });
  return getSop(id, { ...options, scope });
}

export function duplicateSop(
  id: string,
  options?: SopPathOptions & { newId?: string; scope?: SopSource },
): ResolvedSop {
  const source = getSop(id, options);
  const scope = parseSopScope(options?.scope, source.source);
  const base = options?.newId ? assertSopId(options.newId) : `${source.id}-copy`;
  let nextId = base;
  let n = 2;
  const dir = scope === "project" ? resolveProjectSopsDir(options) : getGlobalSopsDir(options);
  while (existsSync(sopFilePath(dir, nextId))) {
    nextId = `${base}-${n}`;
    n += 1;
    if (n > 50) {
      throw new AxiError(`Could not allocate a unique id for duplicate of "${id}"`, "VALIDATION_ERROR");
    }
  }
  return createSop(
    {
      id: nextId,
      name: source.name,
      description: source.description,
      requires: source.requires,
      delivery_mode: source.delivery_mode,
      body: source.body,
      scope,
    },
    options,
  );
}

export function deleteSop(
  id: string,
  options?: SopPathOptions & { scope?: SopSource },
): { id: string; source: SopSource; path: string; clearedDefault: boolean } {
  const safeId = assertSopId(id);
  const existing = getSop(safeId, options);
  const scope = parseSopScope(options?.scope, existing.source);
  const dir = scope === "project" ? resolveProjectSopsDir(options) : getGlobalSopsDir(options);
  const path = sopFilePath(dir, safeId);
  if (!existsSync(path)) {
    throw new AxiError(`SOP "${safeId}" not found in ${scope} SOPs`, "NOT_FOUND");
  }
  unlinkSync(path);
  let clearedDefault = false;
  const defaultId = resolvedDefaultSop(options);
  if (defaultId === safeId) {
    const remaining = listSops(options);
    if (!remaining.some((item) => item.id === safeId)) {
      setDefaultSop(null, options);
      clearedDefault = true;
    }
  }
  return { id: safeId, source: scope, path, clearedDefault };
}

export function setDefaultSop(id: string | null, options?: SopPathOptions): { default_sop?: string } {
  const targetPath = getGlobalConfigPath(options);
  if (id == null || id === "") {
    writeConfigPatch(targetPath, { default_sop: "" });
    return {};
  }
  const safeId = assertSopId(id);
  getSop(safeId, options);
  writeConfigPatch(targetPath, { default_sop: safeId });
  return { default_sop: safeId };
}

export function getJobSopSnapshotPath(rootId: string, store: JobStore): string {
  const id = assertJobSnapshotId(rootId);
  const path = join(store.jobsDir, `${id}.sop.md`);
  return assertInsideDir(store.jobsDir, path);
}

export function writeJobSopSnapshot(rootId: string, markdown: string, store: JobStore): string {
  if (typeof markdown !== "string" || !markdown.trim()) {
    throw new AxiError("SOP snapshot markdown cannot be empty", "VALIDATION_ERROR");
  }
  store.ensureDirs();
  const path = getJobSopSnapshotPath(rootId, store);
  writeFileSync(path, markdown, "utf8");
  return path;
}

export function readJobSopSnapshot(rootId: string, store: JobStore): string | undefined {
  const path = getJobSopSnapshotPath(rootId, store);
  if (!existsSync(path)) return undefined;
  return readFileSync(path, "utf8");
}

export function snapshotResolvedSop(
  sopId: string,
  rootId: string,
  store: JobStore,
  options?: SopPathOptions,
): { path: string; sop: ResolvedSop } {
  const sop = getSop(sopId, options);
  const path = writeJobSopSnapshot(rootId, sop.markdown, store);
  return { path, sop };
}

/**
 * Freeze the resolved SOP onto a job at spawn time.
 * When `deliveryMode` is passed (spawn `--delivery-mode`), the snapshot
 * markdown and returned `sop.delivery_mode` use that override so later
 * slices read one resolved value from `jobs/<root_id>.sop.md`.
 */
export function snapshotSopForJob(
  sopId: string,
  rootId: string,
  store: JobStore,
  options?: SopPathOptions & { deliveryMode?: SopDeliveryMode },
): { path: string; sop: ResolvedSop } {
  const sop = getSop(sopId, options);
  const deliveryMode = options?.deliveryMode ?? sop.delivery_mode;
  if (deliveryMode === sop.delivery_mode) {
    const path = writeJobSopSnapshot(rootId, sop.markdown, store);
    return { path, sop };
  }
  const markdown = serializeSopMarkdown({
    id: sop.id,
    name: sop.name,
    description: sop.description,
    requires: sop.requires,
    delivery_mode: deliveryMode,
    body: sop.body,
  });
  const path = writeJobSopSnapshot(rootId, markdown, store);
  return { path, sop: { ...sop, delivery_mode: deliveryMode, markdown } };
}
