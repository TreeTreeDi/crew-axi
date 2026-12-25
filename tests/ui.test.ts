import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppContext } from "../src/commands/context.js";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { JobStore } from "../src/store.js";
import {
  discoverAgents,
  getUiCatalogPath,
  readUiCatalog,
  writeProbeCache,
} from "../src/ui/discovery.js";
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
    expect(html).not.toContain('data-theme="light"');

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
    const doneOutput = store.writeOutput("c-1", "**All good**: 0 issues.");
    store.appendTrace("c-1", {
      ts: "2026-12-23T01:00:02.000Z",
      kind: "tool",
      id: "step-1",
      title: "git diff",
      status: "completed",
      detail: "HEAD~1",
    });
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
    const logBody = (await logRes.json()) as {
      id: string;
      output: string;
      outputHtml: string;
      trace: { eventCount: number; steps: Array<{ id: string; title: string; status: string }> };
    };
    expect(logBody.id).toBe("c-1");
    expect(logBody.output).toBe("**All good**: 0 issues.");
    expect(logBody.outputHtml).toContain("<strong>All good</strong>: 0 issues.");
    expect(logBody.trace.eventCount).toBe(1);
    expect(logBody.trace.steps).toHaveLength(1);
    expect(logBody.trace.steps[0]).toMatchObject({
      id: "step-1",
      title: "git diff",
      status: "completed",
    });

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

  it("returns aggregated stats for all and 7d ranges", async () => {
    const home = makeTempDir();
    const cwd = join(makeTempDir(), "my-repo");
    const stateDir = makeTempDir();
    const store = new JobStore({ stateDir });

    const now = Date.now();
    const recentStart = new Date(now - 2 * 86_400_000).toISOString();
    const recentEnd = new Date(now - 2 * 86_400_000 + 60_000).toISOString();
    const oldStart = new Date(now - 20 * 86_400_000).toISOString();
    const oldEnd = new Date(now - 20 * 86_400_000 + 120_000).toISOString();

    const p1 = store.writePrompt("c-1", "Recent task with fallback");
    store.saveJob({
      id: "c-1",
      tier: "hard",
      prompt: "Recent task with fallback",
      prompt_path: p1,
      output_path: store.outputPath("c-1"),
      cwd,
      mode: "exec",
      read_only: false,
      timeout: 900,
      created_at: recentStart,
      started_at: recentStart,
      ended_at: recentEnd,
      status: "done",
      used_route: "grok-build:grok-4.7",
      attempts: [
        {
          route: "codex:gpt-6.2-sol:high",
          agent: "codex",
          model: "gpt-6.2-sol",
          started_at: recentStart,
          ended_at: recentStart,
          exit_code: 1,
          ok: false,
        },
        {
          route: "grok-build:grok-4.7",
          agent: "grok-build",
          model: "grok-4.7",
          started_at: recentStart,
          ended_at: recentEnd,
          exit_code: 0,
          ok: true,
        },
      ],
    });

    const p2 = store.writePrompt("c-2", "Old read-only check");
    store.saveJob({
      id: "c-2",
      tier: "low",
      prompt: "Old read-only check",
      prompt_path: p2,
      output_path: store.outputPath("c-2"),
      cwd,
      mode: "exec",
      read_only: true,
      timeout: 300,
      created_at: oldStart,
      started_at: oldStart,
      ended_at: oldEnd,
      status: "done",
      used_route: "grok-build:grok-4.6?fast=true",
      attempts: [
        {
          route: "grok-build:grok-4.6?fast=true",
          agent: "grok-build",
          model: "grok-4.6",
          started_at: oldStart,
          ended_at: oldEnd,
          exit_code: 0,
          ok: true,
        },
      ],
    });

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "no pueue" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const allRes = await fetch(`${started.url}/api/stats?range=all`);
    expect(allRes.status).toBe(200);
    const allStats = (await allRes.json()) as {
      summary: { total: number; fallbackCount: number; readOnly: number; write: number };
      routes: Array<{ route: string; ok: number; fail: number }>;
      tiers: Array<{ tier: string; total: number }>;
      projects: Array<{ name: string; total: number }>;
      daily: Array<{ date: string; total: number }>;
    };
    expect(allStats.summary.total).toBe(2);
    expect(allStats.summary.fallbackCount).toBe(1);
    expect(allStats.summary.readOnly).toBe(1);
    expect(allStats.summary.write).toBe(1);
    expect(allStats.routes.find((r) => r.route === "codex:gpt-6.2-sol:high")?.fail).toBe(1);
    expect(allStats.projects[0]).toEqual({ name: "my-repo", total: 2, share: 100 });
    expect(allStats.tiers.length).toBe(2);
    expect(allStats.daily.length).toBeGreaterThanOrEqual(2);

    const weekRes = await fetch(`${started.url}/api/stats?range=7d`);
    expect(weekRes.status).toBe(200);
    const weekStats = (await weekRes.json()) as {
      summary: { total: number; fallbackCount: number };
      daily: Array<{ date: string; total: number }>;
    };
    expect(weekStats.summary.total).toBe(1);
    expect(weekStats.summary.fallbackCount).toBe(1);
    expect(weekStats.daily.length).toBe(7);
  });

  it("initializes default UI catalog from config tiers and persists PUT /api/catalog", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();

    const defaultCatalog = readUiCatalog(DEFAULT_CONFIG, home);
    expect(defaultCatalog.enabledAgents).toEqual(["grok-build", "gemini", "antigravity", "codex"]);
    expect(defaultCatalog.selectedModels).toEqual({});

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "mock" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const putRes = await fetch(`${started.url}/api/catalog`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabledAgents: ["antigravity", "codex"],
        selectedModels: {
          antigravity: ["gemini-4-neon-high", "claude-sonnet-5-5-high"],
        },
        customModels: {
          "grok-build": ["grok-4.7"],
        },
      }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      ok: boolean;
      catalog: { enabledAgents: string[] };
      agents: Array<{ name: string; enabled: boolean; pickerModels: string[]; customModels: string[] }>;
    };
    expect(putBody.ok).toBe(true);
    expect(putBody.catalog.enabledAgents).toEqual(["antigravity", "codex"]);

    const savedJson = JSON.parse(readFileSync(getUiCatalogPath(home), "utf8")) as {
      enabledAgents: string[];
    };
    expect(savedJson.enabledAgents).toEqual(["antigravity", "codex"]);

    const agy = putBody.agents.find((a) => a.name === "antigravity");
    const grok = putBody.agents.find((a) => a.name === "grok-build");
    expect(agy?.enabled).toBe(true);
    expect(agy?.pickerModels).toEqual(["gemini-4-neon", "claude-sonnet-5-5"]);
    expect(grok?.enabled).toBe(false);
    expect(grok?.customModels).toEqual(["grok-4.7"]);

    const stateRes = await fetch(`${started.url}/api/state`);
    const stateBody = (await stateRes.json()) as {
      catalog: { enabledAgents: string[] };
      agents: Array<{ name: string; enabled: boolean }>;
    };
    expect(stateBody.catalog.enabledAgents).toEqual(["antigravity", "codex"]);
    expect(stateBody.agents.find((a) => a.name === "codex")?.enabled).toBe(true);
  });

  it("collapses antigravity/agy effort suffixes into base models and effortsByModel", () => {
    const home = makeTempDir();
    writeProbeCache(
      {
        antigravity: {
          models: [
            "gemini-4-neon-high",
            "gemini-4-neon-xhigh",
            "gemini-4-neon-medium",
            "gemini-4-neon-low",
            "claude-opus-5-5-high",
            "claude-opus-5-5-low",
            "gemini-pro-orchestrator-neon",
            "gemini-pro-orchestrator",
          ],
          optionsHint: [],
          probedAt: new Date().toISOString(),
        },
      },
      home,
    );

    const agents = discoverAgents(DEFAULT_CONFIG, {
      homeDir: home,
      pathEnv: "",
      catalog: {
        enabledAgents: ["antigravity"],
        selectedModels: { antigravity: ["gemini-4-neon-high"] },
        customModels: {},
      },
    });
    const agy = agents.find((a) => a.name === "antigravity");
    expect(agy).toBeDefined();
    expect(agy?.models).toEqual([
      "gemini-4-neon",
      "claude-opus-5-5",
      "gemini-pro-orchestrator-neon",
      "gemini-pro-orchestrator",
    ]);
    expect(agy?.effortsByModel).toEqual({
      "gemini-4-neon": ["low", "medium", "high", "xhigh"],
      "claude-opus-5-5": ["low", "high"],
    });
    expect(agy?.selectedModels).toEqual(["gemini-4-neon"]);
    expect(agy?.pickerModels).toEqual(["gemini-4-neon"]);
  });

  it("persists tier_notes and idempotently syncs SKILL.md on PUT /api/config", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const skillDir = join(home, ".agents", "skills", "crew-axi");
    mkdirSync(skillDir, { recursive: true });
    const skillPath = join(skillDir, "SKILL.md");
    writeFileSync(skillPath, "# crew-axi\n\nExisting docs.\n", "utf8");

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "mock" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const payload = {
      scope: "global",
      group: "crew-axi",
      parallel: 4,
      default_timeout: 900,
      tiers: {
        low: ["grok-build:grok-4.6?fast=true"],
        hard: ["antigravity:gemini-4-neon"],
      },
      tier_notes: {
        low: "调研、查代码、总结",
        hard: "复杂重构与排查",
      },
      agents: { antigravity: "agy acp" },
    };

    const res1 = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { ok: boolean; skillSynced: boolean };
    expect(body1.ok).toBe(true);
    expect(body1.skillSynced).toBe(true);

    const reloaded = loadConfig({ homeDir: home, cwd });
    expect(reloaded.config.tier_notes).toEqual({
      low: "调研、查代码、总结",
      hard: "复杂重构与排查",
    });

    const skillText1 = readFileSync(skillPath, "utf8");
    expect(skillText1).toContain("<!-- crew-axi:tiers:start -->");
    expect(skillText1).toContain("调研、查代码、总结");
    expect(skillText1).toContain("<!-- crew-axi:tiers:end -->");

    // Second save updates in-place without duplicating markers
    const res2 = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        tier_notes: { low: "仅调研", hard: "复杂重构与排查" },
      }),
    });
    expect(res2.status).toBe(200);
    const skillText2 = readFileSync(skillPath, "utf8");
    expect(skillText2.match(/<!-- crew-axi:tiers:start -->/g)?.length).toBe(1);
    expect(skillText2).toContain("仅调研");
    expect(skillText2).not.toContain("调研、查代码、总结");
  });

  it("serves SOP CRUD, set-default, preview, and rejects path traversal", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "mock" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const listRes = await fetch(`${started.url}/api/sops`);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      default_sop: string | null;
      sops: Array<{
        id: string;
        source: string;
        isDefault: boolean;
        requires: string[];
        delivery_mode: string;
      }>;
    };
    expect(listData.default_sop).toBeNull();
    expect(listData.sops.map((s) => s.id).sort()).toEqual(["bugfix", "development", "review"]);
    expect(listData.sops.find((s) => s.id === "review")?.requires).toEqual([]);
    expect(listData.sops.find((s) => s.id === "review")?.delivery_mode).toBe("direct");
    expect(listData.sops.find((s) => s.id === "development")?.delivery_mode).toBe("inbox");

    const getRes = await fetch(`${started.url}/api/sops/development`);
    expect(getRes.status).toBe(200);
    const development = (await getRes.json()) as {
      previewHtml: string;
      body: string;
      delivery_mode: string;
    };
    expect(development.previewHtml).toContain("<h1>");
    expect(development.body).toContain("# Development");
    expect(development.delivery_mode).toBe("inbox");

    const previewRes = await fetch(`${started.url}/api/sops/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown: "**bold**" }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as { html: string };
    expect(preview.html).toContain("<strong>bold</strong>");

    const createRes = await fetch(`${started.url}/api/sops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "hotfix",
        name: "Hotfix",
        description: "urgent",
        requires: ["screenshots"],
        delivery_mode: "on_demand",
        body: "## Patch\n\nGo.",
        scope: "global",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { sop: { delivery_mode: string } };
    expect(created.sop.delivery_mode).toBe("on_demand");

    const inferredRes = await fetch(`${started.url}/api/sops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "notes",
        name: "Notes",
        description: "",
        requires: [],
        body: "no artifacts",
      }),
    });
    expect(inferredRes.status).toBe(201);
    const inferred = (await inferredRes.json()) as { sop: { delivery_mode: string } };
    expect(inferred.sop.delivery_mode).toBe("direct");

    const conflict = await fetch(`${started.url}/api/sops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "hotfix", name: "Nope", body: "x" }),
    });
    expect(conflict.status).toBe(409);

    const dupRes = await fetch(`${started.url}/api/sops/hotfix/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(dupRes.status).toBe(201);
    const dup = (await dupRes.json()) as { sop: { id: string } };
    expect(dup.sop.id).toBe("hotfix-copy");

    const putRes = await fetch(`${started.url}/api/sops/hotfix`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Hotfix+",
        description: "still urgent",
        requires: ["screenshots", "dev_url"],
        delivery_mode: "inbox",
        body: "updated",
      }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as { sop: { delivery_mode: string } };
    expect(updated.sop.delivery_mode).toBe("inbox");

    const defRes = await fetch(`${started.url}/api/sops/default`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "hotfix" }),
    });
    expect(defRes.status).toBe(200);
    expect(loadConfig({ homeDir: home, cwd }).config.default_sop).toBe("hotfix");

    const cfgPut = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "global",
        group: "crew-axi",
        parallel: 4,
        default_timeout: 900,
        tiers: { low: ["grok-build:grok-4.6"] },
      }),
    });
    expect(cfgPut.status).toBe(200);
    expect(loadConfig({ homeDir: home, cwd }).config.default_sop).toBe("hotfix");

    const delRes = await fetch(`${started.url}/api/sops/hotfix`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(loadConfig({ homeDir: home, cwd }).config.default_sop).toBeUndefined();

    const missing = await fetch(`${started.url}/api/sops/does-not-exist`);
    expect(missing.status).toBe(404);

    const traversal = await fetch(`${started.url}/api/sops/${encodeURIComponent("../config")}`);
    expect(traversal.status).toBe(400);

    const slash = await fetch(`${started.url}/api/sops/${encodeURIComponent("foo/bar")}`);
    expect(slash.status).toBe(400);
  });
});
