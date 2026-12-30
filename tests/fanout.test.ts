import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AcpxClient } from "../src/acpx.js";
import { configCommand } from "../src/commands/config.js";
import type { AppContext } from "../src/commands/context.js";
import { collectCommand, fanoutCommand } from "../src/commands/fanout.js";
import { spawnCommand } from "../src/commands/spawn.js";
import { DEFAULT_CONFIG, inferVendor, loadConfig, parseRoute } from "../src/config.js";
import { PueueClient } from "../src/pueue.js";
import { runJobWithFallback } from "../src/runner.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, ExecResult } from "../src/types.js";
import { startConfigUiServer } from "../src/ui/server.js";

const tempDirs: string[] = [];

function makeCtx(): { ctx: AppContext; dir: string; globalCfg: string } {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-fanout-"));
  tempDirs.push(dir);
  const globalCfg = join(dir, "config.yaml");
  const store = new JobStore({ stateDir: join(dir, "state") });
  let nextPueue = 200;
  const exec: ExecFn = async (cmd, args): Promise<ExecResult> => {
    if (cmd === "pueue" && args[0] === "status") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ groups: { "crew-axi": { parallel_tasks: 4 } }, tasks: {} }),
        stderr: "",
      };
    }
    if (cmd === "pueue" && args[0] === "add") {
      nextPueue += 1;
      return { exitCode: 0, stdout: String(nextPueue), stderr: "" };
    }
    return { exitCode: 0, stdout: "proposal output", stderr: "" };
  };
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.tiers = {
    med: [
      "antigravity:gemini-helium",
      "grok-build:grok-4.6?fast=true",
      "codex:gpt-5.4",
      "claude:sonnet",
    ],
  };
  cfg.groups = {
    council: ["codex:gpt-5.4", "grok-build:grok-4.6?fast=true", "antigravity:gemini-helium"],
  };
  const ctx: AppContext = {
    cwd: dir,
    homeDir: dir,
    config: cfg,
    loadedConfig: {
      config: cfg,
      globalPath: globalCfg,
      globalExists: false,
      projectExists: false,
      sources: { group: "default", parallel: "default", default_timeout: "default", tiers: {} },
    },
    store,
    pueue: new PueueClient({ exec }),
    acpx: new AcpxClient({ exec }),
    exec,
    selfBin: ["node", "crew-axi"],
    now: () => new Date("2026-12-30T02:00:00.000Z"),
  };
  return { ctx, dir, globalCfg };
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("multi-model groups, fanout, collect, and cross-vendor judging", () => {
  it("infers vendors consistently across common agents and models", () => {
    expect(inferVendor(parseRoute("codex:gpt-5.4"))).toBe("openai");
    expect(inferVendor(parseRoute("antigravity:gemini-helium"))).toBe("google");
    expect(inferVendor(parseRoute("grok-build:grok-4.6?fast=true"))).toBe("xai");
    expect(inferVendor(parseRoute("claude:sonnet"))).toBe("anthropic");
    expect(inferVendor(parseRoute("custom-agent:deepseek-r1"))).toBe("deepseek");
  });

  it("configures group.<name>, dispatches pinned parallel jobs via fanout, and collects without scoring", async () => {
    const { ctx, globalCfg } = makeCtx();
    const setRes = await configCommand(
      ["set", "group.design", "codex:gpt-5.4, grok-build:grok-4.6?fast=true"],
      ctx,
    );
    expect(setRes.updated).toBe("group.design");
    const reloaded = loadConfig({ globalConfigPath: globalCfg, cwd: ctx.cwd });
    expect(reloaded.config.groups?.design).toEqual([
      "codex:gpt-5.4",
      "grok-build:grok-4.6?fast=true",
    ]);

    const res = await fanoutCommand(["--group", "council", "--read-only", "Design cache layer"], ctx);
    expect(res.batch_id).toBe("b-1");
    expect(res.count).toBe(3);
    expect(res.vendors).toEqual(["openai", "xai", "google"]);

    const jobs = ctx.store.listJobsByBatch("b-1");
    expect(jobs).toHaveLength(3);
    expect(jobs.map((j) => j.pinned_route)).toEqual([
      "codex:gpt-5.4",
      "grok-build:grok-4.6?fast=true",
      "antigravity:gemini-helium",
    ]);

    // Mark outputs ready and verify collect returns all 3 submissions cleanly
    for (const j of jobs) {
      j.status = "done";
      j.used_route = j.pinned_route;
      ctx.store.writeOutput(j.id, `Proposal from ${j.pinned_route}`);
      ctx.store.saveJob(j);
    }
    const collected = await collectCommand(["b-1"], ctx);
    expect(collected.batch).toBe("b-1");
    expect(collected.done).toBe(3);
    expect(collected.vendors).toEqual(["openai", "xai", "google"]);
    expect((collected.submissions as Array<{ output: string }>).map((s) => s.output)).toEqual([
      "Proposal from codex:gpt-5.4",
      "Proposal from grok-build:grok-4.6?fast=true",
      "Proposal from antigravity:gemini-helium",
    ]);
  });

  it("auto-excludes participating vendors when spawning a judge with --judge <batch_id>", async () => {
    const { ctx } = makeCtx();
    await fanoutCommand(["--group", "council", "Propose API"], ctx);

    // Council used openai, xai, google -> med tier only has anthropic (claude:sonnet) left!
    const judge = await spawnCommand(
      ["--tier", "med", "--read-only", "--judge", "b-1", "Judge the 3 proposals"],
      ctx,
    );
    expect(judge.excluded_vendors).toEqual(["openai", "xai", "google"]);
    expect(judge.eligible_routes).toEqual(["claude:sonnet"]);

    // Verify runner actually executes only the non-excluded route
    const usedRoutes: string[] = [];
    const fakeAcpx = {
      run: async ({ route }: { route: { raw: string } }) => {
        usedRoutes.push(route.raw);
        return { exitCode: 0, stdout: "Winner: Proposal B", stderr: "" };
      },
    } as unknown as AcpxClient;

    await runJobWithFallback(String(judge.id), {
      store: ctx.store,
      acpx: fakeAcpx,
      config: ctx.config,
      log: () => {},
    });
    expect(usedRoutes).toEqual(["claude:sonnet"]);

    // Excluding all 4 vendors fails loudly at spawn time
    await expect(
      spawnCommand(
        ["--tier", "med", "--exclude-vendor", "openai,xai,google,anthropic", "Impossible"],
        ctx,
      ),
    ).rejects.toThrow(/No routes left in tier "med"/);
  });

  it("persists groups via PUT /api/config and exposes batch_id/group_name/vendor in /api/jobs", async () => {
    const { ctx } = makeCtx();
    const started = await startConfigUiServer(ctx, { port: 0 });
    try {
      const putRes = await fetch(`${started.url}/api/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "global",
          group: "crew-axi",
          parallel: 4,
          default_timeout: 900,
          tiers: { low: ["grok-build:grok-4.6?fast=true"] },
          groups: {
            council: ["codex:gpt-5.4", "antigravity:gemini-helium", "grok-build:grok-4.6"],
          },
        }),
      });
      expect(putRes.status).toBe(200);
      const putBody = (await putRes.json()) as {
        ok: boolean;
        state: { config: { groups?: Record<string, string[]> } };
      };
      expect(putBody.ok).toBe(true);
      expect(putBody.state.config.groups?.council).toEqual([
        "codex:gpt-5.4",
        "antigravity:gemini-helium",
        "grok-build:grok-4.6",
      ]);

      await fanoutCommand(["--group", "council", "compare approaches"], {
        ...ctx,
        config: {
          ...ctx.config,
          groups: putBody.state.config.groups,
        },
      });

      const jobsRes = await fetch(`${started.url}/api/jobs`);
      expect(jobsRes.status).toBe(200);
      const jobsBody = (await jobsRes.json()) as {
        jobs: Array<{ id: string; batch_id?: string; group_name?: string; vendor?: string }>;
      };
      expect(jobsBody.jobs).toHaveLength(3);
      expect(jobsBody.jobs.every((j) => j.batch_id === "b-1")).toBe(true);
      expect(jobsBody.jobs.every((j) => j.group_name === "council")).toBe(true);
      expect(jobsBody.jobs.map((j) => j.vendor).sort()).toEqual(["google", "openai", "xai"]);
    } finally {
      await started.close();
    }
  });
});
