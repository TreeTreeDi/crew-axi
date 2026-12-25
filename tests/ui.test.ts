import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppContext } from "../src/commands/context.js";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { allocateDeliveryVersion } from "../src/delivery.js";
import { ensureStarterSops, snapshotSopForJob } from "../src/sops.js";
import { JobStore } from "../src/store.js";
import type { DeliveryRecord, JobRecord } from "../src/types.js";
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
    expect("sop_id" in jobsBody.jobs[0]).toBe(false);
    expect("delivery_status" in jobsBody.jobs[0]).toBe(false);
    expect("sop_id" in jobsBody.jobs[1]).toBe(false);
    expect("delivery_status" in jobsBody.jobs[1]).toBe(false);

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

  const PNG_1X1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const JPEG_1X1 = Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==",
    "base64",
  );

  function writeDeliveryJson(path: string, record: Record<string, unknown>): void {
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }

  it("exposes SOP delivery metadata and lists multi-version deliveries", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const stateDir = makeTempDir();
    const store = new JobStore({ stateDir });
    ensureStarterSops({ homeDir: home, cwd });

    const sopId = "c-10";
    const promptPath = store.writePrompt(sopId, "Ship toggle");
    const sopJob: JobRecord = {
      id: sopId,
      tier: "med",
      prompt: "Ship toggle",
      prompt_path: promptPath,
      output_path: store.outputPath(sopId),
      cwd,
      mode: "session",
      read_only: false,
      timeout: 300,
      created_at: "2026-12-25T08:00:00.000Z",
      started_at: "2026-12-25T08:00:01.000Z",
      ended_at: "2026-12-25T08:03:00.000Z",
      status: "done",
      used_route: "grok-build:grok-4.6",
      attempts: [],
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "delivered",
      delivery_version: 2,
      inbox_required: true,
    };
    store.saveJob(sopJob);
    snapshotSopForJob("development", sopId, store, { homeDir: home, cwd });

    const v1 = allocateDeliveryVersion(store, sopId, 1);
    writeFileSync(join(v1.versionDir, "screenshots", "one.png"), PNG_1X1);
    writeDeliveryJson(v1.deliveryJsonPath, {
      version: 1,
      summary: "First pass",
      status: "blocked",
      created_at: "2026-12-25T08:01:00.000Z",
      screenshots: [{ path: "screenshots/one.png", label: "one" }],
      dev_url: "http://localhost:5173",
    } satisfies Partial<DeliveryRecord> & Record<string, unknown>);

    const v2 = allocateDeliveryVersion(store, sopId, 2);
    writeFileSync(join(v2.versionDir, "screenshots", "two.jpg"), JPEG_1X1);
    writeDeliveryJson(v2.deliveryJsonPath, {
      version: 2,
      summary: "Ready for review",
      status: "ready",
      created_at: "2026-12-25T08:03:00.000Z",
      screenshots: [{ path: "screenshots/two.jpg", label: "two" }],
      dev_url: "http://localhost:5173",
      checks: [{ name: "typecheck", status: "pass" }],
      diff_stat: "2 files changed",
      notes: "keyboard accessible",
    });

    const pendingId = "c-11";
    store.saveJob({
      id: pendingId,
      tier: "low",
      prompt: "Still running SOP",
      prompt_path: store.writePrompt(pendingId, "Still running SOP"),
      output_path: store.outputPath(pendingId),
      cwd,
      mode: "session",
      read_only: false,
      timeout: 300,
      created_at: "2026-12-25T08:04:00.000Z",
      status: "done",
      attempts: [],
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "pending",
      delivery_version: 1,
      inbox_required: false,
    });
    snapshotSopForJob("development", pendingId, store, { homeDir: home, cwd });

    const failedId = "c-12";
    store.saveJob({
      id: failedId,
      tier: "low",
      prompt: "Bad delivery",
      prompt_path: store.writePrompt(failedId, "Bad delivery"),
      output_path: store.outputPath(failedId),
      cwd,
      mode: "session",
      read_only: false,
      timeout: 300,
      created_at: "2026-12-25T08:05:00.000Z",
      status: "done",
      attempts: [],
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "validation_failed",
      delivery_version: 1,
      delivery_errors: ["SOP requires screenshots: at least one existing screenshot file"],
      inbox_required: false,
    });
    snapshotSopForJob("development", failedId, store, { homeDir: home, cwd });
    const failedAlloc = allocateDeliveryVersion(store, failedId, 1);
    writeDeliveryJson(failedAlloc.deliveryJsonPath, {
      version: 1,
      summary: "Forgot screenshots",
      status: "ready",
      created_at: "2026-12-25T08:05:30.000Z",
      dev_url: "http://localhost:5173",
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
      jobs: Array<{
        id: string;
        sop_id?: string;
        sop_name?: string;
        sop_delivery_mode?: string;
        delivery_status?: string;
        delivery_version?: number;
        delivery_errors?: string[];
        inbox_required?: boolean;
      }>;
    };
    const listed = jobsBody.jobs.find((j) => j.id === sopId);
    expect(listed).toMatchObject({
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "delivered",
      delivery_version: 2,
      inbox_required: true,
    });
    expect(listed?.delivery_errors).toBeUndefined();

    const logRes = await fetch(`${started.url}/api/jobs/${sopId}/log`);
    expect(logRes.status).toBe(200);
    const logBody = (await logRes.json()) as { sop_id?: string; delivery_status?: string };
    expect(logBody.sop_id).toBe("development");
    expect(logBody.delivery_status).toBe("delivered");

    const multi = await fetch(`${started.url}/api/jobs/${sopId}/deliveries`);
    expect(multi.status).toBe(200);
    const multiBody = (await multi.json()) as {
      job_id: string;
      latest_version: number | null;
      versions: Array<{ version: number; delivery: { summary: string; status: string } | null; errors?: string[] }>;
    };
    expect(multiBody.job_id).toBe(sopId);
    expect(multiBody.latest_version).toBe(2);
    expect(multiBody.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(multiBody.versions[0].delivery?.summary).toBe("First pass");
    expect(multiBody.versions[0].delivery?.status).toBe("blocked");
    expect(multiBody.versions[1].delivery?.summary).toBe("Ready for review");
    expect(multiBody.versions[1].errors).toBeUndefined();

    const missing = await fetch(`${started.url}/api/jobs/${pendingId}/deliveries`);
    expect(missing.status).toBe(200);
    const missingBody = (await missing.json()) as {
      latest_version: number | null;
      versions: unknown[];
    };
    expect(missingBody.versions).toEqual([]);
    expect(missingBody.latest_version).toBe(1);

    const failed = await fetch(`${started.url}/api/jobs/${failedId}/deliveries`);
    expect(failed.status).toBe(200);
    const failedBody = (await failed.json()) as {
      latest_version: number;
      versions: Array<{ version: number; delivery: { summary: string } | null; errors?: string[] }>;
    };
    expect(failedBody.latest_version).toBe(1);
    expect(failedBody.versions).toHaveLength(1);
    expect(failedBody.versions[0].delivery?.summary).toBe("Forgot screenshots");
    expect(failedBody.versions[0].errors?.some((e) => e.toLowerCase().includes("screenshot"))).toBe(true);

    const unknown = await fetch(`${started.url}/api/jobs/c-999/deliveries`);
    expect(unknown.status).toBe(404);
  });

  it("serves delivery screenshots and rejects path traversal", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const outside = makeTempDir();
    const stateDir = makeTempDir();
    const store = new JobStore({ stateDir });
    ensureStarterSops({ homeDir: home, cwd });

    const id = "c-20";
    const job: JobRecord = {
      id,
      tier: "low",
      prompt: "shots",
      prompt_path: store.writePrompt(id, "shots"),
      output_path: store.outputPath(id),
      cwd,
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
    };
    store.saveJob(job);
    snapshotSopForJob("development", id, store, { homeDir: home, cwd });

    const alloc = allocateDeliveryVersion(store, id, 1);
    const pngPath = join(alloc.versionDir, "screenshots", "ui.png");
    const jpgPath = join(alloc.versionDir, "screenshots", "ui.jpg");
    writeFileSync(pngPath, PNG_1X1);
    writeFileSync(jpgPath, JPEG_1X1);
    writeFileSync(join(alloc.versionDir, "screenshots", "notes.bin"), "not-an-image");
    writeDeliveryJson(alloc.deliveryJsonPath, {
      version: 1,
      summary: "Shots",
      status: "ready",
      created_at: "2026-12-25T08:00:00.000Z",
      screenshots: [{ path: "screenshots/ui.png" }],
      dev_url: "http://localhost:5173",
    });

    const cwdShot = join(cwd, "from-cwd.png");
    writeFileSync(cwdShot, PNG_1X1);
    const secret = join(outside, "secret.png");
    writeFileSync(secret, PNG_1X1);
    symlinkSync(secret, join(alloc.versionDir, "screenshots", "escape.png"));

    const ctx = createAppContext({
      homeDir: home,
      cwd,
      store,
      exec: async () => ({ exitCode: 1, stdout: "", stderr: "no pueue" }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const pngRes = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("screenshots/ui.png")}`,
    );
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("content-type")).toBe("image/png");
    expect(pngRes.headers.get("x-content-type-options")).toBe("nosniff");
    const pngBytes = Buffer.from(await pngRes.arrayBuffer());
    expect(pngBytes.equals(PNG_1X1)).toBe(true);

    const jpgRes = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("screenshots/ui.jpg")}`,
    );
    expect(jpgRes.status).toBe(200);
    expect(jpgRes.headers.get("content-type")).toBe("image/jpeg");
    expect(jpgRes.headers.get("x-content-type-options")).toBe("nosniff");

    const cwdRes = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("from-cwd.png")}`,
    );
    expect(cwdRes.status).toBe(200);
    expect(cwdRes.headers.get("content-type")).toBe("image/png");

    const dotDot = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("../secret.png")}`,
    );
    expect(dotDot.status).toBe(400);

    const nestedDotDot = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("screenshots/../../secret.png")}`,
    );
    expect(nestedDotDot.status).toBe(400);

    const abs = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent(secret)}`,
    );
    expect([400, 403]).toContain(abs.status);

    const link = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("screenshots/escape.png")}`,
    );
    expect(link.status).toBe(403);

    const forbiddenType = await fetch(
      `${started.url}/api/jobs/${id}/deliveries/v1/asset?path=${encodeURIComponent("screenshots/notes.bin")}`,
    );
    expect(forbiddenType.status).toBe(403);

    const missingPath = await fetch(`${started.url}/api/jobs/${id}/deliveries/v1/asset`);
    expect(missingPath.status).toBe(400);

    const unknownJob = await fetch(
      `${started.url}/api/jobs/c-999/deliveries/v1/asset?path=${encodeURIComponent("screenshots/ui.png")}`,
    );
    expect(unknownJob.status).toBe(404);
  });
});
