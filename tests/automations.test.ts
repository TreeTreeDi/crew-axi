import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AcpxClient } from "../src/acpx.js";
import { autoCommand, tickInternalCommand } from "../src/commands/auto.js";
import type { AppContext } from "../src/commands/context.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { PueueClient } from "../src/pueue.js";
import { JobStore } from "../src/store.js";
import { startConfigUiServer } from "../src/ui/server.js";
import type { ExecFn, ExecResult } from "../src/types.js";

const tempDirs: string[] = [];

function makeTestCtx(execImpl?: ExecFn): { ctx: AppContext; dir: string } {
  process.env.CREW_AXI_NO_OS_SCHEDULER = "1";
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-auto-"));
  tempDirs.push(dir);
  const store = new JobStore({ stateDir: join(dir, "state") });
  let nextPueueId = 100;
  const exec: ExecFn =
    execImpl ??
    (async (cmd, args): Promise<ExecResult> => {
      if (cmd === "pueue" && args[0] === "status") {
        return { exitCode: 0, stdout: JSON.stringify({ groups: { "crew-axi": { parallel_tasks: 4 } }, tasks: {} }), stderr: "" };
      }
      if (cmd === "pueue" && args[0] === "add") {
        nextPueueId += 1;
        return { exitCode: 0, stdout: String(nextPueueId), stderr: "" };
      }
      if (cmd === "pueue") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (cmd === "sh") {
        const script = args[1] ?? "";
        if (script.includes("exit 1")) return { exitCode: 1, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "ok\n", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

  const ctx: AppContext = {
    cwd: dir,
    config: structuredClone(DEFAULT_CONFIG),
    loadedConfig: {
      config: structuredClone(DEFAULT_CONFIG),
      globalPath: join(dir, "config.yaml"),
      globalExists: false,
      projectExists: false,
      sources: { group: "default", parallel: "default", default_timeout: "default", tiers: {} },
    },
    store,
    pueue: new PueueClient({ exec }),
    acpx: new AcpxClient({ exec }),
    exec,
    selfBin: ["node", "crew-axi"],
    now: () => new Date("2026-12-29T10:00:00.000Z"),
  };
  return { ctx, dir };
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("crew-axi automations & triggers", () => {
  it("creates schedule automation, skips on precheck exit 1 (0-token), and spawns on exit 0", async () => {
    const { ctx } = makeTestCtx();
    const created = await autoCommand(
      [
        "create",
        "ci-watch",
        "--every",
        "10m",
        "--tier",
        "low",
        "--precheck",
        "exit 1",
        "Check failing CI",
      ],
      ctx,
    );
    expect(created.name).toBe("ci-watch");
    expect(created.read_only).toBe(true);

    // Scheduled tick fails precheck -> 0-token skipped, no job spawned
    const skipped = await tickInternalCommand(["ci-watch"], ctx);
    expect(skipped.outcome).toBe("skipped");
    expect(ctx.store.listJobs()).toHaveLength(0);
    expect(ctx.store.getAutomation("ci-watch")?.skipped_count).toBe(1);

    // Manual run skips precheck -> dispatches job c-1
    const manual = await autoCommand(["run", "ci-watch"], ctx);
    expect(manual.outcome).toBe("running");
    expect(manual.job_id).toBe("c-1");
    expect(ctx.store.listJobs()).toHaveLength(1);

    // Single-flight guard skips while c-1 is still queued/running
    const inFlight = await tickInternalCommand(["ci-watch"], ctx);
    expect(inFlight.outcome).toBe("skipped");
    expect(String(inFlight.summary)).toContain("still queued");
  });

  it("detects ATTENTION output, trips circuit breaker after 3 failures, and resets on resume", async () => {
    const { ctx } = makeTestCtx();
    await autoCommand(
      ["create", "mr-hook", "--hook", "--tier", "med", "Review MR"],
      ctx,
    );

    const fired = await autoCommand(["fire", "mr-hook", "--payload", '{"mr":14972}'], ctx);
    expect(fired.job_id).toBe("c-1");

    // Simulate job completing with ATTENTION: line
    const job1 = ctx.store.getJob("c-1")!;
    job1.status = "done";
    job1.ended_at = "2026-12-29T10:00:15.000Z";
    ctx.store.writeOutput("c-1", "ATTENTION: flaky test in #140990\nAll other checks passed.");
    ctx.store.saveJob(job1);

    const listed = await autoCommand(["list"], ctx);
    expect(listed.attention).toBe(1);

    // Ack clears attention
    await autoCommand(["ack", "mr-hook"], ctx);
    const afterAck = await autoCommand(["list"], ctx);
    expect(afterAck.attention).toBe(0);

    // 3 consecutive failures trip the circuit breaker
    for (let i = 0; i < 3; i++) {
      const r = await autoCommand(["run", "mr-hook"], ctx);
      const j = ctx.store.getJob(String(r.job_id))!;
      j.status = "failed";
      j.error = "timeout";
      ctx.store.saveJob(j);
      await autoCommand(["list"], ctx);
    }
    const tripped = ctx.store.getAutomation("mr-hook")!;
    expect(tripped.tripped).toBe(true);
    expect(tripped.enabled).toBe(false);

    // Resume resets breaker
    await autoCommand(["resume", "mr-hook"], ctx);
    const resumed = ctx.store.getAutomation("mr-hook")!;
    expect(resumed.tripped).toBe(false);
    expect(resumed.enabled).toBe(true);
    expect(resumed.consecutive_failures).toBe(0);
  });

  it("exposes /api/automations and /api/hooks/:name on the UI server", async () => {
    const { ctx } = makeTestCtx();
    await autoCommand(
      ["create", "deploy-hook", "--hook", "--tier", "low", "Check deploy"],
      ctx,
    );

    const srv = await startConfigUiServer(ctx, { port: 0, host: "127.0.0.1" });
    try {
      const listRes = await fetch(`${srv.url}/api/automations`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { items: Array<{ name: string }> };
      expect(listJson.items.map((i) => i.name)).toEqual(["deploy-hook"]);

      const hookRes = await fetch(`${srv.url}/api/hooks/deploy-hook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ env: "dev" }),
      });
      expect(hookRes.status).toBe(200);
      const hookJson = (await hookRes.json()) as { ok: boolean; result: { job_id: string } };
      expect(hookJson.ok).toBe(true);
      expect(hookJson.result.job_id).toBe("c-1");

      const toggleRes = await fetch(`${srv.url}/api/automations/deploy-hook/toggle`, {
        method: "POST",
      });
      expect(toggleRes.status).toBe(200);
      const toggleJson = (await toggleRes.json()) as { item: { enabled: boolean } };
      expect(toggleJson.item.enabled).toBe(false);

      const createRes = await fetch(`${srv.url}/api/automations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "ui-created",
          kind: "schedule",
          every: "15m",
          tier: "low",
          prompt: "Check health",
          precheck: "true",
        }),
      });
      expect(createRes.status).toBe(200);
      expect(ctx.store.getAutomation("ui-created")?.cadence).toBe("*/15m");
    } finally {
      await srv.close();
    }
  });
});
