import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AxiError } from "axi-sdk-js";
import { createAppContext } from "../src/commands/context.js";
import {
  compactMultica,
  isMulticaEnabled,
  loadConfig,
  normalizeMultica,
  writeConfigFile,
  writeConfigPatch,
} from "../src/config.js";
import { MulticaAdapter, testMulticaConnection } from "../src/multica.js";
import type { ExecFn, ExecResult, MulticaConfig } from "../src/types.js";
import { startConfigUiServer, type StartedUiServer } from "../src/ui/server.js";

const tempDirs: string[] = [];
const servers: StartedUiServer[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-multica-"));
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

function mockExec(handler: (command: string, args: string[]) => ExecResult | Promise<ExecResult>): ExecFn {
  return async (command, args) => handler(command, args);
}

function jsonResult(body: unknown, extra?: Partial<ExecResult>): ExecResult {
  return { exitCode: 0, stdout: JSON.stringify(body), stderr: "", ...extra };
}

describe("multica config schema", () => {
  it("defaults to disabled standalone with zero Multica block", () => {
    const dir = makeTempDir();
    const loaded = loadConfig({ homeDir: dir, cwd: dir });
    expect(loaded.config.multica).toBeUndefined();
    expect(isMulticaEnabled(loaded.config)).toBe(false);
    expect(isMulticaEnabled(loaded.config.multica)).toBe(false);
    expect(loaded.sources.multica).toBe("default");
    expect(loaded.config.tiers.low.length).toBeGreaterThan(0);
    expect(loaded.config.tiers.med.length).toBeGreaterThan(0);
    expect(loaded.config.tiers.hard.length).toBeGreaterThan(0);
  });

  it("round-trips a full multica YAML block without Factory or slot bindings", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "config.yaml");
    const template = ["## Context", "", "Ship with screenshots."].join("\n");
    writeFileSync(
      cfgPath,
      [
        "parallel: 4",
        "default_sop: development",
        "multica:",
        "  enabled: true",
        "  cli_bin: /opt/multica",
        "  server_url: https://api.multica.ai",
        "  workspace: acme",
        "  default_project: website",
        "  default_agent: backend",
        "  issue_template: |",
        "    ## Context",
        "    ",
        "    Ship with screenshots.",
        "tiers:",
        "  low:",
        "    - grok-build:grok-4.5",
      ].join("\n"),
      "utf8",
    );

    const loaded = loadConfig({ homeDir: dir, cwd: dir, globalConfigPath: cfgPath });
    expect(isMulticaEnabled(loaded.config)).toBe(true);
    expect(loaded.config.multica).toEqual({
      enabled: true,
      cli_bin: "/opt/multica",
      server_url: "https://api.multica.ai",
      workspace: "acme",
      default_project: "website",
      default_agent: "backend",
      issue_template: template,
    });
    expect(loaded.config.default_sop).toBe("development");
    expect(loaded.config.tiers.low).toEqual(["grok-build:grok-4.5"]);
    expect(JSON.stringify(loaded.config.multica)).not.toMatch(/factory|slot/i);

    writeConfigFile(cfgPath, {
      group: "crew-axi",
      parallel: 4,
      default_timeout: 900,
      tiers: loaded.config.tiers,
      default_sop: loaded.config.default_sop,
      multica: loaded.config.multica,
    });
    const reloaded = loadConfig({ homeDir: dir, cwd: dir, globalConfigPath: cfgPath });
    expect(reloaded.config.multica).toEqual(loaded.config.multica);
    expect(reloaded.config.default_sop).toBe("development");
  });

  it("merges project multica over global without clobbering tiers", () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    mkdirSync(join(home, ".config", "crew-axi"), { recursive: true });
    writeFileSync(
      join(home, ".config", "crew-axi", "config.yaml"),
      [
        "multica:",
        "  enabled: true",
        "  server_url: https://api.multica.ai",
        "  workspace: global-ws",
        "tiers:",
        "  low:",
        "    - grok-build:grok-4.5",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(repo, ".crew-axi.yaml"),
      ["multica:", "  workspace: project-ws"].join("\n"),
      "utf8",
    );

    const loaded = loadConfig({ homeDir: home, cwd: repo });
    expect(loaded.config.multica).toEqual({
      enabled: true,
      server_url: "https://api.multica.ai",
      workspace: "project-ws",
    });
    expect(loaded.sources.multica).toBe("project");
    expect(loaded.config.tiers.low).toEqual(["grok-build:grok-4.5"]);
  });

  it("rejects a non-mapping multica block", () => {
    expect(() => normalizeMultica("on", "config.yaml")).toThrowError(AxiError);
    expect(compactMultica({ enabled: false, cli_bin: "  " })).toEqual({ enabled: false });
  });

  it("writeConfigFile preserves an existing multica block when input omits it", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "config.yaml");
    writeConfigPatch(cfgPath, {
      dev_ttl_minutes: 90,
      multica: {
        enabled: true,
        workspace: "keep-me",
        server_url: "https://api.multica.ai",
      },
    });
    writeConfigFile(cfgPath, {
      group: "crew-axi",
      parallel: 8,
      default_timeout: 600,
      tiers: { low: ["grok-build:grok-4.6"] },
    });
    const loaded = loadConfig({ homeDir: dir, cwd: dir, globalConfigPath: cfgPath });
    expect(loaded.config.parallel).toBe(8);
    expect(loaded.config.dev_ttl_minutes).toBe(90);
    expect(loaded.config.multica).toEqual({
      enabled: true,
      workspace: "keep-me",
      server_url: "https://api.multica.ai",
    });
  });
});

describe("official Multica CLI adapter", () => {
  const cfg: MulticaConfig = {
    enabled: true,
    server_url: "https://api.multica.ai",
    workspace: "acme",
  };

  it("reports a successful connection from mocked CLI JSON", async () => {
    const calls: string[][] = [];
    const exec = mockExec((command, args) => {
      expect(command).toBe("multica");
      calls.push(args);
      if (args[0] === "version") return jsonResult({ version: "0.11.23" });
      if (args[0] === "auth") {
        return jsonResult({ authenticated: true, server: "https://api.multica.ai", user: "ada" });
      }
      if (args[0] === "workspace") return jsonResult({ slug: "acme", id: "ws-1" });
      return { exitCode: 1, stdout: "", stderr: `unexpected ${args.join(" ")}` };
    });

    const result = await testMulticaConnection(cfg, { exec });
    expect(result).toMatchObject({
      ok: true,
      cli_found: true,
      cli_version: "0.11.23",
      server_reachable: true,
      workspace: "acme",
    });
    expect(result.message).toContain("connected");
    expect(calls[0]).toEqual(["version", "--output", "json"]);
    expect(calls.some((a) => a[0] === "auth" && a[1] === "status")).toBe(true);
    expect(calls.some((a) => a[0] === "workspace" && a[1] === "get" && a.includes("acme"))).toBe(true);
  });

  it("reports a missing CLI without throwing", async () => {
    const exec = mockExec((command) => ({
      exitCode: 127,
      stdout: "",
      stderr: `Command not found: ${command}`,
    }));
    const result = await new MulticaAdapter({ exec }).testConnection({ enabled: true });
    expect(result.ok).toBe(false);
    expect(result.cli_found).toBe(false);
    expect(result.message).toMatch(/not found/i);
  });

  it("reports an auth error with an actionable login hint", async () => {
    const exec = mockExec((_command, args) => {
      if (args[0] === "version") return jsonResult({ version: "0.11.23" });
      if (args[0] === "auth") {
        return { exitCode: 1, stdout: "", stderr: "unauthenticated: please run multica login" };
      }
      return { exitCode: 1, stdout: "", stderr: "no" };
    });
    const result = await testMulticaConnection({ enabled: true }, { exec });
    expect(result.ok).toBe(false);
    expect(result.cli_found).toBe(true);
    expect(result.cli_version).toBe("0.11.23");
    expect(result.server_reachable).toBe(false);
    expect(result.message).toMatch(/not authenticated|login/i);
  });

  it("reports a CLI timeout without crashing", async () => {
    const exec = mockExec((_command, args) => {
      if (args[0] === "version") {
        return { exitCode: 124, stdout: "", stderr: "Process timed out" };
      }
      return { exitCode: 1, stdout: "", stderr: "no" };
    });
    const result = await testMulticaConnection({ enabled: false, cli_bin: "multica" }, { exec });
    expect(result.ok).toBe(false);
    expect(result.cli_found).toBe(true);
    expect(result.message).toMatch(/timed out/i);
  });

  it("uses execFile-style argv (no shell string) and honors cli_bin", async () => {
    const exec = mockExec((command, args) => {
      expect(command).toBe("/custom/multica");
      expect(args.includes("--output")).toBe(true);
      if (args[0] === "version") return { exitCode: 0, stdout: "multica 1.2.3", stderr: "" };
      if (args[0] === "auth") return { exitCode: 0, stdout: "Server: https://api.example\nUser: ada", stderr: "" };
      if (args[0] === "workspace") return { exitCode: 0, stdout: "slug: ops", stderr: "" };
      return { exitCode: 1, stdout: "", stderr: "no" };
    });
    const result = await testMulticaConnection({ enabled: true, cli_bin: "/custom/multica" }, { exec });
    expect(result.ok).toBe(true);
    expect(result.cli_version).toBe("1.2.3");
    expect(result.workspace).toBe("ops");
  });

  it("swallows unexpected exec errors as a structured failure", async () => {
    const exec: ExecFn = async () => {
      throw new Error("EPERM");
    };
    const result = await testMulticaConnection({ enabled: true }, { exec });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("EPERM");
    expect(result.details).toMatch(/did not crash/i);
  });
});

describe("multica config API", () => {
  it("saves GET/PUT /api/multica/config and tests the submitted config", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const calls: string[][] = [];
    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: mockExec((command, args) => {
        if (command !== "multica") {
          return { exitCode: 1, stdout: "", stderr: "mock" };
        }
        calls.push(args);
        if (args[0] === "version") return jsonResult({ version: "0.11.23" });
        if (args[0] === "auth") return jsonResult({ authenticated: true, server: "https://api.multica.ai" });
        if (args[0] === "workspace") return jsonResult({ slug: "acme" });
        return { exitCode: 1, stdout: "", stderr: "no" };
      }),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const getEmpty = await fetch(`${started.url}/api/multica/config`);
    expect(getEmpty.status).toBe(200);
    const emptyBody = (await getEmpty.json()) as { config: MulticaConfig };
    expect(emptyBody.config.enabled).toBe(false);

    const cfgRes = await fetch(`${started.url}/api/config`);
    expect(cfgRes.status).toBe(200);
    const cfgBody = (await cfgRes.json()) as { config: { multica?: MulticaConfig } };
    expect(cfgBody.config.multica).toBeUndefined();

    const put = await fetch(`${started.url}/api/multica/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: true,
        server_url: "https://api.multica.ai",
        workspace: "acme",
        default_project: "web",
        default_agent: "backend",
        issue_template: "## Hello",
      }),
    });
    expect(put.status).toBe(200);
    const putBody = (await put.json()) as { ok: boolean; config: MulticaConfig };
    expect(putBody.ok).toBe(true);
    expect(putBody.config).toEqual({
      enabled: true,
      server_url: "https://api.multica.ai",
      workspace: "acme",
      default_project: "web",
      default_agent: "backend",
      issue_template: "## Hello",
    });

    const rawYaml = readFileSync(join(home, ".config", "crew-axi", "config.yaml"), "utf8");
    expect(rawYaml).toContain("enabled: true");
    expect(rawYaml).toContain("workspace: acme");
    expect(rawYaml).not.toMatch(/factory|slot/i);

    const testRes = await fetch(`${started.url}/api/multica/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: true,
        workspace: "acme",
        server_url: "https://api.multica.ai",
      }),
    });
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as {
      ok: boolean;
      cli_found: boolean;
      cli_version?: string;
      server_reachable?: boolean;
      workspace?: string;
      message: string;
    };
    expect(testBody.ok).toBe(true);
    expect(testBody.cli_found).toBe(true);
    expect(testBody.cli_version).toBe("0.11.23");
    expect(testBody.server_reachable).toBe(true);
    expect(testBody.workspace).toBe("acme");
    expect(calls.length).toBeGreaterThan(0);

    const routingPut = await fetch(`${started.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: "global",
        group: "crew-axi",
        parallel: 6,
        default_timeout: 600,
        tiers: {
          low: ["grok-build:grok-4.6"],
          med: ["antigravity:gemini-4-neon"],
          hard: ["codex:gpt-6.2-sol:high"],
        },
        agents: { antigravity: "agy acp" },
      }),
    });
    expect(routingPut.status).toBe(200);
    const reloaded = loadConfig({ homeDir: home, cwd });
    expect(reloaded.config.parallel).toBe(6);
    expect(reloaded.config.multica?.enabled).toBe(true);
    expect(reloaded.config.multica?.workspace).toBe("acme");
    expect(reloaded.config.default_sop).toBeUndefined();
  });

  it("POST /api/multica/test returns missing-CLI failure as HTTP 200", async () => {
    const home = makeTempDir();
    const cwd = makeTempDir();
    const ctx = createAppContext({
      homeDir: home,
      cwd,
      exec: mockExec(() => ({
        exitCode: 127,
        stdout: "",
        stderr: "Command not found: multica",
      })),
    });
    const started = await startConfigUiServer(ctx, { port: 0 });
    servers.push(started);

    const res = await fetch(`${started.url}/api/multica/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; cli_found: boolean; message: string };
    expect(body.ok).toBe(false);
    expect(body.cli_found).toBe(false);
    expect(body.message).toMatch(/not found/i);
  });
});
