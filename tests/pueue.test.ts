import { describe, expect, it, vi } from "vitest";
import { AxiError, exitCodeForError } from "axi-sdk-js";
import { normalizePueueStatus, PueueClient } from "../src/pueue.js";
import type { ExecFn } from "../src/types.js";

describe("normalizePueueStatus", () => {
  it("normalizes Pueue v4 status shapes", () => {
    expect(normalizePueueStatus("Queued")).toBe("queued");
    expect(normalizePueueStatus({ Queued: { enqueued_at: "2026-01-01" } })).toBe("queued");
    expect(normalizePueueStatus({ Running: { start: "2026-01-01" } })).toBe("running");
    expect(normalizePueueStatus({ Done: { result: "Success" } })).toBe("done");
    expect(normalizePueueStatus({ Done: { result: { Failed: 1 } } })).toBe("failed");
    expect(normalizePueueStatus({ Done: { result: "Killed" } })).toBe("killed");
    expect(normalizePueueStatus({ Done: "Success" })).toBe("done");
  });
});

describe("PueueClient", () => {
  it("creates missing group via ensureGroup", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_cmd, args) => {
      calls.push(args);
      if (args[0] === "status") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            tasks: {},
            groups: { default: { status: "Running", parallel_tasks: 1 } },
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const client = new PueueClient({ exec });
    await client.ensureGroup("crew-axi", 4);
    expect(calls).toEqual([
      ["status", "--json"],
      ["group", "add", "crew-axi", "-p", "4"],
    ]);
  });

  it("enqueues task and parses numeric task id", async () => {
    const exec: ExecFn = vi.fn(async () => ({
      exitCode: 0,
      stdout: "42\n",
      stderr: "",
    }));
    const client = new PueueClient({ exec });
    const id = await client.add({
      group: "crew-axi",
      cwd: "/tmp/repo",
      label: "c-1:low",
      command: ["node", "crew-axi.js", "_run", "c-1"],
    });
    expect(id).toBe(42);
    expect(exec).toHaveBeenCalledWith(
      "pueue",
      [
        "add",
        "-g",
        "crew-axi",
        "-w",
        "/tmp/repo",
        "-l",
        "c-1:low",
        "-p",
        "--escape",
        "--",
        "node",
        "crew-axi.js",
        "_run",
        "c-1",
      ],
      undefined,
    );
  });

  it("throws PUEUE_UNAVAILABLE (exit 1) when daemon is down", async () => {
    const exec: ExecFn = vi.fn(async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "Failed to initialize stream",
    }));
    const client = new PueueClient({ exec });
    await expect(client.status()).rejects.toThrowError(AxiError);
    try {
      await client.status();
    } catch (err) {
      expect(exitCodeForError(err)).toBe(1);
    }
  });

  it("reads log JSON output cleanly", async () => {
    const exec: ExecFn = vi.fn(async () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        "7": { task: { id: 7 }, output: "hello from task 7" },
      }),
      stderr: "",
    }));
    const client = new PueueClient({ exec });
    expect(await client.log(7, true)).toBe("hello from task 7");
  });
});
