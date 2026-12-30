import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { acceptCommand } from "../src/commands/accept.js";
import { createAppContext } from "../src/commands/context.js";
import { cleanupCommand, devStartCommand, parseDevStartArgs } from "../src/commands/dev.js";
import { deliveryCommand } from "../src/commands/delivery.js";
import { spawnCommand } from "../src/commands/spawn.js";
import { statusCommand } from "../src/commands/status.js";
import { loadConfig } from "../src/config.js";
import {
  cleanupExpiredDevServers,
  isDevServerExpired,
  isPidAlive,
  probeDevServer,
  readDevServerRecord,
  readPgid,
  startDetachedDevServer,
  stopDevServerRecord,
  stopTrackedDevServerForJob,
  writeDevServerRecord,
  type DevServerRecord,
} from "../src/dev-server.js";
import { ensureStarterSops } from "../src/sops.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, JobRecord } from "../src/types.js";
import { PueueClient } from "../src/pueue.js";
import { AcpxClient } from "../src/acpx.js";

const tempDirs: string[] = [];
const livePids: number[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-devsrv-"));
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

afterEach(() => {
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

function makeCtx(dir: string) {
  ensureStarterSops({ homeDir: dir, cwd: dir });
  return createAppContext({
    homeDir: dir,
    cwd: dir,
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

function writeDelivery(
  store: JobStore,
  jobId: string,
  extras: { dev_url?: string; dev_pid?: number } = {},
): void {
  const versionDir = store.deliveryVersionDir(jobId, 1);
  mkdirSync(join(versionDir, "screenshots"), { recursive: true });
  writeFileSync(join(versionDir, "screenshots", "ui.png"), "png");
  writeFileSync(
    store.deliveryJsonPath(jobId, 1),
    JSON.stringify({
      version: 1,
      summary: "Shipped",
      status: "ready",
      created_at: "2026-12-25T08:00:00.000Z",
      screenshots: [{ path: "screenshots/ui.png" }],
      ...extras,
    }),
    "utf8",
  );
  writeFileSync(store.latestDeliveryPointer(jobId), "v1\n");
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

const HTTP_SERVER_JS = `
const http = require("http");
const port = Number(process.env.PORT);
http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("ok");
}).listen(port, "127.0.0.1");
`;

const IGNORE_SIGTERM_JS = `
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
`;

async function waitUntil(fn: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("timed out waiting for condition");
}

async function startHttpPreview(
  store: JobStore,
  jobId: string,
): Promise<{ record: DevServerRecord; url: string }> {
  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const record = startDetachedDevServer({
    store,
    jobId,
    command: process.execPath,
    args: ["-e", HTTP_SERVER_JS],
    cwd: store.stateDir,
    url,
    ttlMinutes: 60,
    env: { ...process.env, PORT: String(port) },
  });
  trackPid(record.pid);
  await waitUntil(async () => {
    const probe = await probeDevServer({ pid: record.pid, pgid: record.pgid, url });
    return probe.alive;
  });
  return { record, url };
}

describe("parseDevStartArgs", () => {
  it("parses --url, --ttl, and the command after --", () => {
    expect(
      parseDevStartArgs([
        "c-1",
        "--url",
        "http://localhost:5173",
        "--ttl",
        "30",
        "--",
        "npm",
        "run",
        "dev",
      ]),
    ).toEqual({
      id: "c-1",
      url: "http://localhost:5173",
      ttlMinutes: 30,
      auto: false,
      command: "npm",
      args: ["run", "dev"],
    });
  });
});

describe("detached keepalive", () => {
  it("persists pid/pgid/url and the child is in its own process group", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store);
    const { record, url } = await startHttpPreview(store, job.id);

    const onDisk = readDevServerRecord(store, job.id)!;
    expect(onDisk.pid).toBe(record.pid);
    expect(onDisk.pgid).toBe(record.pgid);
    expect(onDisk.url).toBe(url);
    expect(onDisk.ttl_minutes).toBe(60);
    expect(onDisk.cwd).toBe(store.stateDir);
    expect(onDisk.started_at).toBeTruthy();
    expect(existsSync(store.devLogPath(job.id))).toBe(true);
    expect(isPidAlive(record.pid)).toBe(true);

    const livePgid = readPgid(record.pid);
    expect(livePgid).toBe(record.pgid);
    const parentPgid = readPgid(process.pid);
    if (parentPgid !== undefined) {
      expect(livePgid).not.toBe(parentPgid);
    }

    const stopped = await stopDevServerRecord(store, job.id, onDisk, { graceMs: 400 });
    expect(stopped).toBe(true);
    expect(isPidAlive(record.pid)).toBe(false);
    expect(readDevServerRecord(store, job.id)?.stopped_at).toBeTruthy();
  });

  it("child spawned via the detached helper survives parent exit and can be probed and stopped", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    store.ensureDirs();
    const job = seedSopJob(store);
    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}`;
    const logPath = store.devLogPath(job.id);
    const recordPath = store.devServerPath(job.id);
    mkdirSync(dirname(logPath), { recursive: true });

    const fixture = fileURLToPath(new URL("./fixtures/detached-parent.mjs", import.meta.url));
    const parent = await new Promise<ChildProcess>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [fixture, logPath, recordPath, store.stateDir, process.execPath, "-e", HTTP_SERVER_JS],
        {
          cwd: store.stateDir,
          env: { ...process.env, PORT: String(port) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      child.on("error", reject);
      resolve(child);
    });

    const stdout = await new Promise<string>((resolve, reject) => {
      let out = "";
      let err = "";
      parent.stdout?.on("data", (chunk: Buffer) => {
        out += chunk.toString("utf8");
      });
      parent.stderr?.on("data", (chunk: Buffer) => {
        err += chunk.toString("utf8");
      });
      parent.on("close", (code) => {
        if (code === 0) resolve(out);
        else reject(new Error(`parent exited ${code}: ${err}`));
      });
    });

    const spawned = JSON.parse(stdout.trim()) as { pid: number; pgid: number };
    trackPid(spawned.pid);
    expect(isPidAlive(process.pid)).toBe(true);
    expect(isPidAlive(spawned.pid)).toBe(true);

    const persisted = JSON.parse(readFileSync(recordPath, "utf8")) as { pid: number; pgid: number };
    expect(persisted.pid).toBe(spawned.pid);

    writeDevServerRecord(store, job.id, {
      pid: spawned.pid,
      pgid: spawned.pgid,
      url,
      cwd: store.stateDir,
      started_at: new Date().toISOString(),
      ttl_minutes: 60,
    });

    await waitUntil(async () => {
      const probe = await probeDevServer({
        pid: spawned.pid,
        pgid: spawned.pgid,
        url,
      });
      return probe.alive;
    });

    const probe = await probeDevServer({ pid: spawned.pid, pgid: spawned.pgid, url });
    expect(probe.pid_alive).toBe(true);
    expect(probe.http_ok).toBe(true);
    expect(probe.alive).toBe(true);

    const stopped = await stopDevServerRecord(store, job.id, readDevServerRecord(store, job.id)!, {
      graceMs: 400,
    });
    expect(stopped).toBe(true);
    expect(isPidAlive(spawned.pid)).toBe(false);
  });
});

describe("probeDevServer", () => {
  it("reports HTTP + PID liveness and does not hang on a silent TCP server", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store);
    const { record, url } = await startHttpPreview(store, job.id);

    const live = await probeDevServer({ pid: record.pid, pgid: record.pgid, url });
    expect(live).toEqual({ alive: true, pid_alive: true, http_ok: true });

    const deadPid = await probeDevServer({ pid: 999_999_991, url });
    expect(deadPid.pid_alive).toBe(false);
    expect(deadPid.alive).toBe(false);

    const hanging = await new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
      const server = createServer((_socket) => {
        // Accept the connection and never respond.
      });
      server.listen(0, "127.0.0.1", () => resolve(server));
      server.on("error", reject);
    });
    try {
      const addr = hanging.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const started = Date.now();
      const hung = await probeDevServer({
        url: `http://127.0.0.1:${port}`,
        timeoutMs: 400,
      });
      expect(Date.now() - started).toBeLessThan(2500);
      expect(hung.http_ok).toBe(false);
      expect(hung.alive).toBe(false);
    } finally {
      hanging.close();
    }

    await stopDevServerRecord(store, job.id, record, { graceMs: 400 });
  });

  it("exposes dev_alive from status and delivery when a url or pid is present", async () => {
    const dir = makeTempDir();
    const ctx = makeCtx(dir);
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    const job = ctx.store.getJob("c-1")!;
    writeDelivery(ctx.store, "c-1", { dev_url: "http://127.0.0.1:1" });
    const { record, url } = await startHttpPreview(ctx.store, job.id);
    writeDelivery(ctx.store, "c-1", { dev_url: url, dev_pid: record.pid });

    const st = await statusCommand(["c-1"], ctx);
    expect(st.dev_url).toBe(url);
    expect(st.dev_pid).toBe(record.pid);
    expect(st.dev_alive).toBe(true);

    const del = await deliveryCommand(["c-1"], ctx);
    expect(del.dev_alive).toBe(true);
    expect(del.dev_url).toBe(url);

    await spawnCommand(["--tier", "low", "plain job"], ctx);
    const plain = await statusCommand(["c-2"], ctx);
    expect(plain.dev_alive).toBeUndefined();
    expect(plain.delivery_status).toBeUndefined();

    await stopDevServerRecord(ctx.store, job.id, record, { graceMs: 400 });
  });
});

describe("safe accept cleanup", () => {
  it("accept stops a tracked process group and records dev_stopped", async () => {
    const dir = makeTempDir();
    const ctx = makeCtx(dir);
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    const { record, url } = await startHttpPreview(ctx.store, "c-1");
    writeDelivery(ctx.store, "c-1", { dev_url: url });

    const accepted = await acceptCommand(["c-1", "--note", "Looks good"], ctx);
    expect(accepted.delivery_status).toBe("accepted");
    expect(accepted.dev_stopped).toBe(true);
    expect(accepted.dev_pid).toBe(record.pid);
    expect(accepted.dev_url).toBe(url);
    expect(isPidAlive(record.pid)).toBe(false);
    expect(readDevServerRecord(ctx.store, "c-1")?.stopped_at).toBeTruthy();
  });

  it("does not kill an untracked pid from delivery.json", async () => {
    const dir = makeTempDir();
    const ctx = makeCtx(dir);
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship"], ctx);

    const decoy = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    const decoyPid = decoy.pid;
    expect(decoyPid).toBeDefined();
    trackPid(decoyPid!);
    await waitUntil(() => isPidAlive(decoyPid!));

    writeDelivery(ctx.store, "c-1", {
      dev_url: "http://127.0.0.1:9",
      dev_pid: decoyPid,
    });

    const accepted = await acceptCommand(["c-1"], ctx);
    expect(accepted.delivery_status).toBe("accepted");
    expect(accepted.dev_stopped).toBeUndefined();
    expect(isPidAlive(decoyPid!)).toBe(true);

    const result = await stopTrackedDevServerForJob(ctx.store.getJob("c-1")!, ctx.store);
    expect(result.tracked).toBe(false);
    expect(result.stopped).toBe(false);
    expect(isPidAlive(decoyPid!)).toBe(true);
  });

  it("does not kill a mismatched delivery pid when a different process is tracked", async () => {
    const dir = makeTempDir();
    const ctx = makeCtx(dir);
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship"], ctx);
    const { record, url } = await startHttpPreview(ctx.store, "c-1");

    const decoy = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    const decoyPid = decoy.pid!;
    trackPid(decoyPid);
    await waitUntil(() => isPidAlive(decoyPid));

    writeDelivery(ctx.store, "c-1", { dev_url: url, dev_pid: decoyPid });

    const accepted = await acceptCommand(["c-1"], ctx);
    expect(accepted.dev_stopped).toBeUndefined();
    expect(isPidAlive(record.pid)).toBe(true);
    expect(isPidAlive(decoyPid)).toBe(true);

    await stopDevServerRecord(ctx.store, "c-1", record, { graceMs: 400 });
  });

  it("SIGKILL follows SIGTERM for a process that ignores SIGTERM", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    const job = seedSopJob(store);
    const record = startDetachedDevServer({
      store,
      jobId: job.id,
      command: process.execPath,
      args: ["-e", IGNORE_SIGTERM_JS],
      cwd: store.stateDir,
      url: "http://127.0.0.1:9",
      ttlMinutes: 60,
    });
    trackPid(record.pid);
    await waitUntil(() => isPidAlive(record.pid));

    const stopped = await stopDevServerRecord(store, job.id, record, { graceMs: 80 });
    expect(stopped).toBe(true);
    expect(isPidAlive(record.pid)).toBe(false);
  });
});

describe("expired TTL cleanup", () => {
  it("stops expired tracked servers and leaves unexpired ones running", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: join(dir, "state") });
    const expiredJob = seedSopJob(store);
    const liveJob = seedSopJob(store);

    const expired = await startHttpPreview(store, expiredJob.id);
    const live = await startHttpPreview(store, liveJob.id);
    const now = new Date("2026-12-25T12:00:00.000Z");

    writeDevServerRecord(store, expiredJob.id, {
      ...expired.record,
      started_at: "2020-01-01T00:00:00.000Z",
      ttl_minutes: 60,
    });
    writeDevServerRecord(store, liveJob.id, {
      ...live.record,
      started_at: "2026-12-25T11:30:00.000Z",
      ttl_minutes: 60,
    });

    expect(isDevServerExpired(readDevServerRecord(store, expiredJob.id)!, now)).toBe(true);
    expect(isDevServerExpired(readDevServerRecord(store, liveJob.id)!, now)).toBe(false);

    const result = await cleanupExpiredDevServers(store, {
      now: () => now,
      graceMs: 400,
    });
    expect(result.stopped).toContain(expiredJob.id);
    expect(result.stopped).not.toContain(liveJob.id);
    expect(isPidAlive(expired.record.pid)).toBe(false);
    expect(isPidAlive(live.record.pid)).toBe(true);

    await stopDevServerRecord(store, liveJob.id, live.record, { graceMs: 400 });
  });

  it("crew-axi cleanup and default ttl of 60 never invoke git", async () => {
    const dir = makeTempDir();
    const ctx = makeCtx(dir);
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship"], ctx);

    const loaded = loadConfig({ homeDir: dir, cwd: dir });
    expect(loaded.config.dev_ttl_minutes).toBe(60);

    const started = await devStartCommand(
      [
        "c-1",
        "--url",
        "http://127.0.0.1:9",
        "--ttl",
        "1",
        "--",
        process.execPath,
        "-e",
        "setInterval(() => {}, 1000)",
      ],
      ctx,
    );
    trackPid(started.pid as number);
    expect(started.ttl_minutes).toBe(1);

    const record = readDevServerRecord(ctx.store, "c-1")!;
    writeDevServerRecord(ctx.store, "c-1", {
      ...record,
      started_at: "2020-01-01T00:00:00.000Z",
    });

    const cleaned = await cleanupCommand([], ctx);
    const stopped = cleaned.stopped as string[];
    expect(stopped).toContain("c-1");
    expect(isPidAlive(started.pid as number)).toBe(false);

    expect(readFileSync(ctx.store.devServerPath("c-1"), "utf8")).not.toMatch(/git /);
  });
});
