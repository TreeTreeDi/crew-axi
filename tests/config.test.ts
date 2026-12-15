import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AxiError, exitCodeForError } from "axi-sdk-js";
import {
  DEFAULT_CONFIG,
  loadConfig,
  parseRoute,
  resolveTierRoutes,
  writeConfigPatch,
} from "../src/config.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-cfg-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("parseRoute", () => {
  it("parses agent-only, agent:model, and agent:model:effort", () => {
    expect(parseRoute("codex")).toEqual({ raw: "codex", agent: "codex" });
    expect(parseRoute("grok-build:grok-4.5")).toEqual({
      raw: "grok-build:grok-4.5",
      agent: "grok-build",
      model: "grok-4.5",
    });
    expect(parseRoute("codex:gpt-6.2-sol:high")).toEqual({
      raw: "codex:gpt-6.2-sol:high",
      agent: "codex",
      model: "gpt-6.2-sol",
      effort: "high",
    });
  });

  it("throws VALIDATION_ERROR (exit 2) for invalid routes", () => {
    for (const bad of ["", "   ", ":model", "a:b:c:d"]) {
      expect(() => parseRoute(bad)).toThrowError(AxiError);
      try {
        parseRoute(bad);
      } catch (err) {
        expect(exitCodeForError(err)).toBe(2);
      }
    }
  });
});

describe("loadConfig & merging", () => {
  it("falls back to DEFAULT_CONFIG when no files exist", () => {
    const dir = makeTempDir();
    const loaded = loadConfig({ homeDir: dir, cwd: dir });
    expect(loaded.globalExists).toBe(false);
    expect(loaded.projectExists).toBe(false);
    expect(loaded.config.group).toBe(DEFAULT_CONFIG.group);
    expect(loaded.config.parallel).toBe(DEFAULT_CONFIG.parallel);
    expect(loaded.sources.tiers.low).toBe("default");
  });

  it("merges global and project .crew-axi.yaml field-by-field and supports custom tiers", () => {
    const home = makeTempDir();
    const repo = makeTempDir();
    const nested = join(repo, "packages", "web");
    mkdirSync(nested, { recursive: true });

    const globalPath = join(home, ".config", "crew-axi", "config.yaml");
    mkdirSync(join(home, ".config", "crew-axi"), { recursive: true });
    writeFileSync(
      globalPath,
      [
        "parallel: 6",
        "tiers:",
        "  low:",
        "    - grok-build:grok-4.5",
        "  med:",
        "    - antigravity:gemini-4-neon",
      ].join("\n"),
      "utf8",
    );

    writeFileSync(
      join(repo, ".crew-axi.yaml"),
      [
        "default_timeout: 300",
        "tiers:",
        "  med:",
        "    - grok-build:grok-4.6",
        "  review:",
        "    - codex:gpt-6.2-sol:medium",
      ].join("\n"),
      "utf8",
    );

    const loaded = loadConfig({ homeDir: home, cwd: nested });
    expect(loaded.globalExists).toBe(true);
    expect(loaded.projectExists).toBe(true);
    expect(loaded.config.parallel).toBe(6);
    expect(loaded.sources.parallel).toBe("global");
    expect(loaded.config.default_timeout).toBe(300);
    expect(loaded.sources.default_timeout).toBe("project");

    // Global low preserved, project med overrides global med, project adds review
    expect(loaded.config.tiers.low).toEqual(["grok-build:grok-4.5"]);
    expect(loaded.sources.tiers.low).toBe("global");
    expect(loaded.config.tiers.med).toEqual(["grok-build:grok-4.6"]);
    expect(loaded.sources.tiers.med).toBe("project");
    expect(loaded.config.tiers.review).toEqual(["codex:gpt-6.2-sol:medium"]);
    expect(loaded.sources.tiers.review).toBe("project");
    // Built-in hard still available from default
    expect(loaded.sources.tiers.hard).toBe("default");
  });

  it("throws VALIDATION_ERROR on unknown tier", () => {
    const dir = makeTempDir();
    const { config } = loadConfig({ homeDir: dir, cwd: dir });
    expect(() => resolveTierRoutes(config, "nonexistent")).toThrowError(AxiError);
  });

  it("patches config files without clobbering existing fields", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "config.yaml");
    writeConfigPatch(cfgPath, { parallel: 8 });
    writeConfigPatch(cfgPath, {
      tierUpdate: { name: "research", routes: ["antigravity:gemini-4-neon", "grok-build:grok-4.6"] },
    });
    const loaded = loadConfig({ homeDir: dir, cwd: dir, globalConfigPath: cfgPath });
    expect(loaded.config.parallel).toBe(8);
    expect(loaded.config.tiers.research).toEqual([
      "antigravity:gemini-4-neon",
      "grok-build:grok-4.6",
    ]);
  });
});
