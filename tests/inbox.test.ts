import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpxClient } from "../src/acpx.js";
import { createAppContext } from "../src/commands/context.js";
import { allocateDeliveryVersion } from "../src/delivery.js";
import {
  inboxDeepLink,
  isInboxItem,
  listInboxItems,
  parseInboxLocation,
} from "../src/inbox.js";
import { PueueClient } from "../src/pueue.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, JobRecord } from "../src/types.js";
import { startConfigUiServer, type StartedUiServer } from "../src/ui/server.js";

const ROOT = join(import.meta.dirname, "..");

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function readSrc(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function createMockPueue() {
  let seq = 10;
  const tasks: Record<string, { id: number; status: unknown }> = {};
  const exec: ExecFn = vi.fn(async (_cmd, args) => {
    if (args[0] === "--version") {
      return { exitCode: 0, stdout: "pueue 4.0.5", stderr: "" };
    }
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
    if (args[0] === "kill" || args[0] === "parallel" || args[0] === "group") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "{}", stderr: "" };
  });
  return new PueueClient({ exec });
}

function createMockAcpx() {
  const exec: ExecFn = vi.fn(async (_cmd, args) => {
    if (args[0] === "--version") {
      return { exitCode: 0, stdout: "0.13.1", stderr: "" };
    }
    return { exitCode: 0, stdout: "done", stderr: "" };
  });
  return new AcpxClient({ exec });
}

describe("Crew Inbox", () => {
  const dirs: string[] = [];
  const servers: StartedUiServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), "crew-axi-inbox-"));
    dirs.push(dir);
    return dir;
  }

  function baseJob(partial: Partial<JobRecord> & Pick<JobRecord, "id" | "prompt">): JobRecord {
    return {
      tier: "low",
      prompt_path: `/tmp/${partial.id}.txt`,
      output_path: `/tmp/${partial.id}.out`,
      cwd: "/tmp",
      mode: "session",
      read_only: false,
      timeout: 300,
      created_at: "2026-12-25T08:00:00.000Z",
      status: "done",
      attempts: [],
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "delivered",
      delivery_version: 1,
      inbox_required: true,
      session_name: `crew-${partial.id}`,
      ...partial,
    };
  }

  function writeDelivery(store: JobStore, job: JobRecord, extras?: Record<string, unknown>) {
    const version = job.delivery_version ?? 1;
    const alloc = allocateDeliveryVersion(store, job.id, version);
    mkdirSync(join(alloc.versionDir, "screenshots"), { recursive: true });
    writeFileSync(join(alloc.versionDir, "screenshots", "ui.png"), PNG_1X1);
    writeFileSync(
      alloc.deliveryJsonPath,
      `${JSON.stringify(
        {
          version,
          summary: extras?.summary ?? `${job.id} ready`,
          status: "ready",
          created_at: job.created_at,
          dev_url: "http://localhost:5173",
          screenshots: [{ path: "screenshots/ui.png", label: "ui" }],
          checks: [{ name: "typecheck", status: "pass" }],
          diff_stat: "2 files changed",
          ...extras,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  it("parseInboxLocation reads hash and query deep links", () => {
    expect(parseInboxLocation("#inbox/c-9", "")).toEqual({ inbox: true, jobId: "c-9" });
    expect(parseInboxLocation("#inbox/c-9", "?tab=jobs")).toEqual({ inbox: true, jobId: "c-9" });
    expect(parseInboxLocation("", "?tab=inbox&job=c-4")).toEqual({ inbox: true, jobId: "c-4" });
    expect(parseInboxLocation("#inbox", "?tab=inbox&job=c-4")).toEqual({
      inbox: true,
      jobId: "c-4",
    });
    expect(parseInboxLocation("#inbox/c-1", "?tab=inbox&job=c-2")).toEqual({
      inbox: true,
      jobId: "c-1",
    });
    expect(parseInboxLocation("", "?tab=jobs")).toEqual({ inbox: false });
    expect(parseInboxLocation("#stats", "")).toEqual({ inbox: false });
    expect(inboxDeepLink("c-12")).toBe("#inbox/c-12");
  });

  it("orders pending cards newest-first and puts deferred at the back", () => {
    const store = new JobStore({ stateDir: makeTempDir() });
    store.saveJob(
      baseJob({
        id: "c-1",
        prompt: "Oldest pending",
        created_at: "2026-12-25T08:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-2",
        prompt: "Newest pending",
        created_at: "2026-12-25T10:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-3",
        prompt: "Deferred",
        created_at: "2026-12-25T11:00:00.000Z",
        deferred_at: "2026-12-25T12:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-4",
        prompt: "Validation failed",
        created_at: "2026-12-25T09:00:00.000Z",
        delivery_status: "validation_failed",
        delivery_errors: ["delivery.json is missing"],
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-5",
        prompt: "Accepted",
        delivery_status: "accepted",
        inbox_required: false,
        accepted_at: "2026-12-25T12:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-6",
        prompt: "Direct SOP",
        sop_delivery_mode: "direct",
        inbox_required: false,
      }),
    );
    store.saveJob({
      id: "c-7",
      tier: "low",
      prompt: "Plain job",
      prompt_path: "/tmp/c-7.txt",
      output_path: "/tmp/c-7.out",
      cwd: "/tmp",
      mode: "exec",
      read_only: true,
      timeout: 60,
      created_at: "2026-12-25T13:00:00.000Z",
      status: "done",
      attempts: [],
    });

    const items = listInboxItems(store);
    expect(items.map((item) => item.job_id)).toEqual(["c-2", "c-4", "c-1", "c-3"]);
    expect(items.every((item) => item.source === "local")).toBe(true);
    expect(items.find((item) => item.job_id === "c-3")?.deferred_at).toBe(
      "2026-12-25T12:00:00.000Z",
    );
    expect(items.find((item) => item.job_id === "c-2")?.deep_link).toBe("#inbox/c-2");
    expect(isInboxItem(store.getJob("c-5")!)).toBe(false);
    expect(isInboxItem(store.getJob("c-7")!)).toBe(false);
  });

  it("lists Inbox via GET /api/inbox with delivery payload and deep_link", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const store = new JobStore({ stateDir: makeTempDir() });
    const job = baseJob({
      id: "c-10",
      prompt: "Ship the settings toggle with screenshots",
      cwd,
      created_at: "2026-12-25T08:10:00.000Z",
    });
    store.saveJob(job);
    writeDelivery(store, job, { summary: "Toggle ships." });

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "no pueue" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const res = await fetch(`${started.url}/api/inbox`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      count: number;
      items: Array<{
        job_id: string;
        title: string;
        sop_name?: string;
        delivery_status?: string;
        delivery: { summary: string; dev_url?: string } | null;
        source: string;
        deep_link: string;
      }>;
    };
    expect(body.count).toBe(1);
    expect(body.items[0]).toMatchObject({
      job_id: "c-10",
      sop_name: "Development",
      delivery_status: "delivered",
      source: "local",
      deep_link: "#inbox/c-10",
    });
    expect(body.items[0].title).toContain("Ship the settings toggle");
    expect(body.items[0].delivery?.summary).toBe("Toggle ships.");
    expect(body.items[0].delivery?.dev_url).toBe("http://localhost:5173");
  });

  it("defers a card to the back so the next pending card surfaces", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const store = new JobStore({ stateDir: makeTempDir() });
    store.saveJob(
      baseJob({
        id: "c-1",
        prompt: "First",
        cwd,
        created_at: "2026-12-25T08:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-2",
        prompt: "Second",
        cwd,
        created_at: "2026-12-25T09:00:00.000Z",
      }),
    );
    store.saveJob(
      baseJob({
        id: "c-3",
        prompt: "Third",
        cwd,
        created_at: "2026-12-25T10:00:00.000Z",
      }),
    );

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      now: () => new Date("2026-12-25T12:00:00.000Z"),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const before = (await (await fetch(`${started.url}/api/inbox`)).json()) as {
      items: Array<{ job_id: string }>;
    };
    expect(before.items.map((item) => item.job_id)).toEqual(["c-3", "c-2", "c-1"]);

    const deferRes = await fetch(`${started.url}/api/inbox/c-3/defer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(deferRes.status).toBe(200);
    const deferred = (await deferRes.json()) as {
      ok: boolean;
      inbox: { items: Array<{ job_id: string; deferred_at?: string }> };
    };
    expect(deferred.ok).toBe(true);
    expect(deferred.inbox.items.map((item) => item.job_id)).toEqual(["c-2", "c-1", "c-3"]);
    expect(deferred.inbox.items[2].deferred_at).toBe("2026-12-25T12:00:00.000Z");
    expect(store.getJob("c-3")?.deferred_at).toBe("2026-12-25T12:00:00.000Z");
  });

  it("accepts a card, clears inbox_required, and never pushes or deploys", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const store = new JobStore({ stateDir: makeTempDir() });
    const job = baseJob({
      id: "c-1",
      prompt: "Ready for accept",
      cwd,
    });
    store.saveJob(job);
    writeDelivery(store, job);

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      now: () => new Date("2026-12-25T12:30:00.000Z"),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const res = await fetch(`${started.url}/api/inbox/c-1/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Looks good" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      result: { delivery_status: string; inbox_required: boolean; accepted_note?: string };
      inbox: { count: number; items: Array<{ job_id: string }> };
    };
    expect(body.ok).toBe(true);
    expect(body.result.delivery_status).toBe("accepted");
    expect(body.result.inbox_required).toBe(false);
    expect(body.result.accepted_note).toBe("Looks good");
    expect(body.inbox.count).toBe(0);
    expect(body.inbox.items).toEqual([]);

    const saved = store.getJob("c-1")!;
    expect(saved.delivery_status).toBe("accepted");
    expect(saved.inbox_required).toBe(false);
    expect(saved.accepted_at).toBe("2026-12-25T12:30:00.000Z");
    expect(saved.accepted_note).toBe("Looks good");

    const acceptSrc = readSrc("src/commands/accept.ts");
    const inboxSrc = readSrc("src/inbox.ts");
    const serverSrc = readSrc("src/ui/server.ts");
    for (const src of [acceptSrc, inboxSrc, serverSrc]) {
      expect(src).not.toMatch(/git push|git merge|deploy to prod/i);
    }
  });

  it("revise validates non-empty feedback and transitions to revision_requested", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const store = new JobStore({ stateDir: makeTempDir() });
    const job = baseJob({
      id: "c-1",
      prompt: "Needs a revision",
      cwd,
    });
    store.saveJob(job);
    writeDelivery(store, job);

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
      now: () => new Date("2026-12-25T13:00:00.000Z"),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const empty = await fetch(`${started.url}/api/inbox/c-1/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback: "   " }),
    });
    expect(empty.status).toBe(400);
    const emptyBody = (await empty.json()) as { error: string };
    expect(emptyBody.error.toLowerCase()).toContain("feedback");
    expect(store.getJob("c-1")?.delivery_status).toBe("delivered");
    expect(store.getJob("c-1")?.inbox_required).toBe(true);

    const missing = await fetch(`${started.url}/api/inbox/c-1/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(missing.status).toBe(400);

    const ok = await fetch(`${started.url}/api/inbox/c-1/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback: "Fix the padding on the toggle" }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      ok: boolean;
      result: { delivery_status: string; delivery_version: number };
      inbox: { items: Array<{ job_id: string }> };
    };
    expect(body.ok).toBe(true);
    expect(body.result.delivery_status).toBe("revision_requested");
    expect(body.result.delivery_version).toBe(2);
    expect(body.inbox.items.find((item) => item.job_id === "c-1")).toBeUndefined();

    const parent = store.getJob("c-1")!;
    expect(parent.delivery_status).toBe("revision_requested");
    expect(parent.revision_feedback).toBe("Fix the padding on the toggle");
    expect(parent.inbox_required).toBe(false);
    expect(parent.delivery_version).toBe(2);
  });

  it("returns 404 for unknown inbox ids", async () => {
    const ctx = createAppContext({
      homeDir: makeTempDir(),
      cwd: makeTempDir(),
      store: new JobStore({ stateDir: makeTempDir() }),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const res = await fetch(`${started.url}/api/inbox/c-999/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(404);
  });

  it("wires Inbox deep-links and keeps Jobs → Delivery read-only", () => {
    const app = readSrc("ui/src/App.tsx");
    expect(app).toContain("parseInboxLocation");
    expect(app).toContain("inboxHash");
    expect(app).toContain("#inbox");
    expect(app).toContain('tab === "inbox"');
    expect(app).toContain("InboxView");
    expect(app).not.toMatch(/steer input|chat box|create-task/i);

    const route = readSrc("ui/src/lib/inbox-route.ts");
    expect(route).toContain("tab === \"inbox\"");
    expect(route).toContain("#inbox");
    expect(route).toContain("job");

    const theme = readSrc("ui/src/lib/theme.ts");
    expect(theme).toContain('"inbox"');

    const header = readSrc("ui/src/components/Header.tsx");
    expect(header).toContain('value: "inbox"');
    expect(header).toContain("inboxCount");

    const inboxView = readSrc("ui/src/components/InboxView.tsx");
    expect(inboxView).toContain("inboxAccept");
    expect(inboxView).toContain("inboxRevise");
    expect(inboxView).toContain("inboxDefer");
    expect(inboxView).toContain("<textarea");
    expect(inboxView).not.toMatch(/steer|chat box|create-task/i);

    const jobs = readSrc("ui/src/components/JobsView.tsx");
    const delivery = readSrc("ui/src/components/DeliveryView.tsx");
    for (const src of [jobs, delivery]) {
      expect(src).not.toContain("inboxAccept");
      expect(src).not.toContain("apiInbox");
      expect(src).not.toMatch(/<(input|textarea)\b/);
      expect(src.toLowerCase()).not.toMatch(/steer|chat input|prompt box/);
    }
    expect(jobs).toContain("DeliveryView");
    expect(delivery).not.toContain("onAccept");
    expect(delivery).not.toContain("onRevise");
    expect(delivery).not.toContain("onDefer");
    expect(inboxView).toContain("inboxRestartDev");
    expect(inboxView).toContain("inboxDevRunning");
    expect(inboxView).toContain("onRestartDev");
    expect(app).toContain("apiRestartDev");
    for (const src of [jobs, delivery]) {
      expect(src).not.toContain("inboxRestartDev");
      expect(src).not.toContain("apiRestartDev");
      expect(src).not.toContain("onRestartDev");
    }
  });
});
