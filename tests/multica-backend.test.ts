import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpxClient } from "../src/acpx.js";
import { acceptCommand } from "../src/commands/accept.js";
import { cancelCommand } from "../src/commands/cancel.js";
import { createAppContext } from "../src/commands/context.js";
import { reviseCommand } from "../src/commands/revise.js";
import { parseSpawnArgs, spawnCommand } from "../src/commands/spawn.js";
import { statusCommand } from "../src/commands/status.js";
import { syncCommand } from "../src/commands/sync.js";
import { isMulticaEnabled, loadConfig } from "../src/config.js";
import { listInboxItems } from "../src/inbox.js";
import {
  computeMulticaDedupKey,
  loadMulticaMap,
  reconcileMulticaJobs,
  renderIssueBody,
} from "../src/multica-backend.js";
import { MulticaAdapter } from "../src/multica.js";
import { PueueClient } from "../src/pueue.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, ExecResult, MulticaConfig } from "../src/types.js";
import { startConfigUiServer, type StartedUiServer } from "../src/ui/server.js";

const ROOT = join(import.meta.dirname, "..");

const tempDirs: string[] = [];
const servers: StartedUiServer[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-mcb-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function jsonResult(body: unknown): ExecResult {
  return { exitCode: 0, stdout: JSON.stringify(body), stderr: "" };
}

function stripOutputFlag(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--output") {
      i += 1;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

interface FakeIssue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  status: string;
  url: string;
  assignee?: string;
  project?: string;
}

interface FakeRun {
  id: string;
  status: string;
  agent?: string;
}

function createFakeMultica() {
  let issueSeq = 0;
  let runSeq = 0;
  const issues = new Map<string, FakeIssue>();
  const comments = new Map<string, string[]>();
  const runs = new Map<string, FakeRun[]>();
  const calls: string[][] = [];
  let createCount = 0;
  let cancelCount = 0;

  const byKey = (token: string): FakeIssue | undefined => {
    for (const issue of issues.values()) {
      if (issue.identifier === token || issue.id === token) return issue;
    }
    return undefined;
  };

  const complete = (token: string, delivery?: Record<string, unknown>) => {
    const issue = byKey(token);
    if (!issue) throw new Error(`unknown issue ${token}`);
    issue.status = "in_review";
    const list = runs.get(issue.identifier) ?? [];
    if (list.length === 0) {
      list.push({ id: `run-${++runSeq}`, status: "succeeded" });
    } else {
      list[0] = { ...list[0], status: "succeeded" };
    }
    runs.set(issue.identifier, list);
    if (delivery) {
      const fence = ["```delivery.json", JSON.stringify(delivery), "```"].join("\n");
      comments.set(issue.identifier, [...(comments.get(issue.identifier) ?? []), fence]);
    }
  };

  const exec: ExecFn = async (command, args) => {
    if (command !== "multica") {
      return { exitCode: 1, stdout: "", stderr: `unexpected bin ${command}` };
    }
    const argv = stripOutputFlag(args);
    calls.push(argv);
    if (argv[0] === "version") return jsonResult({ version: "0.11.23" });
    if (argv[0] === "auth") return jsonResult({ authenticated: true });
    if (argv[0] === "workspace") return jsonResult({ slug: "acme" });
    if (argv[0] !== "issue") {
      return { exitCode: 1, stdout: "", stderr: `unexpected ${argv.join(" ")}` };
    }
    const sub = argv[1];
    if (sub === "search") {
      const query = argv[2] ?? "";
      const matched = [...issues.values()].filter(
        (issue) =>
          issue.description.includes(query) ||
          issue.title.includes(query) ||
          issue.identifier.includes(query),
      );
      return jsonResult({ issues: matched });
    }
    if (sub === "create") {
      createCount += 1;
      const title = flagValue(argv, "--title") ?? "untitled";
      const descFile = flagValue(argv, "--description-file");
      const description = descFile ? readFileSync(descFile, "utf8") : "";
      issueSeq += 1;
      const identifier = `MUL-${issueSeq}`;
      const issue: FakeIssue = {
        id: `uuid-${issueSeq}`,
        identifier,
        title,
        description,
        status: "todo",
        url: `https://app.multica.ai/acme/${identifier}`,
        assignee: flagValue(argv, "--assignee"),
        project: flagValue(argv, "--project"),
      };
      issues.set(identifier, issue);
      comments.set(identifier, []);
      runs.set(identifier, []);
      return jsonResult(issue);
    }
    if (sub === "get") {
      const issue = byKey(argv[2] ?? "");
      if (!issue) return { exitCode: 1, stdout: "", stderr: "not found" };
      return jsonResult(issue);
    }
    if (sub === "comment" && argv[2] === "add") {
      const issue = byKey(argv[3] ?? "");
      if (!issue) return { exitCode: 1, stdout: "", stderr: "not found" };
      const file = flagValue(argv, "--content-file");
      const body = file ? readFileSync(file, "utf8") : flagValue(argv, "--content") ?? "";
      comments.set(issue.identifier, [...(comments.get(issue.identifier) ?? []), body]);
      return jsonResult({ ok: true });
    }
    if (sub === "comment" && argv[2] === "list") {
      const issue = byKey(argv[3] ?? "");
      const bodies = issue ? (comments.get(issue.identifier) ?? []) : [];
      return jsonResult({ comments: bodies.map((content) => ({ content })) });
    }
    if (sub === "assign") {
      const issue = byKey(argv[2] ?? "");
      if (!issue) return { exitCode: 1, stdout: "", stderr: "not found" };
      const agent = flagValue(argv, "--to");
      issue.assignee = agent;
      issue.status = "in_progress";
      runSeq += 1;
      const run: FakeRun = { id: `run-${runSeq}`, status: "running", agent };
      runs.set(issue.identifier, [run, ...(runs.get(issue.identifier) ?? [])]);
      return jsonResult({ ...issue, run });
    }
    if (sub === "rerun") {
      const issue = byKey(argv[2] ?? "");
      if (!issue) return { exitCode: 1, stdout: "", stderr: "not found" };
      issue.status = "in_progress";
      runSeq += 1;
      const run: FakeRun = { id: `run-${runSeq}`, status: "running", agent: issue.assignee };
      runs.set(issue.identifier, [run, ...(runs.get(issue.identifier) ?? [])]);
      return jsonResult({ ...issue, run });
    }
    if (sub === "status") {
      const issue = byKey(argv[2] ?? "");
      if (!issue) return { exitCode: 1, stdout: "", stderr: "not found" };
      issue.status = argv[3] ?? issue.status;
      return jsonResult(issue);
    }
    if (sub === "runs") {
      const issue = byKey(argv[2] ?? "");
      const list = issue ? (runs.get(issue.identifier) ?? []) : [];
      const active = argv.includes("--active")
        ? list.filter((run) => ["running", "queued", "dispatched"].includes(run.status))
        : list;
      return jsonResult({ runs: active });
    }
    if (sub === "cancel-task") {
      cancelCount += 1;
      const issue = byKey(flagValue(argv, "--issue") ?? argv[3] ?? "");
      if (issue) {
        const list = (runs.get(issue.identifier) ?? []).map((run) =>
          run.id === argv[2] || run.status === "running" ? { ...run, status: "cancelled" } : run,
        );
        runs.set(issue.identifier, list);
      }
      return jsonResult({ ok: true });
    }
    return { exitCode: 1, stdout: "", stderr: `unexpected issue ${argv.join(" ")}` };
  };

  return {
    exec,
    issues,
    comments,
    runs,
    calls,
    complete,
    get createCount() {
      return createCount;
    },
    get cancelCount() {
      return cancelCount;
    },
  };
}

function createMockPueue() {
  let seq = 10;
  const tasks: Record<string, { id: number; status: unknown }> = {};
  const exec: ExecFn = vi.fn(async (_cmd, args) => {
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
    if (args[0] === "kill" || args[0] === "parallel" || args[0] === "group" || args[0] === "wait") {
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 0, stdout: "{}", stderr: "" };
  });
  return new PueueClient({ exec });
}

function createMockAcpx() {
  const exec: ExecFn = vi.fn(async (_cmd, args) => {
    if (args[0] === "--version") return { exitCode: 0, stdout: "0.13.1", stderr: "" };
    return { exitCode: 0, stdout: "done", stderr: "" };
  });
  return new AcpxClient({ exec });
}

function writeMulticaConfig(home: string, extra?: string): void {
  mkdirSync(join(home, ".config", "crew-axi"), { recursive: true });
  writeFileSync(
    join(home, ".config", "crew-axi", "config.yaml"),
    [
      "multica:",
      "  enabled: true",
      "  workspace: acme",
      "  default_project: website",
      "  default_agent: backend",
      extra ?? "",
      "tiers:",
      "  low:",
      "    - grok-build:grok-4.5",
    ].join("\n"),
    "utf8",
  );
}

function deliveryPayload(version = 1): Record<string, unknown> {
  return {
    version,
    summary: "Shipped the review notes.",
    status: "ready",
    created_at: "2026-12-25T12:00:00.000Z",
  };
}

function ctxFor(home: string, cwd: string, exec: ExecFn) {
  return createAppContext({
    homeDir: home,
    cwd,
    stateDir: join(home, "state"),
    exec,
    pueue: createMockPueue(),
    acpx: createMockAcpx(),
    selfBin: ["node", "crew-axi.js"],
  });
}

describe("Epic C2–C4 Multica backend", () => {
  it("stays 100% standalone when Multica is disabled (zero CLI calls)", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const calls: string[][] = [];
    const exec: ExecFn = async (command, args) => {
      calls.push([command, ...args]);
      throw new Error(`Multica must not be invoked: ${command}`);
    };
    const ctx = ctxFor(home, cwd, exec);
    expect(isMulticaEnabled(ctx.config)).toBe(false);

    const spawned = await spawnCommand(["--tier", "low", "Scan the repo"], ctx);
    expect(spawned.id).toBe("c-1");
    expect(spawned.backend).toBeUndefined();
    expect(spawned.status).toBe("queued");
    const job = ctx.store.getJob("c-1")!;
    expect(job.source).not.toBe("multica");
    expect(job.pueue_id).toBeDefined();
    expect(calls.some((row) => row[0] === "multica")).toBe(false);

    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);
    const jobsRes = await fetch(`${started.url}/api/jobs`);
    expect(jobsRes.status).toBe(200);
    const body = (await jobsRes.json()) as { jobs: Array<{ id: string; source?: string }> };
    expect(body.jobs[0].id).toBe("c-1");
    expect(body.jobs[0].source).toBeUndefined();
    expect(calls.some((row) => row[0] === "multica")).toBe(false);
  });

  it("createIssue dedups by marker so retries never open a second Issue", async () => {
    const fake = createFakeMultica();
    const adapter = new MulticaAdapter({ exec: fake.exec });
    const cfg: MulticaConfig = {
      enabled: true,
      workspace: "acme",
      default_agent: "backend",
    };
    const input = {
      title: "Fix padding",
      description: "## Task\n\nFix padding",
      agent: "backend",
      dedupKey: "crew-axi:job:c-1",
    };
    const first = await adapter.createIssue(cfg, input);
    const second = await adapter.createIssue(cfg, input);
    expect(first.identifier ?? first.id).toBe("MUL-1");
    expect(second.identifier ?? second.id).toBe("MUL-1");
    expect(fake.createCount).toBe(1);
    expect(first.url).toContain("MUL-1");
    expect(fake.issues.get("MUL-1")?.description).toContain("<!-- crew-axi-dedup: crew-axi:job:c-1 -->");
    expect(JSON.stringify(fake.calls)).not.toMatch(/factory|slot/i);
  });

  it("persists 1 Job : 1 Issue across revise Runs and recovers after restart", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);

    const spawned = await spawnCommand(
      ["--tier", "low", "--sop", "review", "--delivery-mode", "inbox", "--backend", "multica", "Audit the toggle"],
      ctx,
    );
    expect(spawned.id).toBe("c-1");
    expect(spawned.backend).toBe("multica");
    expect(spawned.multica_issue_id).toBe("MUL-1");
    expect(spawned.multica_issue_url).toBe("https://app.multica.ai/acme/MUL-1");
    expect(fake.createCount).toBe(1);

    const job = ctx.store.getJob("c-1")!;
    expect(job.source).toBe("multica");
    expect(job.multica_dedup_key).toBe("crew-axi:job:c-1");
    expect(job.pueue_id).toBeUndefined();
    const map = loadMulticaMap(ctx.store);
    expect(map.by_job["c-1"]?.issue_id).toBe("MUL-1");
    expect(map.by_issue["MUL-1"]).toBe("c-1");

    fake.complete("MUL-1", deliveryPayload(1));
    await syncCommand(["c-1"], ctx);
    const revised = await reviseCommand(["c-1", "Add a dark screenshot"], ctx);
    expect(revised.id).toBe("c-1");
    expect(revised.multica_issue_id).toBe("MUL-1");
    expect(revised.delivery_version).toBe(2);
    expect(revised.delivery_status).toBe("revision_requested");
    expect(fake.createCount).toBe(1);
    expect(fake.comments.get("MUL-1")?.some((c) => c.includes("Add a dark screenshot"))).toBe(true);
    expect((fake.runs.get("MUL-1") ?? []).length).toBeGreaterThanOrEqual(2);

    const store2 = new JobStore({ stateDir: ctx.store.stateDir });
    const recovered = store2.getJob("c-1")!;
    expect(recovered.multica_issue_id).toBe("MUL-1");
    await reconcileMulticaJobs(
      store2,
      new MulticaAdapter({ exec: fake.exec }),
      loadConfig({ homeDir: home, cwd }).config.multica!,
    );
    expect(fake.createCount).toBe(1);
    expect(store2.getJob("c-1")?.multica_issue_id).toBe("MUL-1");
    expect(loadMulticaMap(store2).by_job["c-1"]?.issue_id).toBe("MUL-1");
  });

  it("spawn --backend multica → sync → unified Crew Inbox with source multica", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);

    const spawned = await spawnCommand(
      [
        "--tier",
        "low",
        "--sop",
        "review",
        "--delivery-mode",
        "inbox",
        "--backend",
        "multica",
        "Review the header spacing",
      ],
      ctx,
    );
    expect(spawned.multica_issue_id).toBe("MUL-1");
    expect(listInboxItems(ctx.store)).toEqual([]);

    fake.complete("MUL-1", deliveryPayload(1));
    const synced = await statusCommand(["c-1"], ctx);
    expect(synced.status).toBe("done");
    expect(synced.delivery_status).toBe("delivered");
    expect(synced.inbox_required).toBe(true);
    expect(synced.source).toBe("multica");
    expect(synced.external_url).toBe("https://app.multica.ai/acme/MUL-1");

    const inbox = listInboxItems(ctx.store);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      job_id: "c-1",
      source: "multica",
      external_url: "https://app.multica.ai/acme/MUL-1",
      delivery_status: "delivered",
    });
    expect(inbox[0].delivery?.summary).toBe("Shipped the review notes.");

    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);
    const jobsRes = await fetch(`${started.url}/api/jobs`);
    const jobsBody = (await jobsRes.json()) as {
      jobs: Array<{
        id: string;
        source?: string;
        external_url?: string;
        multica_issue_id?: string;
      }>;
    };
    expect(jobsBody.jobs[0]).toMatchObject({
      id: "c-1",
      source: "multica",
      external_url: "https://app.multica.ai/acme/MUL-1",
      multica_issue_id: "MUL-1",
    });
    const inboxRes = await fetch(`${started.url}/api/inbox`);
    const inboxBody = (await inboxRes.json()) as {
      count: number;
      items: Array<{ source: string; external_url?: string }>;
    };
    expect(inboxBody.count).toBe(1);
    expect(inboxBody.items[0].source).toBe("multica");
    expect(inboxBody.items[0].external_url).toContain("MUL-1");
  });

  it("accept marks the Multica Issue done and clears Inbox", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);

    await spawnCommand(
      ["--tier", "low", "--sop", "review", "--delivery-mode", "inbox", "--backend", "multica", "Ship it"],
      ctx,
    );
    fake.complete("MUL-1", deliveryPayload(1));
    await syncCommand(["c-1"], ctx);
    expect(listInboxItems(ctx.store)).toHaveLength(1);

    const accepted = await acceptCommand(["c-1", "--note", "Looks good"], ctx);
    expect(accepted.delivery_status).toBe("accepted");
    expect(accepted.inbox_required).toBe(false);
    expect(fake.issues.get("MUL-1")?.status).toBe("done");
    expect(ctx.store.getJob("c-1")?.delivery_status).toBe("accepted");
    expect(listInboxItems(ctx.store)).toEqual([]);
  });

  it("cancel stops the active Multica run", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);

    await spawnCommand(["--tier", "low", "--backend", "multica", "Long running task"], ctx);
    expect(ctx.store.getJob("c-1")?.status).toBe("running");
    const cancelled = await cancelCommand(["c-1"], ctx);
    expect((cancelled.cancelled as Array<{ outcome: string }>)[0].outcome).toBe("cancelled");
    expect(ctx.store.getJob("c-1")?.status).toBe("killed");
    expect(fake.cancelCount).toBeGreaterThanOrEqual(1);
    expect(fake.createCount).toBe(1);
  });

  it("honors --backend local even when Multica is enabled", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);
    const spawned = await spawnCommand(
      ["--tier", "low", "--backend", "local", "Stay on Pueue"],
      ctx,
    );
    expect(spawned.backend).toBeUndefined();
    expect(ctx.store.getJob("c-1")?.pueue_id).toBeDefined();
    expect(ctx.store.getJob("c-1")?.source).not.toBe("multica");
    expect(fake.createCount).toBe(0);
  });

  it("uses Multica when enabled even without --backend", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);
    const spawned = await spawnCommand(["--tier", "low", "Enabled default"], ctx);
    expect(spawned.backend).toBe("multica");
    expect(spawned.multica_issue_id).toBe("MUL-1");
    expect(fake.createCount).toBe(1);
  });

  it("Inbox revise reuses the same Issue (POST /api/inbox/:id/revise)", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    writeMulticaConfig(home);
    const fake = createFakeMultica();
    const ctx = ctxFor(home, cwd, fake.exec);
    await spawnCommand(
      ["--tier", "low", "--sop", "review", "--delivery-mode", "inbox", "--backend", "multica", "Card copy"],
      ctx,
    );
    fake.complete("MUL-1", deliveryPayload(1));
    await syncCommand(["c-1"], ctx);

    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);
    const res = await fetch(`${started.url}/api/inbox/c-1/revise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback: "Tighten the headline" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      result: { multica_issue_id?: string; delivery_version?: number };
      inbox: { count: number };
    };
    expect(body.ok).toBe(true);
    expect(body.result.multica_issue_id).toBe("MUL-1");
    expect(body.result.delivery_version).toBe(2);
    expect(body.inbox.count).toBe(0);
    expect(fake.createCount).toBe(1);
    expect(fake.comments.get("MUL-1")?.some((c) => c.includes("Tighten the headline"))).toBe(true);
  });

  it("renders a rich Issue template with prompt, SOP, cwd, and dedup marker", () => {
    const body = renderIssueBody(undefined, {
      prompt: "Fix the toggle padding",
      cwd: "/tmp/app",
      job_id: "c-9",
      sop_id: "review",
      sop_name: "Review",
      sop_body: "Lead with the verdict.",
      sop_requires: "- (none)",
      delivery_mode: "inbox",
      delivery_version: "1",
      delivery_json_path: "/tmp/state/jobs/c-9/deliveries/v1/delivery.json",
      dedup_key: "crew-axi:job:c-9",
    });
    expect(body).toContain("Fix the toggle padding");
    expect(body).toContain("Lead with the verdict.");
    expect(body).toContain("/tmp/app");
    expect(body).toContain("delivery.json");
    expect(body).toContain("<!-- crew-axi-dedup: crew-axi:job:c-9 -->");
    expect(body).not.toMatch(/factory|4-slot|slot binding/i);
  });

  it("computeMulticaDedupKey is stable for cwd + sop + prompt", () => {
    const a = computeMulticaDedupKey({
      cwd: "/tmp/app",
      sopId: "review",
      prompt: "  Fix   Padding\nplease ",
    });
    const b = computeMulticaDedupKey({
      cwd: "/tmp/app",
      sopId: "review",
      prompt: "Fix Padding please",
    });
    expect(a).toBe(b);
    expect(a.startsWith("crew-axi:task:")).toBe(true);
    expect(computeMulticaDedupKey({ jobId: "c-3", cwd: "/x", prompt: "y" })).toBe(
      "crew-axi:job:c-3",
    );
  });

  it("parseSpawnArgs accepts --backend and rejects unknown values", () => {
    expect(parseSpawnArgs(["--tier", "low", "--backend", "multica", "go"]).backend).toBe("multica");
    expect(parseSpawnArgs(["--tier", "low", "--backend", "local", "go"]).backend).toBe("local");
    expect(() => parseSpawnArgs(["--tier", "low", "--backend", "factory", "go"])).toThrow(
      /local or multica/,
    );
  });

  it("Jobs view stays read-only with a Multica badge and Issue link", () => {
    const jobs = readFileSync(join(ROOT, "ui/src/components/JobsView.tsx"), "utf8");
    expect(jobs).toContain("job-source-badge");
    expect(jobs).toContain("job-issue-link");
    expect(jobs).toContain("jobsSourceMultica");
    expect(jobs).not.toMatch(/<(input|textarea)\b/);
    expect(jobs.toLowerCase()).not.toMatch(/steer|chat input|prompt box|create-task/);
    const cli = readFileSync(join(ROOT, "src/cli.ts"), "utf8");
    expect(cli).toContain("sync: wrap(syncCommand)");
    expect(cli).toContain("--backend <local|multica>");
  });
});
