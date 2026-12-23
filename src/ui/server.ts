import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { stringify } from "yaml";
import { AxiError } from "axi-sdk-js";
import { loadConfig, writeConfigFile, type FullConfigWriteInput } from "../config.js";
import { cancelCommand } from "../commands/cancel.js";
import { doctorCommand } from "../commands/doctor.js";
import { syncJobWithPueue, type AppContext } from "../commands/context.js";
import { formatDuration, truncatePrompt } from "../format.js";
import type { PueueStatusResponse } from "../pueue.js";
import { discoverAgents, probeAgent } from "./discovery.js";
import { renderConfigUiHtml } from "./page.js";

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

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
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

export function createConfigUiServer(ctx: AppContext): Server {
  const loadFresh = () =>
    loadConfig({
      homeDir: ctx.homeDir,
      cwd: ctx.cwd,
      globalConfigPath: ctx.loadedConfig.globalPath,
    });

  const buildStatePayload = async () => {
    const loaded = loadFresh();
    const freshCtx: AppContext = {
      ...ctx,
      loadedConfig: loaded,
      config: loaded.config,
    };
    const [doctor, agents] = await Promise.all([
      doctorCommand([], freshCtx),
      Promise.resolve(discoverAgents(loaded.config, { homeDir: ctx.homeDir })),
    ]);

    return {
      config: loaded.config,
      sources: loaded.sources,
      globalPath: loaded.globalPath,
      globalExists: loaded.globalExists,
      projectPath: loaded.projectPath ?? join(ctx.cwd, ".crew-axi.yaml"),
      projectExists: loaded.projectExists,
      yaml: stringify(loaded.config),
      agents,
      doctor,
    };
  };

  const buildJobsPayload = async (freshCtx: AppContext) => {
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

    const jobs = [...active, ...terminal].map((j) => ({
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
    }));

    return { daemonState, counts, jobs };
  };

  return createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(renderConfigUiHtml());
        return;
      }

      if (method === "GET" && url.pathname === "/api/jobs") {
        const loaded = loadFresh();
        const freshCtx: AppContext = { ...ctx, loadedConfig: loaded, config: loaded.config };
        sendJson(res, 200, await buildJobsPayload(freshCtx));
        return;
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
        });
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

      if (method === "GET" && url.pathname === "/api/state") {
        const state = await buildStatePayload();
        sendJson(res, 200, state);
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
          agents: (body.agents ?? {}) as Record<string, string>,
        };

        const saved = writeConfigFile(targetPath, input);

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
          state,
        });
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
        const probe = await probeAgent(agent, loaded.config, { homeDir: ctx.homeDir });
        const agents = discoverAgents(loaded.config, { homeDir: ctx.homeDir });
        sendJson(res, 200, { probe, agents });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof AxiError) {
        sendJson(res, 400, { error: err.message, code: err.code });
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
