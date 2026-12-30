import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { AxiError } from "axi-sdk-js";
import {
  compactMultica,
  inferVendor,
  loadConfig,
  mergeMultica,
  normalizeMultica,
  parseRoute,
  writeConfigFile,
  writeConfigPatch,
  type FullConfigWriteInput,
} from "../config.js";
import { MulticaAdapter } from "../multica.js";
import { tryReconcileMulticaJobs } from "../multica-backend.js";
import type { CrewConfig, JobRecord, MulticaConfig } from "../types.js";
import {
  computeAutomationOverview,
  installSystemTrigger,
  syncAutomationRecord,
  tickAutomation,
  uninstallSystemTrigger,
} from "../automations.js";
import { acceptCommand } from "../commands/accept.js";
import { autoCommand } from "../commands/auto.js";
import { reviseCommand } from "../commands/revise.js";
import { checkAcpxUpdate, extractErrorSummary } from "../acpx-update.js";
import { findDeliveryRoot, listJobDeliveries, resolveDeliveryAsset } from "../delivery.js";
import {
  deferInboxItem,
  listInboxLive,
  requireInboxJob,
} from "../inbox.js";
import {
  getDevStatus,
  idleStopDevServerForJob,
  restartProjectDevEnv,
} from "../project-env.js";
import {
  assertSopId,
  createSop,
  deleteSop,
  duplicateSop,
  getSop,
  listSops,
  parseSopScope,
  setDefaultSop,
  updateSop,
  type ResolvedSop,
  type SopListItem,
} from "../sops.js";
import { renderMarkdownToSafeHtml } from "./markdown.js";
import { cancelCommand } from "../commands/cancel.js";
import { doctorCommand } from "../commands/doctor.js";
import { syncJobWithPueue, type AppContext } from "../commands/context.js";
import { formatDuration, truncatePrompt } from "../format.js";
import type { PueueStatusResponse } from "../pueue.js";
import { summarizeTrace } from "../trace.js";
import {
  discoverAgents,
  probeAgent,
  readUiCatalog,
  writeUiCatalog,
  type UiCatalog,
} from "./discovery.js";
import { renderConfigUiHtml } from "./page.js";

const UI_DIST_DIR = (() => {
  const candidates = [
    fileURLToPath(new URL("../web", import.meta.url)),
    fileURLToPath(new URL("../../dist/web", import.meta.url)),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return null;
})();

const MIME_TYPES: Record<string, string> = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

export interface UiServerOptions {
  port?: number;
  host?: string;
}

export interface StartedUiServer {
  server: Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}

function axiStatus(err: AxiError): number {
  if (err.code === "NOT_FOUND") return 404;
  if (err.code === "CONFLICT") return 409;
  return 400;
}

function sopListPayload(item: SopListItem) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    requires: item.requires,
    delivery_mode: item.delivery_mode,
    source: item.source,
    isDefault: item.isDefault,
    overridden: item.overridden,
  };
}

function sopDetailPayload(sop: ResolvedSop) {
  return {
    ...sopListPayload(sop),
    body: sop.body,
    markdown: sop.markdown,
    previewHtml: sop.body.trim() ? renderMarkdownToSafeHtml(sop.body) : "",
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/** SOP/delivery fields on monitor payloads. Omitted entirely for non-SOP jobs. */
function sopMonitorFields(job: JobRecord): Record<string, unknown> {
  if (!job.sop_id) return {};
  const fields: Record<string, unknown> = {
    sop_id: job.sop_id,
    sop_name: job.sop_name,
    sop_delivery_mode: job.sop_delivery_mode,
    delivery_status: job.delivery_status,
    delivery_version: job.delivery_version,
    inbox_required: job.inbox_required,
  };
  if (job.delivery_errors && job.delivery_errors.length > 0) {
    fields.delivery_errors = job.delivery_errors;
  }
  return fields;
}

function sourceMonitorFields(job: JobRecord): Record<string, unknown> {
  if (job.source !== "multica" && !job.multica_issue_id && !job.external_url) {
    return {};
  }
  const fields: Record<string, unknown> = {};
  if (job.source) fields.source = job.source;
  if (job.external_url) fields.external_url = job.external_url;
  if (job.multica_issue_id) fields.multica_issue_id = job.multica_issue_id;
  if (job.multica_issue_url) fields.multica_issue_url = job.multica_issue_url;
  return fields;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1_048_576) {
      throw new AxiError("Request body too large", "VALIDATION_ERROR");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AxiError("Expected JSON object body", "VALIDATION_ERROR");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof AxiError) throw err;
    throw new AxiError("Invalid JSON request body", "VALIDATION_ERROR");
  }
}

const SKILL_TIERS_START = "<!-- crew-axi:tiers:start -->";
const SKILL_TIERS_END = "<!-- crew-axi:tiers:end -->";

export function syncSkillTiersSection(
  config: CrewConfig,
  homeDir?: string,
): boolean {
  const home = homeDir ?? process.env.HOME ?? homedir();
  const skillPath = join(home, ".agents", "skills", "crew-axi", "SKILL.md");
  if (!existsSync(skillPath)) return false;

  const rows = Object.entries(config.tiers).map(([tier, routes]) => {
    const note = config.tier_notes?.[tier]?.trim() || "—";
    const chain = routes.map((r) => `\`${r}\``).join(" → ");
    return `| \`${tier}\` | ${note} | ${chain} |`;
  });

  const block = [
    SKILL_TIERS_START,
    "## Configured Tier Routing (synced from config.yaml)",
    "",
    "| Tier | When to Use | Fallback Chain |",
    "| --- | --- | --- |",
    ...rows,
    SKILL_TIERS_END,
  ].join("\n");

  const original = readFileSync(skillPath, "utf8");
  const startIdx = original.indexOf(SKILL_TIERS_START);
  const endIdx = original.indexOf(SKILL_TIERS_END);
  let next: string;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    next =
      original.slice(0, startIdx) +
      block +
      original.slice(endIdx + SKILL_TIERS_END.length);
  } else {
    next = original.trimEnd() + "\n\n" + block + "\n";
  }

  if (next !== original) {
    writeFileSync(skillPath, next, "utf8");
  }
  return true;
}

function parseMulticaBody(raw: unknown, fallback?: MulticaConfig): MulticaConfig {
  if (raw == null) return compactMultica(fallback ?? { enabled: false });
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AxiError('Invalid "multica": expected a mapping', "VALIDATION_ERROR");
  }
  const obj = raw as Record<string, unknown>;
  const overlay = obj.multica && typeof obj.multica === "object" && !Array.isArray(obj.multica)
    ? obj.multica
    : obj;
  return compactMultica(mergeMultica(fallback, overlay, "request"));
}

export function createConfigUiServer(ctx: AppContext): Server {
  const loadFresh = () =>
    loadConfig({
      homeDir: ctx.homeDir,
      cwd: ctx.cwd,
      globalConfigPath: ctx.loadedConfig.globalPath,
    });

  const collectHistoryModels = (): Map<string, string[]> => {
    const map = new Map<string, Set<string>>();
    const addPair = (agent?: string, model?: string) => {
      if (!agent || !model) return;
      let set = map.get(agent);
      if (!set) {
        set = new Set();
        map.set(agent, set);
      }
      set.add(model);
    };
    for (const j of ctx.store.listJobs()) {
      for (const a of j.attempts) {
        addPair(a.agent, a.model);
        if (!a.model && a.route) {
          try {
            const spec = parseRoute(a.route);
            addPair(spec.agent, spec.model);
          } catch {
            // ignore invalid route
          }
        }
      }
      if (j.used_route) {
        try {
          const spec = parseRoute(j.used_route);
          addPair(spec.agent, spec.model);
        } catch {
          // ignore invalid route
        }
      }
    }
    const out = new Map<string, string[]>();
    for (const [k, v] of map.entries()) out.set(k, Array.from(v));
    return out;
  };

  const buildStatePayload = async () => {
    const loaded = loadFresh();
    const freshCtx: AppContext = {
      ...ctx,
      loadedConfig: loaded,
      config: loaded.config,
    };
    const catalog = readUiCatalog(loaded.config, ctx.homeDir);
    const extraModelsByAgent = collectHistoryModels();
    const [doctor, agents] = await Promise.all([
      doctorCommand([], freshCtx),
      Promise.resolve(
        discoverAgents(loaded.config, {
          homeDir: ctx.homeDir,
          catalog,
          extraModelsByAgent,
        }),
      ),
    ]);

    return {
      config: loaded.config,
      sources: loaded.sources,
      globalPath: loaded.globalPath,
      globalExists: loaded.globalExists,
      projectPath: loaded.projectPath ?? join(ctx.cwd, ".crew-axi.yaml"),
      projectExists: loaded.projectExists,
      yaml: stringify(loaded.config),
      catalog,
      agents,
      doctor,
      acpxUpdate: (doctor as { acpx_update?: unknown }).acpx_update ?? null,
    };
  };

  const buildJobsPayload = async (freshCtx: AppContext) => {
    await tryReconcileMulticaJobs(freshCtx);
    let pueueStatus: PueueStatusResponse | undefined;
    let daemonState: "running" | "unreachable" = "running";
    try {
      pueueStatus = await freshCtx.pueue.status();
    } catch {
      daemonState = "unreachable";
    }

    const synced = freshCtx.store
      .listJobs()
      .map((j) => syncJobWithPueue(j, pueueStatus, freshCtx.store));

    const counts = {
      running: 0,
      queued: 0,
      done: 0,
      failed: 0,
      killed: 0,
    };
    for (const job of synced) {
      counts[job.status] = (counts[job.status] ?? 0) + 1;
    }

    const active = synced
      .filter((j) => j.status === "running" || j.status === "queued")
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const terminal = synced
      .filter((j) => j.status !== "running" && j.status !== "queued")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20);

    const jobs = [...active, ...terminal].map((j) => {
      const routeForVendor = j.used_route ?? j.pinned_route;
      let vendor: string | undefined;
      if (routeForVendor) {
        try {
          vendor = inferVendor(parseRoute(routeForVendor));
        } catch {
          vendor = undefined;
        }
      }
      const groupName = j.tier.startsWith("group:") ? j.tier.slice(6) : undefined;
      return {
        id: j.id,
        tier: j.tier,
        status: j.status,
        mode: j.mode,
        prompt: j.prompt,
        promptPreview: truncatePrompt(j.prompt, 120),
        used_route: j.used_route,
        attempts: j.attempts.length,
        duration: formatDuration(j.started_at ?? j.created_at, j.ended_at),
        created_at: j.created_at,
        started_at: j.started_at,
        ended_at: j.ended_at,
        cwd: j.cwd,
        error: j.error,
        ...(j.batch_id ? { batch_id: j.batch_id } : {}),
        ...(groupName ? { group_name: groupName } : {}),
        ...(j.pinned_route ? { pinned_route: j.pinned_route } : {}),
        ...(vendor ? { vendor } : {}),
        ...sopMonitorFields(j),
        ...sourceMonitorFields(j),
      };
    });

    return { daemonState, counts, jobs };
  };

  const buildStatsPayload = async (
    freshCtx: AppContext,
    range: "7d" | "30d" | "all",
  ) => {
    const pueueStatus = await freshCtx.pueue.status().catch(() => undefined);
    const synced = freshCtx.store
      .listJobs()
      .map((j) => syncJobWithPueue(j, pueueStatus, freshCtx.store));

    const nowMs = Date.now();
    const cutoffMs =
      range === "7d"
        ? nowMs - 7 * 86_400_000
        : range === "30d"
          ? nowMs - 30 * 86_400_000
          : 0;

    const filtered =
      cutoffMs > 0
        ? synced.filter((j) => {
            const ms = Date.parse(j.created_at);
            return Number.isFinite(ms) && ms >= cutoffMs;
          })
        : synced;

    let done = 0;
    let failed = 0;
    let killed = 0;
    let running = 0;
    let queued = 0;
    let readOnly = 0;
    let write = 0;
    let fallbackCount = 0;
    const durations: number[] = [];

    const dailyMap = new Map<
      string,
      { date: string; done: number; failed: number; killed: number; active: number; total: number }
    >();
    const routeMap = new Map<string, { ok: number; fail: number; durs: number[] }>();
    const tierMap = new Map<string, { total: number; done: number; durs: number[] }>();
    const projectMap = new Map<string, number>();

    const toDurSec = (start?: string, end?: string): number | undefined => {
      if (!start || !end) return undefined;
      const s = Date.parse(start);
      const e = Date.parse(end);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return undefined;
      return (e - s) / 1000;
    };

    for (const j of filtered) {
      if (j.status === "done") done++;
      else if (j.status === "failed") failed++;
      else if (j.status === "killed") killed++;
      else if (j.status === "running") running++;
      else if (j.status === "queued") queued++;

      if (j.read_only) readOnly++;
      else write++;

      if (j.attempts.length > 1) fallbackCount++;

      const dur = toDurSec(j.started_at ?? j.created_at, j.ended_at);
      if (dur !== undefined) durations.push(dur);

      const day = (j.created_at || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        const entry = dailyMap.get(day) ?? {
          date: day,
          done: 0,
          failed: 0,
          killed: 0,
          active: 0,
          total: 0,
        };
        entry.total++;
        if (j.status === "done") entry.done++;
        else if (j.status === "failed") entry.failed++;
        else if (j.status === "killed") entry.killed++;
        else entry.active++;
        dailyMap.set(day, entry);
      }

      if (j.attempts.length > 0) {
        for (const a of j.attempts) {
          const rKey = a.route || `${a.agent}${a.model ? `:${a.model}` : ""}`;
          const rec = routeMap.get(rKey) ?? { ok: 0, fail: 0, durs: [] };
          if (a.ok) rec.ok++;
          else rec.fail++;
          const aDur = toDurSec(a.started_at, a.ended_at);
          if (aDur !== undefined) rec.durs.push(aDur);
          routeMap.set(rKey, rec);
        }
      } else if (j.used_route) {
        const rec = routeMap.get(j.used_route) ?? { ok: 0, fail: 0, durs: [] };
        if (j.status === "done") rec.ok++;
        else rec.fail++;
        if (dur !== undefined) rec.durs.push(dur);
        routeMap.set(j.used_route, rec);
      }

      const tRec = tierMap.get(j.tier) ?? { total: 0, done: 0, durs: [] };
      tRec.total++;
      if (j.status === "done") tRec.done++;
      if (dur !== undefined) tRec.durs.push(dur);
      tierMap.set(j.tier, tRec);

      const cleanCwd = (j.cwd || "").replace(/\/+$/, "");
      const proj = cleanCwd ? basename(cleanCwd) : "unknown";
      projectMap.set(proj, (projectMap.get(proj) ?? 0) + 1);
    }

    const total = filtered.length;
    const completedDenominator = done + failed;
    const successRate =
      completedDenominator > 0
        ? Math.round((done / completedDenominator) * 1000) / 10
        : total > 0
          ? Math.round((done / total) * 1000) / 10
          : 100;

    const sortedDurs = [...durations].sort((a, b) => a - b);
    const totalDurationSec = Math.round(durations.reduce((acc, v) => acc + v, 0));
    const avgDurationSec =
      durations.length > 0 ? Math.round(totalDurationSec / durations.length) : 0;
    const medianDurationSec =
      sortedDurs.length > 0
        ? Math.round(sortedDurs[Math.floor(sortedDurs.length / 2)])
        : 0;
    const maxDurationSec =
      sortedDurs.length > 0 ? Math.round(sortedDurs[sortedDurs.length - 1]) : 0;

    // Build consecutive calendar days array
    const daily: Array<{
      date: string;
      done: number;
      failed: number;
      killed: number;
      active: number;
      total: number;
    }> = [];
    const formatDateUTC = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    if (range === "7d") {
      const todayMs = Date.parse(formatDateUTC(nowMs) + "T00:00:00.000Z");
      for (let i = 6; i >= 0; i--) {
        const dStr = formatDateUTC(todayMs - i * 86_400_000);
        daily.push(
          dailyMap.get(dStr) ?? {
            date: dStr,
            done: 0,
            failed: 0,
            killed: 0,
            active: 0,
            total: 0,
          },
        );
      }
    } else if (dailyMap.size > 0) {
      const keys = Array.from(dailyMap.keys()).sort();
      let startMs = Date.parse(keys[0] + "T00:00:00.000Z");
      const endMs = Date.parse(keys[keys.length - 1] + "T00:00:00.000Z");
      const minStartMs = endMs - 29 * 86_400_000;
      if (startMs < minStartMs) startMs = minStartMs;
      for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
        const dStr = formatDateUTC(ms);
        daily.push(
          dailyMap.get(dStr) ?? {
            date: dStr,
            done: 0,
            failed: 0,
            killed: 0,
            active: 0,
            total: 0,
          },
        );
      }
    }

    const routes = Array.from(routeMap.entries())
      .map(([route, rec]) => {
        const rTotal = rec.ok + rec.fail;
        const rAvg =
          rec.durs.length > 0
            ? Math.round(rec.durs.reduce((a, b) => a + b, 0) / rec.durs.length)
            : 0;
        return {
          route,
          ok: rec.ok,
          fail: rec.fail,
          total: rTotal,
          successRate: rTotal > 0 ? Math.round((rec.ok / rTotal) * 1000) / 10 : 0,
          avgDurationSec: rAvg,
        };
      })
      .sort((a, b) => b.total - a.total || b.ok - a.ok);

    const tiers = Array.from(tierMap.entries())
      .map(([tier, rec]) => ({
        tier,
        total: rec.total,
        done: rec.done,
        share: Math.round((rec.total / Math.max(1, total)) * 100),
        avgDurationSec:
          rec.durs.length > 0
            ? Math.round(rec.durs.reduce((a, b) => a + b, 0) / rec.durs.length)
            : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const projects = Array.from(projectMap.entries())
      .map(([name, count]) => ({
        name,
        total: count,
        share: Math.round((count / Math.max(1, total)) * 100),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    return {
      range,
      summary: {
        total,
        done,
        failed,
        killed,
        running,
        queued,
        readOnly,
        write,
        fallbackCount,
        successRate,
        totalDurationSec,
        avgDurationSec,
        medianDurationSec,
        maxDurationSec,
      },
      daily,
      routes,
      tiers,
      projects,
    };
  };

  return createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        const html = UI_DIST_DIR
          ? readFileSync(join(UI_DIST_DIR, "index.html"), "utf8")
          : renderConfigUiHtml();
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
        return;
      }

      if (method === "GET" && UI_DIST_DIR && (url.pathname === "/icon.png" || url.pathname === "/favicon.ico")) {
        const iconPath = join(UI_DIST_DIR, "icon.png");
        if (existsSync(iconPath)) {
          res.writeHead(200, {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400",
          });
          res.end(readFileSync(iconPath));
          return;
        }
        sendJson(res, 404, { error: "Icon not found" });
        return;
      }

      if (method === "GET" && UI_DIST_DIR && url.pathname.startsWith("/assets/")) {
        const rel = decodeURIComponent(url.pathname.slice(1));
        const safePath = resolve(UI_DIST_DIR, rel);
        if (safePath.startsWith(resolve(UI_DIST_DIR) + "/") && existsSync(safePath)) {
          const mime = MIME_TYPES[extname(safePath).toLowerCase()] ?? "application/octet-stream";
          res.writeHead(200, {
            "Content-Type": mime,
            "Cache-Control": "public, max-age=31536000, immutable",
          });
          res.end(readFileSync(safePath));
          return;
        }
        sendJson(res, 404, { error: "Asset not found" });
        return;
      }

      if (method === "GET" && url.pathname === "/api/stats") {
        const rawRange = url.searchParams.get("range");
        const range: "7d" | "30d" | "all" =
          rawRange === "7d" || rawRange === "30d" ? rawRange : "all";
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        sendJson(res, 200, await buildStatsPayload(freshCtx, range));
        return;
      }

      if (method === "GET" && url.pathname === "/api/jobs") {
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        sendJson(res, 200, await buildJobsPayload(freshCtx));
        return;
      }

      if (method === "GET" && url.pathname === "/api/inbox") {
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        await tryReconcileMulticaJobs(freshCtx);
        sendJson(res, 200, await listInboxLive(freshCtx.store, freshCtx.homeDir));
        return;
      }

      const inboxActionMatch =
        method === "POST"
          ? /^\/api\/inbox\/([^/]+)\/(accept|revise|defer)$/.exec(url.pathname)
          : null;
      if (inboxActionMatch) {
        const id = decodeURIComponent(inboxActionMatch[1]);
        const action = inboxActionMatch[2] as "accept" | "revise" | "defer";
        const body = await readJsonBody(req);
        requireInboxJob(ctx.store, id);
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };

        if (action === "accept") {
          const note = typeof body.note === "string" ? body.note.trim() : "";
          const args = note ? [id, "--note", note] : [id];
          const result = await acceptCommand(args, freshCtx);
          sendJson(res, 200, {
            ok: true,
            result,
            inbox: await listInboxLive(freshCtx.store, freshCtx.homeDir),
          });
          return;
        }

        if (action === "revise") {
          const feedback = typeof body.feedback === "string" ? body.feedback.trim() : "";
          if (!feedback) {
            sendJson(res, 400, { error: "Missing revision feedback text.", code: "VALIDATION_ERROR" });
            return;
          }
          const result = await reviseCommand([id, feedback], freshCtx);
          sendJson(res, 200, {
            ok: true,
            result,
            inbox: await listInboxLive(freshCtx.store, freshCtx.homeDir),
          });
          return;
        }

        const job = requireInboxJob(freshCtx.store, id);
        deferInboxItem(job, freshCtx.store, freshCtx.now());
        await idleStopDevServerForJob(job, freshCtx.store, {
          now: freshCtx.now,
          homeDir: freshCtx.homeDir,
          event: "defer",
        });
        sendJson(res, 200, {
          ok: true,
          inbox: await listInboxLive(freshCtx.store, freshCtx.homeDir),
        });
        return;
      }

      const jobDevMatch = /^\/api\/jobs\/([^/]+)\/dev\/(status|restart)$/.exec(url.pathname);
      if (jobDevMatch) {
        const id = decodeURIComponent(jobDevMatch[1]);
        const action = jobDevMatch[2] as "status" | "restart";
        const rawJob = ctx.store.getJob(id);
        if (!rawJob) {
          sendJson(res, 404, { error: `Job "${id}" not found` });
          return;
        }
        const job = findDeliveryRoot(rawJob, ctx.store) ?? rawJob;
        if (action === "status" && method === "GET") {
          sendJson(res, 200, await getDevStatus(job, ctx.store, { homeDir: ctx.homeDir }));
          return;
        }
        if (action === "restart" && method === "POST") {
          const started = await restartProjectDevEnv(job, ctx.store, {
            homeDir: ctx.homeDir,
            now: ctx.now,
          });
          if (!started.ok) {
            sendJson(res, 500, {
              error: started.error,
              reason: started.reason,
              status: started.status,
              log_tail: started.log_tail,
            });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            id: job.id,
            url: started.url,
            port: started.port,
            pid: started.record.pid,
            pgid: started.record.pgid,
            status: started.record.status ?? "ready",
            reused: started.reused,
            inbox: await listInboxLive(ctx.store, ctx.homeDir),
          });
          return;
        }
      }

      const logMatch = method === "GET" ? /^\/api\/jobs\/([^/]+)\/log$/.exec(url.pathname) : null;
      if (logMatch) {
        const id = decodeURIComponent(logMatch[1]);
        const rawJob = ctx.store.getJob(id);
        if (!rawJob) {
          sendJson(res, 404, { error: `Job "${id}" not found` });
          return;
        }
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        const pueueStatus = await freshCtx.pueue.status().catch(() => undefined);
        const job = syncJobWithPueue(rawJob, pueueStatus, freshCtx.store);

        let output = "";
        if ((job.status === "running" || job.status === "queued") && job.pueue_id !== undefined) {
          output = await freshCtx.pueue.log(job.pueue_id, true).catch(() => "");
          if (!output) output = freshCtx.store.readOutput(job) ?? "";
        } else {
          output = freshCtx.store.readOutput(job) ?? "";
          if (!output && job.pueue_id !== undefined) {
            output = await freshCtx.pueue.log(job.pueue_id, true).catch(() => "");
          }
          if (!output) output = job.error ?? "";
        }

        const trace = summarizeTrace(freshCtx.store.readTrace(job.id));
        const outputHtml = output && output.trim() ? renderMarkdownToSafeHtml(output) : "";
        const traceWithHtml = {
          ...trace,
          messageHtml: trace.message && trace.message.trim()
            ? renderMarkdownToSafeHtml(trace.message)
            : undefined,
        };

        const logGroupName = job.tier.startsWith("group:") ? job.tier.slice(6) : undefined;
        sendJson(res, 200, {
          id: job.id,
          status: job.status,
          tier: job.tier,
          mode: job.mode,
          used_route: job.used_route,
          duration: formatDuration(job.started_at ?? job.created_at, job.ended_at),
          prompt: job.prompt,
          attempts: job.attempts,
          output,
          outputHtml,
          trace: traceWithHtml,
          ...(job.batch_id ? { batch_id: job.batch_id } : {}),
          ...(logGroupName ? { group_name: logGroupName } : {}),
          ...(job.pinned_route ? { pinned_route: job.pinned_route } : {}),
          ...sopMonitorFields(job),
        });
        return;
      }

      const deliveriesMatch =
        method === "GET" ? /^\/api\/jobs\/([^/]+)\/deliveries$/.exec(url.pathname) : null;
      if (deliveriesMatch) {
        const id = decodeURIComponent(deliveriesMatch[1]);
        const job = ctx.store.getJob(id);
        if (!job) {
          sendJson(res, 404, { error: `Job "${id}" not found` });
          return;
        }
        sendJson(res, 200, listJobDeliveries(job, ctx.store));
        return;
      }

      const assetMatch =
        method === "GET"
          ? /^\/api\/jobs\/([^/]+)\/deliveries\/v(\d+)\/asset$/.exec(url.pathname)
          : null;
      if (assetMatch) {
        const id = decodeURIComponent(assetMatch[1]);
        const version = Number.parseInt(assetMatch[2], 10);
        const job = ctx.store.getJob(id);
        if (!job) {
          sendJson(res, 404, { error: `Job "${id}" not found` });
          return;
        }
        const rawPath = url.searchParams.get("path") ?? "";
        const resolved = resolveDeliveryAsset(job, ctx.store, version, rawPath);
        if (!resolved.ok) {
          sendJson(res, resolved.status, { error: resolved.error });
          return;
        }
        res.writeHead(200, {
          "Content-Type": resolved.mime,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        });
        res.end(readFileSync(resolved.filePath));
        return;
      }

      const cancelMatch = method === "POST" ? /^\/api\/jobs\/([^/]+)\/cancel$/.exec(url.pathname) : null;
      if (cancelMatch) {
        const id = decodeURIComponent(cancelMatch[1]);
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        const result = await cancelCommand([id], freshCtx);
        const jobs = await buildJobsPayload(freshCtx);
        sendJson(res, 200, { ok: true, result, jobs });
        return;
      }

      if (method === "GET" && url.pathname === "/api/automations") {
        let pueueStatus: PueueStatusResponse | undefined;
        try {
          pueueStatus = await ctx.pueue.status();
        } catch {
          pueueStatus = undefined;
        }
        const items = ctx.store
          .listAutomations()
          .map((a) => syncAutomationRecord(a, ctx.store, pueueStatus));
        const overview = computeAutomationOverview(items);
        sendJson(res, 200, { ...overview, items });
        return;
      }

      if (method === "POST" && url.pathname === "/api/automations") {
        const body = await readJsonBody(req);
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        const name = String(body.name ?? "").trim();
        const kind = String(body.kind ?? "schedule");
        const tier = String(body.tier ?? Object.keys(loaded.config.tiers)[0] ?? "low");
        const prompt = String(body.prompt ?? "").trim();
        const cliArgs = ["create", name, "--tier", tier];
        if (kind === "hook") {
          cliArgs.push("--hook");
        } else if (kind === "once") {
          cliArgs.push("--once");
          if (body.once_by) cliArgs.push("--by", String(body.once_by).trim());
        } else {
          const every = String(body.every ?? "10m").trim().replace(/^\*\//, "");
          cliArgs.push("--every", every);
        }
        if (body.precheck && String(body.precheck).trim()) {
          cliArgs.push("--precheck", String(body.precheck).trim());
        }
        if (body.cwd && String(body.cwd).trim()) {
          cliArgs.push("--cwd", String(body.cwd).trim());
        }
        if (body.allow_write === true) {
          cliArgs.push("--allow-write");
        }
        cliArgs.push(prompt);
        const result = await autoCommand(cliArgs, freshCtx);
        sendJson(res, 200, { ok: true, result });
        return;
      }

      const autoRunMatch =
        method === "POST" ? /^\/api\/automations\/([^/]+)\/run$/.exec(url.pathname) : null;
      if (autoRunMatch) {
        const name = decodeURIComponent(autoRunMatch[1]);
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        const result = await tickAutomation(name, freshCtx, {
          source: "manual",
          skipPrecheck: true,
        });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      const autoToggleMatch =
        method === "POST" ? /^\/api\/automations\/([^/]+)\/toggle$/.exec(url.pathname) : null;
      if (autoToggleMatch) {
        const name = decodeURIComponent(autoToggleMatch[1]);
        const rec = ctx.store.getAutomation(name);
        if (!rec) {
          sendJson(res, 404, { error: `Automation "${name}" not found` });
          return;
        }
        rec.enabled = !rec.enabled;
        if (rec.enabled) {
          rec.tripped = false;
          rec.consecutive_failures = 0;
        }
        rec.updated_at = ctx.now().toISOString();
        ctx.store.saveAutomation(rec);
        if (rec.enabled) await installSystemTrigger(rec, ctx);
        else await uninstallSystemTrigger(rec.name, ctx);
        sendJson(res, 200, { ok: true, item: rec });
        return;
      }

      const autoAckMatch =
        method === "POST" ? /^\/api\/automations\/([^/]+)\/ack$/.exec(url.pathname) : null;
      if (autoAckMatch) {
        const name = decodeURIComponent(autoAckMatch[1]);
        const rec = ctx.store.getAutomation(name);
        if (!rec) {
          sendJson(res, 404, { error: `Automation "${name}" not found` });
          return;
        }
        for (const r of rec.runs) r.acked = true;
        rec.updated_at = ctx.now().toISOString();
        ctx.store.saveAutomation(rec);
        sendJson(res, 200, { ok: true, item: rec });
        return;
      }

      const autoDelMatch =
        method === "DELETE" ? /^\/api\/automations\/([^/]+)$/.exec(url.pathname) : null;
      if (autoDelMatch) {
        const name = decodeURIComponent(autoDelMatch[1]);
        await uninstallSystemTrigger(name, ctx);
        const deleted = ctx.store.deleteAutomation(name);
        sendJson(res, 200, { ok: true, removed: deleted });
        return;
      }

      const hookMatch = method === "POST" ? /^\/api\/hooks\/([^/]+)$/.exec(url.pathname) : null;
      if (hookMatch) {
        const name = decodeURIComponent(hookMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        const payload = Object.keys(body).length > 0 ? JSON.stringify(body) : undefined;
        const result = await tickAutomation(name, freshCtx, { source: "hook", payload });
        sendJson(res, 200, { ok: true, result });
        return;
      }

      if (method === "GET" && url.pathname === "/api/state") {
        const state = await buildStatePayload();
        sendJson(res, 200, state);
        return;
      }

      if (method === "GET" && url.pathname === "/api/config") {
        const loaded = loadFresh();
        sendJson(res, 200, {
          config: loaded.config,
          sources: loaded.sources,
          globalPath: loaded.globalPath,
          projectPath: loaded.projectPath,
        });
        return;
      }

      if (method === "GET" && url.pathname === "/api/multica/config") {
        const loaded = loadFresh();
        sendJson(res, 200, {
          config: compactMultica(loaded.config.multica ?? { enabled: false }),
        });
        return;
      }

      if (method === "PUT" && url.pathname === "/api/multica/config") {
        const body = await readJsonBody(req);
        const scope = body.scope === "project" ? "project" : "global";
        const loaded = loadFresh();
        const targetPath =
          scope === "project"
            ? loaded.projectPath ?? join(ctx.cwd, ".crew-axi.yaml")
            : loaded.globalPath;
        const saved = compactMultica(parseMulticaBody(body));
        writeConfigPatch(targetPath, { multica: saved });
        sendJson(res, 200, {
          ok: true,
          scope,
          file: targetPath,
          config: loadFresh().config.multica ?? saved,
        });
        return;
      }

      if (method === "POST" && url.pathname === "/api/multica/test") {
        const body = await readJsonBody(req);
        const loaded = loadFresh();
        const submitted =
          body.config && typeof body.config === "object" && !Array.isArray(body.config)
            ? body.config
            : Object.keys(body).some((k) => k !== "scope")
              ? body
              : undefined;
        const cfg = compactMultica(
          submitted
            ? parseMulticaBody(submitted, loaded.config.multica)
            : loaded.config.multica ?? { enabled: false },
        );
        const adapter = new MulticaAdapter({ exec: ctx.exec });
        const result = await adapter.testConnection(cfg);
        sendJson(res, 200, result);
        return;
      }

      if (method === "PUT" && url.pathname === "/api/config") {
        const body = await readJsonBody(req);
        const scope = body.scope === "project" ? "project" : "global";
        const loaded = loadFresh();
        const targetPath =
          scope === "project"
            ? loaded.projectPath ?? join(ctx.cwd, ".crew-axi.yaml")
            : loaded.globalPath;

        const input: FullConfigWriteInput = {
          group: String(body.group ?? loaded.config.group),
          parallel: Number(body.parallel),
          default_timeout: Number(body.default_timeout),
          tiers: (body.tiers ?? {}) as Record<string, string[]>,
          groups:
            body.groups === undefined
              ? loaded.config.groups
              : (body.groups as Record<string, string[]>),
          tier_notes: (body.tier_notes ?? {}) as Record<string, string>,
          agents: (body.agents ?? {}) as Record<string, string>,
          default_sop:
            body.default_sop === undefined
              ? loaded.config.default_sop
              : typeof body.default_sop === "string"
                ? body.default_sop
                : undefined,
          multica:
            body.multica === undefined
              ? loaded.config.multica
              : compactMultica(normalizeMultica(body.multica, "request")),
        };

        const saved = writeConfigFile(targetPath, input);
        const skillSynced = syncSkillTiersSection(saved, ctx.homeDir);

        let pueueSynced = false;
        try {
          await ctx.pueue.ensureGroup(saved.group, saved.parallel);
          pueueSynced = true;
        } catch {
          pueueSynced = false;
        }

        const state = await buildStatePayload();
        sendJson(res, 200, {
          ok: true,
          scope,
          file: targetPath,
          pueueSynced,
          skillSynced,
          state,
        });
        return;
      }

      if (method === "PUT" && url.pathname === "/api/catalog") {
        const body = await readJsonBody(req);
        const loaded = loadFresh();
        const existing = readUiCatalog(loaded.config, ctx.homeDir);
        const nextInput: UiCatalog = {
          enabledAgents: Array.isArray(body.enabledAgents)
            ? (body.enabledAgents as string[])
            : existing.enabledAgents,
          selectedModels:
            body.selectedModels &&
            typeof body.selectedModels === "object" &&
            !Array.isArray(body.selectedModels)
              ? (body.selectedModels as Record<string, string[]>)
              : existing.selectedModels,
          customModels:
            body.customModels &&
            typeof body.customModels === "object" &&
            !Array.isArray(body.customModels)
              ? (body.customModels as Record<string, string[]>)
              : existing.customModels,
        };
        const saved = writeUiCatalog(nextInput, ctx.homeDir);
        const agents = discoverAgents(loaded.config, {
          homeDir: ctx.homeDir,
          catalog: saved,
          extraModelsByAgent: collectHistoryModels(),
        });
        sendJson(res, 200, { ok: true, catalog: saved, agents });
        return;
      }

      if (method === "POST" && url.pathname === "/api/acpx/upgrade") {
        const resExec = await ctx.exec("npm", ["i", "-g", "acpx@latest"], {
          timeoutMs: 120_000,
        });
        if (resExec.exitCode !== 0) {
          sendJson(res, 500, {
            error: extractErrorSummary(resExec.stderr, resExec.stdout, resExec.exitCode, 240),
          });
          return;
        }
        const acpxVer = await ctx.acpx.version();
        const acpxUpdate = await checkAcpxUpdate({
          installedVersion: acpxVer.version ?? null,
          homeDir: ctx.homeDir,
          forceRefresh: true,
          now: ctx.now,
        });
        sendJson(res, 200, { ok: true, acpxUpdate });
        return;
      }

      if (method === "POST" && url.pathname === "/api/probe") {
        const body = await readJsonBody(req);
        const agent = typeof body.agent === "string" ? body.agent.trim() : "";
        if (!agent) {
          sendJson(res, 400, { error: "Missing agent name" });
          return;
        }
        const loaded = loadFresh();
        const probe = await probeAgent(agent, loaded.config, {
          homeDir: ctx.homeDir,
          cwd: ctx.cwd,
        });
        const catalog = readUiCatalog(loaded.config, ctx.homeDir);
        const agents = discoverAgents(loaded.config, {
          homeDir: ctx.homeDir,
          catalog,
          extraModelsByAgent: collectHistoryModels(),
        });
        sendJson(res, 200, { probe, agents });
        return;
      }

      const sopOpts = {
        homeDir: ctx.homeDir,
        cwd: ctx.cwd,
        globalConfigPath: ctx.loadedConfig.globalPath,
      };

      if (method === "GET" && url.pathname === "/api/sops") {
        sendJson(res, 200, {
          default_sop: loadFresh().config.default_sop ?? null,
          sops: listSops(sopOpts).map(sopListPayload),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/api/sops/preview") {
        const body = await readJsonBody(req);
        const markdown = typeof body.markdown === "string" ? body.markdown : typeof body.body === "string" ? body.body : "";
        sendJson(res, 200, {
          html: markdown.trim() ? renderMarkdownToSafeHtml(markdown) : "",
        });
        return;
      }

      if (method === "PUT" && url.pathname === "/api/sops/default") {
        const body = await readJsonBody(req);
        const rawId = body.id;
        const id =
          rawId == null || rawId === ""
            ? null
            : assertSopId(rawId);
        const result = setDefaultSop(id, sopOpts);
        sendJson(res, 200, {
          ok: true,
          ...result,
          sops: listSops(sopOpts).map(sopListPayload),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/api/sops") {
        const body = await readJsonBody(req);
        const sop = createSop(
          {
            id: String(body.id ?? ""),
            name: String(body.name ?? ""),
            description: typeof body.description === "string" ? body.description : "",
            requires: body.requires,
            delivery_mode: body.delivery_mode,
            body: typeof body.body === "string" ? body.body : "",
            scope: parseSopScope(body.scope, "global"),
          },
          sopOpts,
        );
        sendJson(res, 201, { ok: true, sop: sopDetailPayload(sop) });
        return;
      }

      const sopDupMatch = method === "POST" ? /^\/api\/sops\/([^/]+)\/duplicate$/.exec(url.pathname) : null;
      if (sopDupMatch) {
        const id = decodeURIComponent(sopDupMatch[1]);
        const body = await readJsonBody(req);
        const sop = duplicateSop(id, {
          ...sopOpts,
          newId: typeof body.id === "string" && body.id.trim() ? body.id : undefined,
          scope: body.scope == null ? undefined : parseSopScope(body.scope),
        });
        sendJson(res, 201, { ok: true, sop: sopDetailPayload(sop) });
        return;
      }

      const sopIdMatch = /^\/api\/sops\/([^/]+)$/.exec(url.pathname);
      if (sopIdMatch) {
        const id = decodeURIComponent(sopIdMatch[1]);
        if (method === "GET") {
          const scopeParam = url.searchParams.get("scope");
          const sop = getSop(id, {
            ...sopOpts,
            scope: scopeParam ? parseSopScope(scopeParam) : undefined,
          });
          sendJson(res, 200, sopDetailPayload(sop));
          return;
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const sop = updateSop(
            {
              id,
              name: String(body.name ?? ""),
              description: typeof body.description === "string" ? body.description : "",
              requires: body.requires,
              delivery_mode: body.delivery_mode,
              body: typeof body.body === "string" ? body.body : "",
              scope: body.scope == null ? undefined : parseSopScope(body.scope),
            },
            sopOpts,
          );
          sendJson(res, 200, { ok: true, sop: sopDetailPayload(sop) });
          return;
        }
        if (method === "DELETE") {
          const scopeParam = url.searchParams.get("scope");
          const result = deleteSop(id, {
            ...sopOpts,
            scope: scopeParam ? parseSopScope(scopeParam) : undefined,
          });
          sendJson(res, 200, {
            ok: true,
            ...result,
            sops: listSops(sopOpts).map(sopListPayload),
          });
          return;
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof AxiError) {
        sendJson(res, axiStatus(err), { error: err.message, code: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });
}

export async function startConfigUiServer(
  ctx: AppContext,
  options?: UiServerOptions,
): Promise<StartedUiServer> {
  const host = options?.host ?? "127.0.0.1";
  const requestedPort = options?.port ?? 0;
  const server = createConfigUiServer(ctx);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;
  const url = `http://${host}:${port}`;

  return {
    server,
    url,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
