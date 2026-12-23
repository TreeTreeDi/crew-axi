import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppContext } from "../src/commands/context.js";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { JobStore } from "../src/store.js";
import { discoverAgents } from "../src/ui/discovery.js";
import { startConfigUiServer, type StartedUiServer } from "../src/ui/server.js";

describe("crew-axi config ui server & discovery", () => {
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
    const dir = mkdtempSync(join(tmpdir(), "crew-axi-ui-test-"));
    dirs.push(dir);
    return dir;
  }

  it("discovers agents and extracts configured models", () => {
    const home = makeTempDir();
    const agents = discoverAgents(DEFAULT_CONFIG, {
      homeDir: home,
      pathEnv: "",
    });
    const codex = agents.find((a) => a.name === "codex");
    const agy = agents.find((a) => a.name === "antigravity");
    expect(codex).toBeDefined();
    expect(codex?.installed).toBe(false);
    expect(codex?.models).toContain("gpt-6.2-sol");
    expect(agy?.kind).toBe("custom");
    expect(agy?.command).toBe("agy acp");
  });

  it("serves HTML, returns state, and persists config updates via PUT /api/config", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "mock" }),
    });

    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const htmlRes = await fetch(`${started.url}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("crew-axi");
    expect(html).toContain("Vibe Craft Studio");

    const stateRes = await fetch(`${started.url}/api/state`);
    expect(stateRes.status).toBe(200);
    const stateData = (await stateRes.json()) as {
      config: { parallel: number; tiers: Record<string, string[]> };
      agents: Array<{ name: string }>;
    };
    expect(stateData.config.parallel).toBe(4);
    expect(stateData.agents.length).toBeGreaterThan(0);

    const putRes = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "global",
        group: "crew-axi",
        parallel: 6,
        default_timeout: 600,
        tiers: {
          low: ["grok-build:grok-4.6?fast=true"],
          hard: ["codex:gpt-6.2-sol:high", "antigravity:gemini-4-neon"],
        },
        agents: {
          antigravity: "agy acp",
        },
      }),
    });
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as { ok: boolean; file: string };
    expect(putData.ok).toBe(true);

    const rawYaml = readFileSync(putData.file, "utf8");
    expect(rawYaml).toContain("parallel: 6");
    expect(rawYaml).toContain("grok-build:grok-4.6?fast=true");

    const reloaded = loadConfig({ homeDir: home, cwd });
    expect(reloaded.config.parallel).toBe(6);
    expect(reloaded.config.default_timeout).toBe(600);
    expect(reloaded.config.tiers.low).toEqual(["grok-build:grok-4.6?fast=true"]);
  });

  it("lists jobs, serves job logs, handles unknown job 404, and cancels active jobs", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const stateDir = makeTempDir();
    const store = new JobStore({ stateDir });

    const donePrompt = store.writePrompt("c-1", "Summarize diff");
    const doneOutput = store.writeOutput("c-1", "All good: 0 issues.");
    store.saveJob({
      id: "c-1",
      tier: "low",
      prompt: "Summarize diff",
      prompt_path: donePrompt,
      output_path: doneOutput,
      cwd,
      mode: "exec",
      read_only: true,
      timeout: 300,
      created_at: "2026-12-23T01:00:00.000Z",
      started_at: "2026-12-23T01:00:01.000Z",
      ended_at: "2026-12-23T01:00:10.000Z",
      status: "done",
      used_route: "grok-build:grok-4.6",
      attempts: [],
    });

    const activePrompt = store.writePrompt("c-2", "Run full audit");
    const activeOutput = store.outputPath("c-2");
    store.saveJob({
      id: "c-2",
      tier: "hard",
      prompt: "Run full audit",
      prompt_path: activePrompt,
      output_path: activeOutput,
      cwd,
      mode: "exec",
      read_only: false,
      timeout: 900,
      created_at: "2026-12-23T01:05:00.000Z",
      started_at: "2026-12-23T01:05:01.000Z",
      status: "running",
      attempts: [],
    });

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "no pueue" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const jobsRes = await fetch(`${started.url}/api/jobs`);
    expect(jobsRes.status).toBe(200);
    const jobsBody = (await jobsRes.json()) as {
      counts: { running: number; done: number };
      jobs: Array<{ id: string; status: string }>;
    };
    expect(jobsBody.counts.running).toBe(1);
    expect(jobsBody.counts.done).toBe(1);
    expect(jobsBody.jobs[0].id).toBe("c-2");
    expect(jobsBody.jobs[1].id).toBe("c-1");

    const logRes = await fetch(`${started.url}/api/jobs/c-1/log`);
    expect(logRes.status).toBe(200);
    const logBody = (await logRes.json()) as { id: string; output: string };
    expect(logBody.id).toBe("c-1");
    expect(logBody.output).toBe("All good: 0 issues.");

    const missingRes = await fetch(`${started.url}/api/jobs/c-999/log`);
    expect(missingRes.status).toBe(404);

    const cancelRes = await fetch(`${started.url}/api/jobs/c-2/cancel`, {
      method: "POST",
    });
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as {
      ok: boolean;
      jobs: { counts: { running: number; killed: number } };
    };
    expect(cancelBody.ok).toBe(true);
    expect(cancelBody.jobs.counts.running).toBe(0);
    expect(cancelBody.jobs.counts.killed).toBe(1);
    expect(store.getJob("c-2")?.status).toBe("killed");
  });

  it("rejects invalid route syntax with 400", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "mock" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const badRes = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "global",
        group: "crew-axi",
        parallel: 4,
        default_timeout: 900,
        tiers: {
          hard: ["bad:a:b:c:d"],
        },
      }),
    });
    expect(badRes.status).toBe(400);
    const errBody = (await badRes.json()) as { error: string };
    expect(errBody.error).toContain("Invalid route");
  });
});
