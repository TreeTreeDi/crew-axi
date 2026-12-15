import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiError, exitCodeForError } from "axi-sdk-js";
import { AcpxClient } from "../src/acpx.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { runJobWithFallback } from "../src/runner.js";
import { JobStore } from "../src/store.js";
import type { ExecFn, JobRecord } from "../src/types.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "crew-axi-run-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function seedJob(store: JobStore, tier = "med"): JobRecord {
  const id = store.nextJobId();
  const promptPath = store.writePrompt(id, "Inspect auth module");
  const job: JobRecord = {
    id,
    tier,
    prompt: "Inspect auth module",
    prompt_path: promptPath,
    output_path: store.outputPath(id),
    cwd: store.stateDir,
    mode: "exec",
    read_only: true,
    timeout: 120,
    created_at: "2026-12-15T00:00:00.000Z",
    status: "queued",
    attempts: [],
  };
  store.saveJob(job);
  return job;
}

describe("runJobWithFallback", () => {
  it("falls back to second candidate when primary hits rate limit", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: dir });
    const job = seedJob(store, "med");

    let callCount = 0;
    const exec: ExecFn = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return { exitCode: 1, stdout: "", stderr: "429 Too Many Requests" };
      }
      return { exitCode: 0, stdout: "Audit complete: 0 issues.\n", stderr: "" };
    });

    const logs: string[] = [];
    const result = await runJobWithFallback(job.id, {
      store,
      acpx: new AcpxClient({ exec }),
      config: DEFAULT_CONFIG,
      log: (line) => logs.push(line),
    });

    expect(result.status).toBe("done");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].ok).toBe(false);
    expect(result.attempts[0].error).toContain("429");
    expect(result.attempts[1].ok).toBe(true);
    expect(result.used_route).toBe(DEFAULT_CONFIG.tiers.med[1]);
    expect(store.readOutput(result)).toBe("Audit complete: 0 issues.");
    expect(logs[0]).toMatch(/^\[crew-axi\] c-\d+ start tier=med mode=exec routes=2 /);
    expect(logs).toContainEqual(
      expect.stringMatching(/^\[crew-axi\] c-\d+ try 1\/2: antigravity:gemini-4-neon$/),
    );
    expect(logs).toContainEqual(
      expect.stringMatching(
        /^\[crew-axi\] c-\d+ failed in \d+s \(route=antigravity:gemini-4-neon, exit=1\): 429 Too Many Requests$/,
      ),
    );
    expect(logs).toContainEqual(
      expect.stringMatching(/^\[crew-axi\] c-\d+ try 2\/2: grok-build:grok-4\.6$/),
    );
    expect(logs).toContainEqual(
      expect.stringMatching(
        /^\[crew-axi\] c-\d+ done in \d+s \(route=grok-build:grok-4\.6, bytes=\d+\)$/,
      ),
    );
  });

  it("throws ALL_ROUTES_FAILED (exit 1) when every route in tier fails", async () => {
    const dir = makeTempDir();
    const store = new JobStore({ stateDir: dir });
    const job = seedJob(store, "hard");

    const exec: ExecFn = vi.fn(async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "quota exceeded",
    }));

    const logs: string[] = [];
    let caught: unknown;
    try {
      await runJobWithFallback(job.id, {
        store,
        acpx: new AcpxClient({ exec }),
        config: DEFAULT_CONFIG,
        log: (line) => logs.push(line),
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AxiError);
    expect((caught as AxiError).code).toBe("ALL_ROUTES_FAILED");
    expect(exitCodeForError(caught)).toBe(1);

    const saved = store.getJob(job.id)!;
    const routeCount = DEFAULT_CONFIG.tiers.hard.length;
    expect(saved.status).toBe("failed");
    expect(saved.attempts).toHaveLength(routeCount);
    expect(logs).toContainEqual(
      expect.stringMatching(new RegExp(`^\\[crew-axi\\] c-\\d+ try 1/${routeCount}: `)),
    );
    expect(logs.filter((l) => l.includes("failed in")).length).toBe(routeCount);
    expect(logs.at(-1)).toMatch(
      new RegExp(`^\\[crew-axi\\] c-\\d+ failed all ${routeCount} routes$`),
    );
  });
});
