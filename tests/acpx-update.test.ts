import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AcpxClient } from "../src/acpx.js";
import {
  ACPX_UPGRADE_CMD,
  checkAcpxUpdate,
  diagnoseRouteError,
  extractErrorSummary,
  isVersionOutdated,
  writeAcpxVersionCache,
} from "../src/acpx-update.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { runJobWithFallback } from "../src/runner.js";
import { JobStore } from "../src/store.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-acpx-upd-"));
  tempDirs.push(dir);
  return dir;
}

describe("acpx update check, tail error extraction & self-diagnosis", () => {
  it("compares semver versions accurately", () => {
    expect(isVersionOutdated("0.13.1", "0.27.4")).toBe(true);
    expect(isVersionOutdated("0.27.4", "0.27.4")).toBe(false);
    expect(isVersionOutdated("0.28.0", "0.27.4")).toBe(false);
    expect(isVersionOutdated("acpx 0.13.1", "0.27.4")).toBe(true);
  });

  it("extractErrorSummary preserves the tail of long stderr output", () => {
    const noise = "npm warn deprecated pkg@1.0.0\n".repeat(40);
    const realErr = "Error: agent did not advertise that model: gpt-6.2-sol";
    const summary = extractErrorSummary(`${noise}${realErr}`, "", 1, 200);
    expect(summary).toContain("did not advertise that model: gpt-6.2-sol");
    expect(summary.length).toBeLessThanOrEqual(204);
  });

  it("caches latest version for 24h and never hits network in cacheOnly mode", async () => {
    const home = makeTempDir();
    let calls = 0;
    const nowTime = new Date("2026-12-30T00:00:00.000Z");

    const first = await checkAcpxUpdate({
      installedVersion: "0.13.1",
      homeDir: home,
      now: () => nowTime,
      fetchLatest: async () => {
        calls += 1;
        return "0.27.4";
      },
    });
    expect(calls).toBe(1);
    expect(first.outdated).toBe(true);
    expect(first.latest).toBe("0.27.4");

    // Within 24h -> hits cache, 0 network calls
    const cached = await checkAcpxUpdate({
      installedVersion: "0.13.1",
      homeDir: home,
      now: () => new Date("2026-12-30T12:00:00.000Z"),
      fetchLatest: async () => {
        calls += 1;
        return "0.99.0";
      },
    });
    expect(calls).toBe(1);
    expect(cached.latest).toBe("0.27.4");

    // cacheOnly never calls fetchLatest even if expired
    const cacheOnly = await checkAcpxUpdate({
      installedVersion: "0.13.1",
      homeDir: home,
      cacheOnly: true,
      now: () => new Date("2027-01-05T00:00:00.000Z"),
      fetchLatest: async () => {
        calls += 1;
        return "0.99.0";
      },
    });
    expect(calls).toBe(1);
    expect(cacheOnly.outdated).toBe(true);
  });

  it("diagnoseRouteError emits upgrade hint for model mismatch and stays silent for unrelated errors", () => {
    const outdated = {
      installed: "0.13.1",
      latest: "0.27.4",
      outdated: true,
      upgrade_cmd: ACPX_UPGRADE_CMD,
    };
    const hint = diagnoseRouteError("Error: agent did not advertise that model", outdated);
    expect(hint).toContain("0.13.1");
    expect(hint).toContain("0.27.4");
    expect(hint).toContain(ACPX_UPGRADE_CMD);

    expect(diagnoseRouteError("ETIMEDOUT connecting to host", outdated)).toBeNull();
  });

  it("attaches tail error and acpx upgrade hint in runJobWithFallback", async () => {
    const home = makeTempDir();
    writeAcpxVersionCache("0.27.4", { homeDir: home });
    const store = new JobStore({ stateDir: join(home, "state") });
    const id = "c-1";
    store.saveJob({
      id,
      tier: "low",
      prompt: "test",
      prompt_path: store.writePrompt(id, "test"),
      output_path: store.outputPath(id),
      cwd: home,
      mode: "exec",
      read_only: true,
      timeout: 60,
      created_at: new Date().toISOString(),
      status: "queued",
      attempts: [],
    });

    const fakeAcpx = {
      version: async () => ({ installed: true, version: "0.13.1" }),
      run: async () => ({
        exitCode: 1,
        stdout: "",
        stderr: `${"startup banner line\n".repeat(40)}Error: codex-acp did not advertise that model: gpt-6.2-sol`,
      }),
    } as unknown as AcpxClient;

    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.tiers = { low: ["codex:gpt-6.2-sol"] };

    await expect(
      runJobWithFallback(id, {
        store,
        acpx: fakeAcpx,
        config: cfg,
        homeDir: home,
        log: () => {},
      }),
    ).rejects.toThrow(/npm i -g acpx@latest/);

    const saved = store.getJob(id);
    expect(saved?.error).toContain("did not advertise that model: gpt-6.2-sol");
    expect(saved?.error).toContain("0.13.1 is behind 0.27.4");
  });
});
