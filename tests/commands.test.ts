import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiError, exitCodeForError } from "axi-sdk-js";
import { AcpxClient } from "../src/acpx.js";
import { runCrewCli } from "../src/cli.js";
import { acceptCommand } from "../src/commands/accept.js";
import { createAppContext } from "../src/commands/context.js";
import { cancelCommand } from "../src/commands/cancel.js";
import { configCommand } from "../src/commands/config.js";
import { deliveryCommand } from "../src/commands/delivery.js";
import { doctorCommand } from "../src/commands/doctor.js";
import { homeCommand } from "../src/commands/home.js";
import { readCommand } from "../src/commands/read.js";
import { reviseCommand } from "../src/commands/revise.js";
import { traceCommand } from "../src/commands/trace.js";
import { runInternalCommand } from "../src/commands/run-internal.js";
import { sendCommand } from "../src/commands/send.js";
import { injectSopIntoPrompt, parseSpawnArgs, spawnCommand } from "../src/commands/spawn.js";
import { statusCommand } from "../src/commands/status.js";
import { steerCommand } from "../src/commands/steer.js";
import { parseWaitArgs, waitCommand } from "../src/commands/wait.js";
import { readLatestPointer } from "../src/delivery.js";
import { encodeCliOutput, extractJsonFlag } from "../src/format.js";
import { PueueClient } from "../src/pueue.js";
import { createSop, ensureStarterSops, getSop, parseSopMarkdown, setDefaultSop } from "../src/sops.js";
import type { ExecFn } from "../src/types.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-cmd-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMockPueue(tasks: Record<string, { id: number; status: unknown }> = {}) {
  let seq = 10;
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
    if (args[0] === "wait") {
      for (const idStr of args.slice(2)) {
        if (tasks[idStr]) {
          tasks[idStr].status = { Done: { result: "Success" } };
        }
      }
      return { exitCode: 0, stdout: "", stderr: "" };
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

describe("crew-axi commands", () => {
  it("home returns deterministic empty state when no jobs exist", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });

    const out = await homeCommand([], ctx);
    expect(out.empty).toBeTruthy();
    expect(out.counts).toBe("running=0, queued=0, done=0, failed=0");
    expect(Array.isArray(out.next)).toBe(true);
  });

  it("spawn -> wait -> read (with truncation and --full) works end-to-end", async () => {
    const dir = makeTempDir();
    const tasks: Record<string, { id: number; status: unknown }> = {};
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(tasks),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    const spawned = await spawnCommand(["--tier", "low", "Scan repository"], ctx);
    expect(spawned.id).toBe("c-1");
    expect(spawned.status).toBe("queued");
    expect(ctx.store.getJob("c-1")?.sop_id).toBeUndefined();
    expect(ctx.store.getJob("c-1")?.sop_name).toBeUndefined();

    // Simulate runner output (> 60 lines to trigger truncation)
    const longText = Array.from({ length: 80 }, (_, i) => `line ${i + 1}: finding`).join("\n");
    ctx.store.writeOutput("c-1", longText);

    const waited = await waitCommand(["c-1"], ctx);
    expect(waited.mode).toBe("all");
    const rows = waited.results as Array<{ id: string; status: string }>;
    expect(rows[0].status).toBe("done");

    const truncated = await readCommand(["c-1"], ctx);
    expect(truncated.truncated).toContain("--full");
    expect(String(truncated.output).length).toBeLessThan(longText.length);

    const full = await readCommand(["c-1", "--full"], ctx);
    expect(full.truncated).toBeUndefined();
    expect(full.output).toBe(longText);
  });

  it("does not auto-apply config default_sop when spawn omits --sop", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    setDefaultSop("development", { homeDir: dir, cwd: dir });

    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    expect(ctx.config.default_sop).toBe("development");

    const spawned = await spawnCommand(["--tier", "low", "No SOP injection"], ctx);
    expect(spawned.mode).toBe("exec");
    expect(spawned.session).toBeUndefined();
    expect(spawned.sop).toBeUndefined();
    expect(spawned.delivery_mode).toBeUndefined();

    const job = ctx.store.getJob("c-1");
    expect(job?.sop_id).toBeUndefined();
    expect(job?.sop_name).toBeUndefined();
    expect(job?.sop_delivery_mode).toBeUndefined();
    expect(job?.delivery_status).toBeUndefined();
    expect(job?.delivery_version).toBeUndefined();
    expect(job?.delivery_errors).toBeUndefined();
    expect(job?.inbox_required).toBeUndefined();
    expect(job?.prompt).toBe("No SOP injection");
    expect(job?.mode).toBe("exec");
    expect(job?.session_name).toBeUndefined();
    expect(readFileSync(job!.prompt_path, "utf8")).toBe("No SOP injection");
    expect(existsSync(join(dir, "state", "jobs", "c-1.sop.md"))).toBe(false);
    expect(existsSync(join(dir, "state", "jobs", "c-1"))).toBe(false);

    const raw = JSON.parse(readFileSync(ctx.store.jobPath("c-1"), "utf8")) as Record<string, unknown>;
    expect("sop_id" in raw).toBe(false);
    expect("sop_name" in raw).toBe(false);
    expect("sop_delivery_mode" in raw).toBe(false);
    expect("delivery_status" in raw).toBe(false);
    expect("delivery_version" in raw).toBe(false);
    expect("delivery_errors" in raw).toBe(false);
    expect("inbox_required" in raw).toBe(false);
  });

  it("wait --any returns as soon as one job completes", async () => {
    const dir = makeTempDir();
    const tasks: Record<string, { id: number; status: unknown }> = {};
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(tasks),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "Job one"], ctx);
    await spawnCommand(["--tier", "low", "Job two"], ctx);

    // Mark only the first job as done in pueue
    const j1 = ctx.store.getJob("c-1")!;
    tasks[String(j1.pueue_id)].status = { Done: { result: "Success" } };
    ctx.store.writeOutput("c-1", "first done");

    const waited = await waitCommand(["c-1", "c-2", "--any"], ctx);
    expect(waited.mode).toBe("any");
    const rows = waited.results as Array<{ id: string; status: string }>;
    expect(rows.find((r) => r.id === "c-1")?.status).toBe("done");
    expect(rows.find((r) => r.id === "c-2")?.status).toBe("queued");
  });

  it("send rejects exec jobs with exit code 2 and accepts --session jobs", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "One-shot job"], ctx);
    let err: unknown;
    try {
      await sendCommand(["c-1", "follow up"], ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AxiError);
    expect(exitCodeForError(err)).toBe(2);

    await spawnCommand(["--tier", "med", "--session", "Persistent job"], ctx);
    const sent = await sendCommand(["c-2", "follow up turn"], ctx);
    expect(sent.parent_id).toBe("c-2");
    expect(sent.session).toBe("crew-c-2");
  });

  it("cancel is idempotent and returns already_finished for completed jobs", async () => {
    const dir = makeTempDir();
    const tasks: Record<string, { id: number; status: unknown }> = {};
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(tasks),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "Cancel me"], ctx);
    const first = await cancelCommand(["c-1"], ctx);
    expect((first.cancelled as Array<{ outcome: string }>)[0].outcome).toBe("cancelled");

    const second = await cancelCommand(["c-1"], ctx);
    expect((second.cancelled as Array<{ outcome: string }>)[0].outcome).toContain(
      "already_finished",
    );
  });

  it("spawn supports --file and rejects unknown tier with exit code 2", async () => {
    const dir = makeTempDir();
    const promptFile = join(dir, "task.txt");
    writeFileSync(promptFile, "Prompt from file", "utf8");

    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    const spawned = await spawnCommand(["--tier", "low", "--file", promptFile], ctx);
    expect(spawned.id).toBe("c-1");

    try {
      await spawnCommand(["--tier", "unknown-tier", "hello"], ctx);
      expect.unreachable("should throw");
    } catch (e) {
      expect(exitCodeForError(e)).toBe(2);
    }
  });

  it("config show/set and doctor report expected fields", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });

    const setRes = await configCommand(
      ["set", "tier.review", "codex:gpt-6.2-sol:medium, antigravity:gemini-4-neon", "--project"],
      ctx,
    );
    expect(setRes.scope).toBe("project");

    const ctxReloaded = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });
    const shown = await configCommand(["show"], ctxReloaded);
    expect(String(shown.project_config)).toContain("loaded");

    const doc = await doctorCommand([], ctxReloaded);
    expect(doc.ready).toBe(true);
  });

  it("config set/show displays query options and rejects malformed queries", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });

    const setRes = await configCommand(
      [
        "set",
        "tier.low",
        "grok-build:grok-4.6?fast=true, grok-build:grok-4.5?fast=true&reasoning_effort=low",
      ],
      ctx,
    );
    expect(setRes.routes).toBe(
      "grok-build:grok-4.6?fast=true -> grok-build:grok-4.5?fast=true&reasoning_effort=low",
    );

    const ctxReloaded = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
    });
    const shown = await configCommand(["show"], ctxReloaded);
    const tiers = shown.tiers as Array<{ tier: string; routes: string }>;
    expect(tiers.find((t) => t.tier === "low")?.routes).toBe(
      "grok-build:grok-4.6?fast=true -> grok-build:grok-4.5?fast=true&reasoning_effort=low",
    );

    try {
      await configCommand(["set", "tier.low", "grok-build:grok-4.6?badoption"], ctx);
      expect.unreachable("should throw");
    } catch (e) {
      expect(exitCodeForError(e)).toBe(2);
    }
  });

  it("steer queues a follow-up session job whose wait/read see the redirected output", async () => {
    const dir = makeTempDir();
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "queued follow-up", stderr: "" };
    });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: new AcpxClient({ exec }),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--session", "Persistent job"], ctx);
    const steered = await steerCommand(["c-1", "Change remaining work"], ctx);
    expect(steered.id).toBe("c-2");
    expect(steered.parent_id).toBe("c-1");
    expect(steered.session).toBe("crew-c-1");
    expect(steered.interrupt).toBe(false);
    expect(steered.next).toEqual(["crew-axi wait c-2", "crew-axi read c-2"]);

    const ran = await runInternalCommand(["c-2"], ctx);
    expect(ran.status).toBe("done");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("prompt");
    expect(calls[0]).toContain("--no-wait");
    expect(calls[0]).toContain("-s");
    expect(calls[0]).toContain("crew-c-1");

    const read = await readCommand(["c-2"], ctx);
    expect(read.output).toBe("queued follow-up");
  });

  it("steer --interrupt cancels the current turn before sending the new prompt", async () => {
    const dir = makeTempDir();
    const tasks: Record<string, { id: number; status: unknown }> = {};
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "rewritten plan", stderr: "" };
    });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(tasks),
      acpx: new AcpxClient({ exec }),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--session", "Persistent job"], ctx);
    const steered = await steerCommand(
      ["c-1", "--interrupt", "Stop. Write tests first"],
      ctx,
    );
    expect(steered.id).toBe("c-2");
    expect(steered.interrupt).toBe(true);
    expect(ctx.store.getJob("c-1")?.status).toBe("killed");

    await runInternalCommand(["c-2"], ctx);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("cancel");
    expect(calls[0]).toContain("-s");
    expect(calls[0]).toContain("crew-c-1");
    expect(calls[1]).toContain("prompt");
    expect(calls[1]).not.toContain("--no-wait");
    expect(calls[1]).toContain("-s");
    expect(calls[1]).toContain("crew-c-1");

    const read = await readCommand(["c-2"], ctx);
    expect(read.output).toBe("rewritten plan");
  });

  it("steer rejects exec jobs with exit code 2", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "One-shot job"], ctx);
    let err: unknown;
    try {
      await steerCommand(["c-1", "change it"], ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AxiError);
    expect(exitCodeForError(err)).toBe(2);
    expect((err as AxiError).suggestions).toEqual([
      "Re-run with --session to enable steer",
      "crew-axi cancel c-1",
    ]);
  });

  it("steer rejects a missing prompt with exit code 2", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--session", "Persistent job"], ctx);
    let err: unknown;
    try {
      await steerCommand(["c-1"], ctx);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AxiError);
    expect(exitCodeForError(err)).toBe(2);
    expect((err as AxiError).message).toMatch(/Missing steer prompt/);
  });

  it("trace returns compact live progress and steer suggestion for running --session jobs", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--session", "Long review"], ctx);
    const job = ctx.store.getJob("c-1")!;
    job.status = "running";
    job.started_at = "2026-12-23T07:00:00.000Z";
    ctx.store.saveJob(job);

    ctx.store.appendTrace("c-1", {
      ts: "2026-12-23T07:00:01.000Z",
      kind: "route_start",
      route: "grok-build:grok-4.6?fast=true",
      attempt: 1,
      total: 2,
    });
    ctx.store.appendTrace("c-1", {
      ts: "2026-12-23T07:00:02.000Z",
      kind: "tool",
      id: "t-1",
      title: "Read `src/app.ts`",
      status: "completed",
      detail: "src/app.ts",
    });
    ctx.store.appendTrace("c-1", {
      ts: "2026-12-23T07:00:03.000Z",
      kind: "thought",
      text: "Checking edge cases in handler",
    });

    const res = await traceCommand(["c-1", "--limit", "5"], ctx);
    expect(res.id).toBe("c-1");
    expect(res.status).toBe("running");
    expect(res.steerable).toBe(true);
    expect(res.route).toBe("grok-build:grok-4.6?fast=true");
    expect(res.total_steps).toBe(1);
    expect(res.recent_steps).toEqual([{ status: "completed", title: "Read `src/app.ts`" }]);
    expect(res.latest_thought).toBe("Checking edge cases in handler");
    expect((res.next as string[]).some((s) => s.startsWith("crew-axi steer c-1 --interrupt"))).toBe(true);
  });
});

describe("spawn --sop", () => {
  it("parseSpawnArgs defaults --session only when --sop is present", () => {
    expect(parseSpawnArgs(["--tier", "low", "plain"]).session).toBe(false);
    expect(parseSpawnArgs(["--tier", "low", "plain"]).sop).toBeUndefined();
    expect(parseSpawnArgs(["--tier", "low", "--sop", "development", "task"]).session).toBe(true);
    expect(parseSpawnArgs(["--tier", "low", "--sop", "development", "--no-session", "task"]).session).toBe(false);
    expect(parseSpawnArgs(["--tier", "low", "--sop", "development", "--session", "task"]).session).toBe(true);
    expect(parseSpawnArgs(["--tier", "low", "--no-session", "plain"]).session).toBe(false);
    expect(parseSpawnArgs(["--tier", "low", "--session", "plain"]).session).toBe(true);
    expect(
      parseSpawnArgs(["--tier", "low", "--sop", "development", "--delivery-mode", "on_demand", "task"])
        .deliveryMode,
    ).toBe("on_demand");
  });

  it("rejects --delivery-mode without --sop and invalid delivery_mode values", () => {
    expect(() => parseSpawnArgs(["--tier", "low", "--delivery-mode", "inbox", "task"])).toThrowError(
      AxiError,
    );
    try {
      parseSpawnArgs(["--tier", "low", "--delivery-mode", "inbox", "task"]);
      expect.unreachable("should throw");
    } catch (e) {
      expect(exitCodeForError(e)).toBe(2);
      expect((e as AxiError).message).toMatch(/--delivery-mode requires --sop/);
    }

    try {
      parseSpawnArgs(["--tier", "low", "--sop", "development", "--delivery-mode", "sidecar", "task"]);
      expect.unreachable("should throw");
    } catch (e) {
      expect(exitCodeForError(e)).toBe(2);
    }
  });

  it("snapshots SOP, injects prompt + red lines, and records resolved delivery_mode", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    const spawned = await spawnCommand(
      ["--tier", "low", "--sop", "development", "Ship the toggle"],
      ctx,
    );
    expect(spawned.id).toBe("c-1");
    expect(spawned.mode).toBe("session");
    expect(spawned.session).toBe("crew-c-1");
    expect(spawned.sop).toBe("development");
    expect(spawned.delivery_mode).toBe("inbox");

    const job = ctx.store.getJob("c-1")!;
    expect(job.sop_id).toBe("development");
    expect(job.sop_name).toBe("Development");
    expect(job.sop_delivery_mode).toBe("inbox");
    expect(job.delivery_status).toBe("pending");
    expect(job.delivery_version).toBe(1);
    expect(job.inbox_required).toBe(false);
    expect(job.mode).toBe("session");
    expect(job.session_name).toBe("crew-c-1");
    expect(job.prompt).toContain("Ship the toggle");
    expect(job.prompt).toContain("SOP: Development");
    expect(job.prompt).toContain("screenshots");
    expect(job.prompt).toContain("dev_url");
    expect(job.prompt).toContain("delivery_mode: inbox");
    expect(job.prompt).toContain(ctx.store.deliveryJsonPath("c-1", 1));
    expect(job.prompt).toContain('"status": "ready" | "blocked" | "needs_decision"');
    expect(job.prompt).toMatch(/Never auto `git push`/);
    expect(job.prompt).toContain("Do not recursively call `crew-axi`");
    expect(job.prompt).toContain("crew-axi dev-start c-1");
    expect(job.prompt).toContain("Dev server keepalive");
    expect(job.prompt).not.toBe("Ship the toggle");
    expect(existsSync(join(dir, "state", "jobs", "c-1", "deliveries", "v1"))).toBe(true);
    expect(existsSync(join(dir, "state", "jobs", "c-1", "deliveries", "latest"))).toBe(true);

    const snapshotPath = join(dir, "state", "jobs", "c-1.sop.md");
    expect(existsSync(snapshotPath)).toBe(true);
    expect(parseSopMarkdown(readFileSync(snapshotPath, "utf8")).id).toBe("development");
    expect(parseSopMarkdown(readFileSync(snapshotPath, "utf8")).delivery_mode).toBe("inbox");
  });

  it("honors --delivery-mode override and --no-session on SOP jobs", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    const spawned = await spawnCommand(
      [
        "--tier",
        "med",
        "--sop",
        "development",
        "--delivery-mode",
        "on_demand",
        "--no-session",
        "Ship the toggle",
      ],
      ctx,
    );
    expect(spawned.mode).toBe("exec");
    expect(spawned.session).toBeUndefined();
    expect(spawned.delivery_mode).toBe("on_demand");

    const job = ctx.store.getJob("c-1")!;
    expect(job.mode).toBe("exec");
    expect(job.session_name).toBeUndefined();
    expect(job.sop_delivery_mode).toBe("on_demand");
    expect(job.prompt).toContain("delivery_mode: on_demand");
    expect(parseSopMarkdown(readFileSync(join(dir, "state", "jobs", "c-1.sop.md"), "utf8")).delivery_mode)
      .toBe("on_demand");
    expect(getSop("development", { homeDir: dir, cwd: dir }).delivery_mode).toBe("inbox");
  });

  it("resolves a project SOP over the global id and errors on missing ids", async () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    ensureStarterSops({ homeDir: home, cwd: repo });
    createSop(
      {
        id: "development",
        name: "Project Dev",
        description: "override",
        requires: ["screenshots"],
        body: "project-only SOP body",
        scope: "project",
      },
      { homeDir: home, cwd: repo },
    );

    const ctx = createAppContext({
      homeDir: home,
      cwd: repo,
      stateDir: join(home, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    const spawned = await spawnCommand(
      ["--tier", "low", "--sop", "development", "Do the project work"],
      ctx,
    );
    expect(spawned.sop_name).toBe("Project Dev");
    const job = ctx.store.getJob("c-1")!;
    expect(job.sop_name).toBe("Project Dev");
    expect(job.prompt).toContain("project-only SOP body");
    expect(job.prompt).not.toContain("You are implementing a product change");

    try {
      await spawnCommand(["--tier", "low", "--sop", "does-not-exist", "nope"], ctx);
      expect.unreachable("should throw");
    } catch (e) {
      expect(e).toBeInstanceOf(AxiError);
      expect(exitCodeForError(e)).toBe(2);
      expect((e as AxiError).message).toMatch(/SOP "does-not-exist" not found/);
    }
  });

  it("injectSopIntoPrompt includes requirements, delivery expectations, and red lines", () => {
    const text = injectSopIntoPrompt(
      "Fix the crash",
      {
        id: "bugfix",
        name: "Bugfix",
        description: "Reproduce and fix.",
        body: "Find the cause.",
        requires: ["screenshots", "dev_url"],
      },
      "inbox",
      {
        jsonPath: "/tmp/jobs/c-1/deliveries/v1/delivery.json",
        version: 1,
        versionDir: "/tmp/jobs/c-1/deliveries/v1",
      },
    );
    expect(text).toContain("Fix the crash");
    expect(text).toContain("Find the cause.");
    expect(text).toContain("- screenshots");
    expect(text).toContain("delivery_mode: inbox");
    expect(text).toContain("/tmp/jobs/c-1/deliveries/v1/delivery.json");
    expect(text).toContain("Never auto `git push`");
    expect(text).toContain("Do not recursively call `crew-axi`");
  });
});

describe("SOP delivery validation on _run", () => {
  function writeDevelopmentDelivery(ctx: ReturnType<typeof createAppContext>, jobId: string) {
    const versionDir = ctx.store.deliveryVersionDir(jobId, 1);
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    writeFileSync(join(versionDir, "screenshots", "ui.png"), "png");
    writeFileSync(
      ctx.store.deliveryJsonPath(jobId, 1),
      JSON.stringify({
        version: 1,
        summary: "Shipped the toggle",
        status: "ready",
        dev_url: "http://localhost:5173",
        screenshots: [{ path: "screenshots/ui.png", label: "toggle" }],
        created_at: "2026-12-25T08:00:00.000Z",
      }),
      "utf8",
    );
  }

  it("marks a valid SOP delivery delivered and sets inbox_required from delivery_mode", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeDevelopmentDelivery(ctx, "c-1");
    const ran = await runInternalCommand(["c-1"], ctx);
    expect(ran.status).toBe("done");
    expect(ran.delivery_status).toBe("delivered");
    expect(ran.inbox_required).toBe(true);

    const job = ctx.store.getJob("c-1")!;
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBe("delivered");
    expect(job.inbox_required).toBe(true);
    expect(job.delivery_version).toBe(1);
  });

  it("marks missing delivery.json as validation_failed without changing execution status", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    const ran = await runInternalCommand(["c-1"], ctx);
    expect(ran.status).toBe("done");
    expect(ran.delivery_status).toBe("validation_failed");

    const job = ctx.store.getJob("c-1")!;
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBe("validation_failed");
    expect(job.delivery_errors?.some((e) => /missing/i.test(e))).toBe(true);
    expect(job.inbox_required).toBe(false);
  });

  it("rejects path traversal and invalid dev_url as validation_failed", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeFileSync(
      ctx.store.deliveryJsonPath("c-1", 1),
      JSON.stringify({
        version: 1,
        summary: "bad paths",
        status: "ready",
        dev_url: "http://example.com",
        screenshots: [{ path: "../../secret.png" }],
        created_at: "2026-12-25T08:00:00.000Z",
      }),
      "utf8",
    );
    await runInternalCommand(["c-1"], ctx);
    const job = ctx.store.getJob("c-1")!;
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBe("validation_failed");
    expect(job.delivery_errors?.join(" ")).toMatch(/dev_url|escapes/);
  });

  it("does not create a delivery directory or delivery_status for non-SOP jobs after _run", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });

    await spawnCommand(["--tier", "low", "No SOP"], ctx);
    const ran = await runInternalCommand(["c-1"], ctx);
    expect(ran.status).toBe("done");
    expect("delivery_status" in ran).toBe(false);

    const job = ctx.store.getJob("c-1")!;
    expect(job.status).toBe("done");
    expect(job.delivery_status).toBeUndefined();
    expect(existsSync(join(dir, "state", "jobs", "c-1"))).toBe(false);
    const raw = JSON.parse(readFileSync(ctx.store.jobPath("c-1"), "utf8")) as Record<string, unknown>;
    expect("delivery_status" in raw).toBe(false);
    expect("inbox_required" in raw).toBe(false);
  });
});

describe("Manager closed-loop CLI", () => {
  function writeDevelopmentDelivery(
    ctx: ReturnType<typeof createAppContext>,
    jobId: string,
    version = 1,
  ) {
    const versionDir = ctx.store.deliveryVersionDir(jobId, version);
    mkdirSync(join(versionDir, "screenshots"), { recursive: true });
    writeFileSync(join(versionDir, "screenshots", "ui.png"), "png");
    writeFileSync(
      ctx.store.deliveryJsonPath(jobId, version),
      JSON.stringify({
        version,
        summary: version === 1 ? "Shipped the toggle" : "Fixed padding",
        status: "ready",
        dev_url: "http://localhost:5173",
        screenshots: [{ path: "screenshots/ui.png", label: "toggle" }],
        checks: [{ name: "typecheck", status: "pass" }],
        diff_stat: "2 files changed",
        created_at: "2026-12-25T08:00:00.000Z",
      }),
      "utf8",
    );
  }

  async function captureCli(
    argv: string[],
    contextOptions: Parameters<typeof runCrewCli>[0] extends { contextOptions?: infer T }
      ? T
      : never,
  ): Promise<string> {
    const chunks: string[] = [];
    await runCrewCli({
      argv,
      stdout: { write: (chunk: string) => chunks.push(chunk) },
      contextOptions,
    });
    return chunks.join("");
  }

  it("extractJsonFlag and encodeCliOutput keep TOON objects unless --json is set", () => {
    expect(extractJsonFlag(["c-1", "--json", "--full"])).toEqual({
      json: true,
      rest: ["c-1", "--full"],
    });
    const data = { id: "c-1", status: "done" };
    expect(encodeCliOutput(data, false)).toEqual(data);
    expect(JSON.parse(encodeCliOutput(data, true) as string)).toEqual(data);
  });

  it("delivery prints the latest record, sop fields, and next actions", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeDevelopmentDelivery(ctx, "c-1");
    await runInternalCommand(["c-1"], ctx);

    const out = await deliveryCommand(["c-1"], ctx);
    expect(out.sop_id).toBe("development");
    expect(out.sop_name).toBe("Development");
    expect(out.sop_delivery_mode).toBe("inbox");
    expect(out.delivery_status).toBe("delivered");
    expect(out.inbox_required).toBe(true);
    expect(out.dev_url).toBe("http://localhost:5173");
    expect(out.diff_stat).toBe("2 files changed");
    const delivery = out.delivery as { version: number; summary: string };
    expect(delivery.version).toBe(1);
    expect(delivery.summary).toContain("toggle");
    expect((out.next as string[]).some((s) => s.startsWith("crew-axi accept"))).toBe(true);

    const v1 = await deliveryCommand(["c-1", "--version", "1"], ctx);
    expect((v1.delivery as { version: number }).version).toBe(1);
  });

  it("revise bumps v1 -> v2, injects feedback, then _run delivers the new version", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeDevelopmentDelivery(ctx, "c-1", 1);
    await runInternalCommand(["c-1"], ctx);
    expect(ctx.store.getJob("c-1")?.delivery_status).toBe("delivered");
    expect(readLatestPointer(ctx.store, "c-1")).toBe(1);

    const revised = await reviseCommand(["c-1", "Fix the padding"], ctx);
    expect(revised.parent_id).toBe("c-1");
    expect(revised.delivery_status).toBe("revision_requested");
    expect(revised.delivery_version).toBe(2);
    expect(revised.id).toBe("c-2");

    const parent = ctx.store.getJob("c-1")!;
    expect(parent.delivery_status).toBe("revision_requested");
    expect(parent.delivery_version).toBe(2);
    expect(parent.revision_feedback).toBe("Fix the padding");
    expect(parent.inbox_required).toBe(false);
    expect(readLatestPointer(ctx.store, "c-1")).toBe(1);
    expect(existsSync(ctx.store.deliveryVersionDir("c-1", 2))).toBe(true);

    const child = ctx.store.getJob("c-2")!;
    expect(child.kind).toBe("revise");
    expect(child.mode).toBe("session");
    expect(child.session_name).toBe("crew-c-1");
    expect(child.prompt).toContain("Fix the padding");
    expect(child.prompt).toContain(ctx.store.deliveryJsonPath("c-1", 2));

    writeDevelopmentDelivery(ctx, "c-1", 2);
    const ran = await runInternalCommand(["c-2"], ctx);
    expect(ran.status).toBe("done");
    expect(ran.delivery_status).toBe("delivered");
    expect(ran.delivery_version).toBe(2);

    const delivered = ctx.store.getJob("c-1")!;
    expect(delivered.delivery_status).toBe("delivered");
    expect(delivered.delivery_version).toBe(2);
    expect(delivered.inbox_required).toBe(true);
    expect(readLatestPointer(ctx.store, "c-1")).toBe(2);
  });

  it("accept marks accepted, clears inbox_required, and records an optional note", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
      now: () => new Date("2026-12-25T12:00:00.000Z"),
    });
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeDevelopmentDelivery(ctx, "c-1");
    await runInternalCommand(["c-1"], ctx);

    const accepted = await acceptCommand(["c-1", "--note", "Looks good"], ctx);
    expect(accepted.delivery_status).toBe("accepted");
    expect(accepted.inbox_required).toBe(false);
    expect(accepted.accepted_at).toBe("2026-12-25T12:00:00.000Z");
    expect(accepted.accepted_note).toBe("Looks good");
    expect(accepted.dev_url).toBe("http://localhost:5173");

    const job = ctx.store.getJob("c-1")!;
    expect(job.delivery_status).toBe("accepted");
    expect(job.inbox_required).toBe(false);
    expect(job.accepted_note).toBe("Looks good");

    const again = await acceptCommand(["c-1"], ctx);
    expect(again.already_accepted).toBe(true);
  });

  it("wait --json includes delivery fields and --notify-cmd receives env vars", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const notified: Array<{ cmd: string; env: NodeJS.ProcessEnv }> = [];
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
      notify: async (cmd, env) => {
        notified.push({ cmd, env });
        return { exitCode: 0, stderr: "" };
      },
    });
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship the toggle"], ctx);
    writeDevelopmentDelivery(ctx, "c-1");
    await runInternalCommand(["c-1"], ctx);

    const waited = await waitCommand(
      ["c-1", "--notify-cmd", "echo done"],
      ctx,
    );
    const row = (waited.results as Array<Record<string, unknown>>)[0];
    expect(row.delivery_status).toBe("delivered");
    expect(row.delivery_version).toBe(1);
    expect(row.inbox_required).toBe(true);
    expect(row.sop_delivery_mode).toBe("inbox");
    expect(row.dev_url).toBe("http://localhost:5173");
    expect(notified).toHaveLength(1);
    expect(notified[0].cmd).toBe("echo done");
    expect(notified[0].env.CREW_JOB_ID).toBe("c-1");
    expect(notified[0].env.CREW_STATUS).toBe("done");
    expect(notified[0].env.CREW_DELIVERY_STATUS).toBe("delivered");
    expect(notified[0].env.CREW_DELIVERY_VERSION).toBe("1");
    expect(notified[0].env.CREW_INBOX_REQUIRED).toBe("true");

    const parsed = parseWaitArgs(["c-1", "--json", "--notify-cmd", "true"]);
    expect(parsed.notifyCmd).toBe("true");
    expect(parsed.ids).toEqual(["c-1"]);
  });

  it("wait --notify-cmd non-zero exit warns on stderr without changing the wait payload", async () => {
    const dir = makeTempDir();
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
      notify: async () => ({ exitCode: 3, stderr: "notify failed" }),
    });
    await spawnCommand(["--tier", "low", "plain job"], ctx);
    ctx.store.writeOutput("c-1", "ok");

    const writes: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation(((chunk: string) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);

    try {
      const waited = await waitCommand(["c-1", "--notify-cmd", "false"], ctx);
      expect(waited.mode).toBe("all");
      expect((waited.results as Array<{ id: string }>)[0].id).toBe("c-1");
      expect("delivery_status" in (waited.results as Array<Record<string, unknown>>)[0]).toBe(
        false,
      );
      expect(writes.join("")).toMatch(/--notify-cmd exited 3/);
    } finally {
      spy.mockRestore();
    }
  });

  it("emits JSON with --json and TOON by default via runCrewCli", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const contextOptions = {
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    };

    const jsonOut = await captureCli(
      ["spawn", "--tier", "low", "--json", "JSON please"],
      contextOptions,
    );
    const parsed = JSON.parse(jsonOut.trim()) as { id: string; status: string };
    expect(parsed.id).toBe("c-1");
    expect(parsed.status).toBe("queued");

    const toonOut = await captureCli(
      ["spawn", "--tier", "low", "TOON please"],
      contextOptions,
    );
    expect(() => JSON.parse(toonOut.trim())).toThrow();
    expect(toonOut).toMatch(/id:\s*c-2/);

    const waitJson = await captureCli(["wait", "c-1", "--json"], contextOptions);
    const waitParsed = JSON.parse(waitJson.trim()) as {
      results: Array<{ id: string; status: string }>;
    };
    expect(waitParsed.results[0].id).toBe("c-1");
  });

  it("status reports delivery fields for SOP jobs", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    await spawnCommand(["--tier", "low", "--sop", "development", "Ship"], ctx);
    writeDevelopmentDelivery(ctx, "c-1");
    await runInternalCommand(["c-1"], ctx);
    const st = await statusCommand(["c-1"], ctx);
    expect(st.delivery_status).toBe("delivered");
    expect(st.inbox_required).toBe(true);
    expect(st.dev_url).toBe("http://localhost:5173");
  });

  it("rejects delivery/revise/accept on non-SOP jobs with exit code 2", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    await spawnCommand(["--tier", "low", "plain"], ctx);

    for (const fn of [
      () => deliveryCommand(["c-1"], ctx),
      () => reviseCommand(["c-1", "change it"], ctx),
      () => acceptCommand(["c-1"], ctx),
    ]) {
      try {
        await fn();
        expect.unreachable("should throw");
      } catch (e) {
        expect(e).toBeInstanceOf(AxiError);
        expect(exitCodeForError(e)).toBe(2);
      }
    }
  });

  it("revise on an exec SOP job re-enqueues with revision context", async () => {
    const dir = makeTempDir();
    ensureStarterSops({ homeDir: dir, cwd: dir });
    const ctx = createAppContext({
      homeDir: dir,
      cwd: dir,
      stateDir: join(dir, "state"),
      pueue: createMockPueue(),
      acpx: createMockAcpx(),
      selfBin: ["node", "crew-axi.js"],
    });
    await spawnCommand(
      ["--tier", "low", "--sop", "development", "--no-session", "Ship"],
      ctx,
    );
    writeDevelopmentDelivery(ctx, "c-1");
    await runInternalCommand(["c-1"], ctx);
    const revised = await reviseCommand(["c-1", "Tweak copy"], ctx);
    const child = ctx.store.getJob(String(revised.id))!;
    expect(child.mode).toBe("exec");
    expect(child.session_name).toBeUndefined();
    expect(child.prompt).toContain("Tweak copy");
    expect(child.prompt).toContain("SOP snapshot");
    expect(child.prompt).toContain(ctx.store.deliveryJsonPath("c-1", 2));
  });
});
