import { describe, expect, it, vi } from "vitest";
import {
  AcpxClient,
  buildAcpxCancelArgs,
  buildAcpxEnsureSessionArgs,
  buildAcpxPromptArgs,
} from "../src/acpx.js";
import { parseRoute } from "../src/config.js";
import type { ExecFn } from "../src/types.js";

describe("acpx argument builders", () => {
  it("builds exec args for built-in agent with model+effort and approve-all", () => {
    const args = buildAcpxPromptArgs({
      route: parseRoute("codex:gpt-6.2-sol:high"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 600,
      promptFile: "/tmp/p.txt",
    });
    expect(args).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--approve-all",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "600",
      "--model",
      "gpt-6.2-sol[high]",
      "codex",
      "exec",
      "-f",
      "/tmp/p.txt",
    ]);
  });

  it("uses --approve-reads when readOnly is true and --agent for antigravity", () => {
    const args = buildAcpxPromptArgs({
      route: parseRoute("antigravity:gemini-4-neon"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: true,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
    });
    expect(args).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--approve-reads",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "300",
      "--model",
      "gemini-4-neon",
      "--agent",
      "agy acp",
      "exec",
      "-f",
      "/tmp/p.txt",
    ]);
  });

  it("builds session ensure, prompt, and cancel args", () => {
    const req = {
      route: parseRoute("grok-build:grok-4.6"),
      cwd: "/tmp/work",
      mode: "session" as const,
      readOnly: false,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
      sessionName: "crew-c-1",
    };

    expect(buildAcpxEnsureSessionArgs(req)).toContain("sessions");
    expect(buildAcpxEnsureSessionArgs(req)).toContain("crew-c-1");

    const promptArgs = buildAcpxPromptArgs(req);
    expect(promptArgs).toContain("grok-build");
    expect(promptArgs).toContain("-s");
    expect(promptArgs).toContain("crew-c-1");
    expect(promptArgs).not.toContain("exec");

    expect(
      buildAcpxCancelArgs({
        route: req.route,
        cwd: req.cwd,
        sessionName: "crew-c-1",
      }),
    ).toEqual(["--cwd", "/tmp/work", "grok-build", "cancel", "-s", "crew-c-1"]);
  });
});

describe("AcpxClient.run", () => {
  it("runs sessions ensure before prompt in session mode", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    });

    const client = new AcpxClient({ exec });
    const res = await client.run({
      route: parseRoute("grok-build:grok-4.5"),
      cwd: "/tmp/work",
      mode: "session",
      readOnly: false,
      timeoutSec: 120,
      promptFile: "/tmp/p.txt",
      sessionName: "crew-c-2",
    });

    expect(res.exitCode).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("ensure");
    expect(calls[1]).toContain("-s");
  });
});
