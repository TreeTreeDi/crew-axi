import { createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acceptCommand } from "../src/commands/accept.js";
import { createAppContext } from "../src/commands/context.js";
import { cleanupCommand, devStartCommand, parseDevStartArgs } from "../src/commands/dev.js";
import { envCommand } from "../src/commands/env.js";
import { spawnCommand } from "../src/commands/spawn.js";
import {
  isPidAlive,
  readDevServerRecord,
  stopDevServerRecord,
} from "../src/dev-server.js";
import {
  allocateFreePort,
  getDevStatus,
  restartProjectDevEnv,
  startProjectDevEnv,
  waitForDevReady,
  resolveProjectEnv,
  type ResolvedProjectEnv,
} from "../src/project-env.js";
import { ensureStarterSops } from "../src/sops.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, JobRecord } from "../src/types.js";
import { PueueClient } from "../src/pueue.js";
import { AcpxClient } from "../src/acpx.js";
import { startConfigUiServer, type StartedUiServer } from "../src/ui/server.js";

const tempDirs: string[] = [];
const livePids: number[] = [];
const servers: StartedUiServer[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-penv-"));
  tempDirs.push(dir);
  return dir;
}

function trackPid(pid: number | undefined): void {
  if (pid !== undefined) livePids.push(pid);
}

function forceKill(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
  while (livePids.length > 0) {
    forceKill(livePids.pop()!);
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockPueue() {
  let seq = 10;
  const tasks: Record<string, { id: number; status: unknown }> = {};
  const exec: ExecFn = async (_cmd, args) => {
    if (args[0] === "--version") return { exitCode: 0, stdout: "pueue 4.0.5", stderr: "" };
    if (args[0] === "status") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          tasks,
          groups: { "crew-axi": { status: "Running", parallel_tasks: 4 } },
        }),
        stderr: "",
      };
    }
    if (args[0] === "add") {
      seq += 1;
      tasks[String(seq)] = { id: seq, status: { Queued: {} } };
      return { exitCode: 0, stdout: `${seq}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: "{}", stderr: "" };
  };
  return new PueueClient({ exec });
}

function createMockAcpx() {
  const exec: ExecFn = async (_cmd, args) => {
    if (args[0] === "--version") return { exitCode: 0, stdout: "0.13.1", stderr: "" };
    return { exitCode: 0, stdout: "done", stderr: "" };
  };
  return new AcpxClient({ exec });
}

function makeCtx(dir: string, cwd = dir) {
  ensureStarterSops({ homeDir: dir, cwd: dir });
  return createAppContext({
    homeDir: dir,
    cwd,
    stateDir: join(dir, "state"),
    pueue: createMockPueue(),
    acpx: createMockAcpx(),
    selfBin: ["node", "crew-axi.js"],
    now: () => new Date("2026-12-25T12:00:00.000Z"),
  });
}

function seedSopJob(store: JobStore, overrides: Partial<JobRecord> = {}): JobRecord {
  const id = store.nextJobId();
  const job: JobRecord = {
    id,
    tier: "low",
    prompt: "task",
    prompt_path: store.writePrompt(id, "task"),
    output_path: store.outputPath(id),
    cwd: store.stateDir,
    mode: "session",
    read_only: false,
    timeout: 120,
    created_at: "2026-12-25T08:00:00.000Z",
    status: "done",
    attempts: [],
    sop_id: "development",
    sop_name: "Development",
    sop_delivery_mode: "inbox",
    delivery_status: "delivered",
    delivery_version: 1,
    inbox_required: true,
    ...overrides,
  };
  store.saveJob(job);
  return job;
}

function writeOkServer(dir: string): string {
  const file = join(dir, "ok-server.mjs");
  writeFileSync(
    file,
    `
import { createServer } from "node:http";
const port = Number(process.env.PORT);
createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("ok");
}).listen(port, "127.0.0.1");
`,
    "utf8",
  );
  return file;
}

function writeFailServer(dir: string, kind: "exit" | "hang" | "http500"): string {
  const file = join(dir, `${kind}-server.mjs`);
  if (kind === "exit") {
    writeFileSync(
      file,
      `console.error("boot failed: missing module xyz");\nprocess.exit(1);\n`,
      "utf8",
    );
  } else if (kind === "http500") {
    writeFileSync(
      file,
      `
import { createServer } from "node:http";
const port = Number(process.env.PORT);
createServer((_req, res) => {
  res.writeHead(500, { "content-type": "text/plain" });
  res.end("nope");
}).listen(port, "127.0.0.1");
`,
      "utf8",
    );
  } else {
    writeFileSync(file, `setInterval(() => {}, 1000);\n`, "utf8");
  }
  return file;
}

function writeEnvYaml(project: string, extra = ""): void {
  mkdirSync(join(project, ".crew-axi"), { recursive: true });
  writeFileSync(
    join(project, ".crew-axi", "env.yaml"),
    `dev_cmd: node ok-server.mjs
preview_url: http://127.0.0.1:\${PORT}
readiness_path: /
readiness_timeout_ms: 4000
idle_ttl_minutes: 60
cleanup_policy: stop_on_accept
${extra}`,
    "utf8",
  );
  writeOkServer(project);
}

function envForCmd(project: string, script: string, timeoutMs = 1500): ResolvedProjectEnv {
  return {
    project_root: project,
    cwd: project,
    dev_cmd: `node ${script}`,
    preview_url: "http://127.0.0.1:${PORT}",
    readiness_path: "/",
    readiness_timeout_ms: timeoutMs,
    idle_ttl_minutes: 60,
    cleanup_policy: "stop_on_accept",
    source: { fallback: "env.yaml" },
  };
}

async function waitUntil(fn: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("timed out waiting for condition");
}

describe("resolveProjectEnv", () => {
  it("reads .crew-axi/env.yaml fields and falls back to package.json scripts", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, ".crew-axi"), { recursive: true });
    writeFileSync(
      join(dir, ".crew-axi", "env.yaml"),
      `cwd: apps/web
init_cmd: npm install
dev_cmd: npm run dev -- --port \${PORT}
port_range: [4100, 4999]
preview_url: http://127.0.0.1:\${PORT}
readiness_path: /health
readiness_timeout_ms: 12000
idle_ttl_minutes: 45
cleanup_policy: idle_ttl
`,
      "utf8",
    );

    const resolved = resolveProjectEnv({ cwd: dir, homeDir: dir });
    expect(resolved.project_root).toBe(dir);
    expect(resolved.cwd).toBe(join(dir, "apps/web"));
    expect(resolved.init_cmd).toBe("npm install");
    expect(resolved.dev_cmd).toBe("npm run dev -- --port ${PORT}");
    expect(resolved.port_range).toEqual([4100, 4999]);
    expect(resolved.preview_url).toBe("http://127.0.0.1:${PORT}");
    expect(resolved.readiness_path).toBe("/health");
    expect(resolved.readiness_timeout_ms).toBe(12000);
    expect(resolved.idle_ttl_minutes).toBe(45);
    expect(resolved.cleanup_policy).toBe("idle_ttl");
    expect(resolved.source.fallback).toBe("env.yaml");
    expect(resolved.source.env_file).toBe(join(dir, ".crew-axi", "env.yaml"));

    const pkgOnly = makeTempDir();
    writeFileSync(
      join(pkgOnly, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" } }),
      "utf8",
    );
    const fromPkg = resolveProjectEnv({ cwd: pkgOnly, homeDir: pkgOnly });
    expect(fromPkg.dev_cmd).toBe("npm run dev");
    expect(fromPkg.source.fallback).toBe("package.json");
    expect(fromPkg.cleanup_policy).toBe("stop_on_accept");
    expect(fromPkg.idle_ttl_minutes).toBe(60);
    expect(fromPkg.readiness_path).toBe("/");
    expect(fromPkg.readiness_timeout_ms).toBe(30_000);

    const startOnly = makeTempDir();
    writeFileSync(
      join(startOnly, "package.json"),
      JSON.stringify({ scripts: { start: "node server.js" } }),
      "utf8",
    );
    expect(resolveProjectEnv({ cwd: startOnly, homeDir: startOnly }).dev_cmd).toBe("npm start");

    const empty = makeTempDir();
    const defaults = resolveProjectEnv({ cwd: empty, homeDir: empty });
    expect(defaults.dev_cmd).toBeUndefined();
    expect(defaults.source.fallback).toBe("defaults");
  });

  it("uses global projects.yaml keyed by canonical path when env.yaml is absent", () => {
    const home = makeTempDir();
    const project = makeTempDir();
    mkdirSync(join(home, ".config", "crew-axi"), { recursive: true });
    writeFileSync(
      join(home, ".config", "crew-axi", "projects.yaml"),
      `${project}:
  dev_cmd: python -m http.server \${PORT}
  port_range: [8100, 8199]
  idle_ttl_minutes: 15
`,
      "utf8",
    );
    const resolved = resolveProjectEnv({ cwd: project, homeDir: home });
    expect(resolved.dev_cmd).toBe("python -m http.server ${PORT}");
    expect(resolved.port_range).toEqual([8100, 8199]);
    expect(resolved.idle_ttl_minutes).toBe(15);
    expect(resolved.source.fallback).toBe("projects.yaml");
  });
});

describe("crew-axi env show", () => {
  it("prints resolved env including package.json fallback", async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { start: "node index.js" } }),
      "utf8",
    );
    const ctx = makeCtx(dir);
    const shown = await envCommand(["show", "--cwd", dir], ctx);
    expect(shown.dev_cmd).toBe("npm start");
    expect(shown.cleanup_policy).toBe("stop_on_accept");
    expect(shown.preview_url).toBe("http://127.0.0.1:${PORT}");
  });
});

describe("allocateFreePort", () => {
  it("never collides across concurrent allocations, including tracked job ports", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    store.ensureDirs();

    const holder = await new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
      const server = createServer();
      server.listen(0, "127.0.0.1", () => resolve(server));
      server.on("error", reject);
    });
    const boundAddr = holder.address();
    const boundPort = typeof boundAddr === "object" && boundAddr ? boundAddr.port : 0;

    const job = seedSopJob(store);
    mkdirSync(dirname(store.devServerPath(job.id)), { recursive: true });
    writeFileSync(
      store.devServerPath(job.id),
      JSON.stringify({
        pid: process.pid,
        pgid: process.pid,
        url: `http://127.0.0.1:${boundPort === 0 ? 9 : boundPort}`,
        cwd: dir,
        started_at: new Date().toISOString(),
        ttl_minutes: 60,
        status: "ready",
        port: boundPort || undefined,
      }),
      "utf8",
    );

    const ports = await Promise.all(
      Array.from({ length: 16 }, () => allocateFreePort(store)),
    );
    expect(new Set(ports).size).toBe(16);
    expect(ports).not.toContain(boundPort);
    holder.close();
  });
});

describe("waitForDevReady and startProjectDevEnv", () => {
  it("parseDevStartArgs accepts --auto", () => {
    expect(parseDevStartArgs(["c-4", "--auto", "--cwd", "/tmp/app"])).toEqual({
      id: "c-4",
      cwd: "/tmp/app",
      auto: true,
      args: [],
    });
  });

  it("probes HTTP < 500 as ready", async () => {
    const server = await new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => resolve(s));
      s.on("error", reject);
    });
    try {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      // TCP-only: connection succeeds but never an HTTP status → not ready.
      const hung = await waitForDevReady({
        url: `http://127.0.0.1:${port}/`,
        timeoutMs: 400,
        intervalMs: 40,
        probeTimeoutMs: 80,
      });
      expect(hung.ok).toBe(false);
      if (!hung.ok) expect(hung.reason).toBe("timeout");
    } finally {
      server.close();
    }
  });

  it("starts with real readiness and returns a live URL", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeEnvYaml(project);
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store, { cwd: project });

    const started = await startProjectDevEnv(job, store, {
      envConfig: envForCmd(project, "ok-server.mjs", 4000),
      probeIntervalMs: 50,
      probeTimeoutMs: 200,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    trackPid(started.record.pid);
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    expect(started.record.status).toBe("ready");
    expect(isPidAlive(started.record.pid)).toBe(true);

    const probe = await waitForDevReady({
      url: started.url,
      pid: started.record.pid,
      timeoutMs: 1000,
    });
    expect(probe.ok).toBe(true);

    await stopDevServerRecord(store, job.id, started.record, { graceMs: 400 });
  }, 15000);

  it("returns a real error and log tail when the process exits, never a fake URL", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeFailServer(project, "exit");
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store, { cwd: project });

    const started = await startProjectDevEnv(job, store, {
      envConfig: envForCmd(project, "exit-server.mjs", 2000),
      probeIntervalMs: 40,
      probeTimeoutMs: 80,
    });
    expect(started.ok).toBe(false);
    if (started.ok) return;
    expect(started.reason).toBe("exited");
    expect(started.status).toBe("failed");
    expect(started.log_tail).toContain("boot failed: missing module xyz");
    expect(started).not.toHaveProperty("url");
    expect(readDevServerRecord(store, job.id)?.status).toBe("failed");
  }, 15000);

  it("times out on HTTP 500 / no ready response, stops the process, and omits a fake URL", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeFailServer(project, "http500");
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store, { cwd: project });

    const started = await startProjectDevEnv(job, store, {
      envConfig: envForCmd(project, "http500-server.mjs", 700),
      probeIntervalMs: 40,
      probeTimeoutMs: 80,
    });
    expect(started.ok).toBe(false);
    if (started.ok) return;
    expect(started.reason).toBe("timeout");
    expect(started.status).toBe("failed");
    expect(started).not.toHaveProperty("url");
    const rec = readDevServerRecord(store, job.id);
    expect(rec?.status).toBe("failed");
    expect(rec?.stopped_at).toBeTruthy();
    if (rec) expect(isPidAlive(rec.pid)).toBe(false);
  }, 15000);

  it("dev-start --auto uses project env and probes ready", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeEnvYaml(project);
    const ctx = makeCtx(dir, project);
    await spawnCommand(["--tier", "low", "--sop", "development", "--cwd", project, "Ship"], ctx);
    const started = await devStartCommand(["c-1", "--auto"], ctx);
    trackPid(started.pid as number);
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    expect(started.status).toBe("ready");
    expect(started.reused).toBe(false);
    expect(isPidAlive(started.pid as number)).toBe(true);
    await stopDevServerRecord(ctx.store, "c-1", readDevServerRecord(ctx.store, "c-1")!, {
      graceMs: 400,
    });
  }, 15000);
});

describe("restart, idle stop, and safe cleanup", () => {
  it("restarts a stopped env on the same cwd", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeEnvYaml(project);
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store, { cwd: project });
    const env = envForCmd(project, "ok-server.mjs", 4000);

    const first = await startProjectDevEnv(job, store, {
      envConfig: env,
      probeIntervalMs: 50,
      probeTimeoutMs: 200,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    trackPid(first.record.pid);
    await stopDevServerRecord(store, job.id, first.record, {
      graceMs: 400,
      status: "stopped",
    });
    expect(isPidAlive(first.record.pid)).toBe(false);

    const second = await restartProjectDevEnv(job, store, {
      envConfig: env,
      probeIntervalMs: 50,
      probeTimeoutMs: 200,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    trackPid(second.record.pid);
    expect(second.record.status).toBe("ready");
    expect(second.record.cwd).toBe(project);
    expect(isPidAlive(second.record.pid)).toBe(true);
    expect(second.record.pid).not.toBe(first.record.pid);

    await stopDevServerRecord(store, job.id, second.record, { graceMs: 400 });
  }, 20000);

  it("accept / cleanup stop the process group and preserve uncommitted files", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeEnvYaml(project);
    const scratch = join(project, "uncommitted.txt");
    writeFileSync(scratch, "keep me\n", "utf8");
    const ctx = makeCtx(dir, project);
    await spawnCommand(["--tier", "low", "--sop", "development", "--cwd", project, "Ship"], ctx);
    const started = await startProjectDevEnv(ctx.store.getJob("c-1")!, ctx.store, {
      envConfig: envForCmd(project, "ok-server.mjs", 4000),
      probeIntervalMs: 50,
      probeTimeoutMs: 200,
      now: ctx.now,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    trackPid(started.record.pid);

    const accepted = await acceptCommand(["c-1"], ctx);
    expect(accepted.delivery_status).toBe("accepted");
    expect(accepted.dev_stopped).toBe(true);
    expect(isPidAlive(started.record.pid)).toBe(false);
    expect(readFileSync(scratch, "utf8")).toBe("keep me\n");
    expect(existsSync(scratch)).toBe(true);
    expect(readFileSync(ctx.store.devServerPath("c-1"), "utf8")).not.toMatch(
      /git (reset|checkout|clean)/,
    );

    const cleaned = await cleanupCommand([], ctx);
    expect(cleaned).toMatchObject({ scanned: expect.any(Number) });
    expect(readFileSync(scratch, "utf8")).toBe("keep me\n");
  }, 15000);
});

describe("dev status and restart HTTP API", () => {
  it("GET /api/jobs/:id/dev/status and POST /api/jobs/:id/dev/restart", async () => {
    const dir = makeTempDir();
    const project = join(dir, "app");
    mkdirSync(project);
    writeEnvYaml(project);
    const ctx = makeCtx(dir, project);
    await spawnCommand(["--tier", "low", "--sop", "development", "--cwd", project, "Ship"], ctx);
    const job = ctx.store.getJob("c-1")!;
    const env = envForCmd(project, "ok-server.mjs", 4000);
    const started = await startProjectDevEnv(job, ctx.store, {
      envConfig: env,
      probeIntervalMs: 50,
      probeTimeoutMs: 200,
      now: ctx.now,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    trackPid(started.record.pid);

    const ui = await startConfigUiServer(ctx, { port: 0 });
    servers.push(ui);

    const live = (await (await fetch(`${ui.url}/api/jobs/c-1/dev/status`)).json()) as {
      dev_alive: boolean;
      url: string;
      pid: number;
      status: string;
      log_tail?: string;
    };
    expect(live.dev_alive).toBe(true);
    expect(live.url).toBe(started.url);
    expect(live.pid).toBe(started.record.pid);
    expect(live.status).toBe("ready");

    await stopDevServerRecord(ctx.store, "c-1", started.record, {
      graceMs: 400,
      status: "stopped",
    });
    await waitUntil(() => !isPidAlive(started.record.pid));

    const dead = (await (await fetch(`${ui.url}/api/jobs/c-1/dev/status`)).json()) as {
      dev_alive: boolean;
      status: string;
      restartable: boolean;
    };
    expect(dead.dev_alive).toBe(false);
    expect(dead.restartable).toBe(true);

    const restartRes = await fetch(`${ui.url}/api/jobs/c-1/dev/restart`, { method: "POST" });
    const restartBody = (await restartRes.json()) as {
      ok: boolean;
      url: string;
      pid: number;
      status: string;
      error?: string;
    };
    expect(restartRes.status).toBe(200);
    expect(restartBody.ok).toBe(true);
    expect(restartBody.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    expect(restartBody.status).toBe("ready");
    trackPid(restartBody.pid);
    expect(isPidAlive(restartBody.pid)).toBe(true);
    expect(restartBody.pid).not.toBe(started.record.pid);

    const after = await getDevStatus(ctx.store.getJob("c-1")!, ctx.store, { homeDir: dir });
    expect(after.dev_alive).toBe(true);

    await stopDevServerRecord(
      ctx.store,
      "c-1",
      readDevServerRecord(ctx.store, "c-1")!,
      { graceMs: 400 },
    );
  }, 20000);
});
