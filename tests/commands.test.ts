import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiError, exitCodeForError } from "axi-sdk-js";
import { AcpxClient } from "../src/acpx.js";
import { createAppContext } from "../src/commands/context.js";
import { cancelCommand } from "../src/commands/cancel.js";
import { configCommand } from "../src/commands/config.js";
import { doctorCommand } from "../src/commands/doctor.js";
import { homeCommand } from "../src/commands/home.js";
import { readCommand } from "../src/commands/read.js";
import { traceCommand } from "../src/commands/trace.js";
import { runInternalCommand } from "../src/commands/run-internal.js";
import { sendCommand } from "../src/commands/send.js";
import { spawnCommand } from "../src/commands/spawn.js";
import { steerCommand } from "../src/commands/steer.js";
import { waitCommand } from "../src/commands/wait.js";
import { PueueClient } from "../src/pueue.js";
import { ensureStarterSops, setDefaultSop } from "../src/sops.js";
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

    await spawnCommand(["--tier", "low", "No SOP injection"], ctx);
    const job = ctx.store.getJob("c-1");
    expect(job?.sop_id).toBeUndefined();
    expect(job?.sop_name).toBeUndefined();
    expect(job?.sop_delivery_mode).toBeUndefined();
    expect(job?.prompt).toBe("No SOP injection");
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
