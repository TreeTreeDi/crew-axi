import { describe, expect, it, vi } from "vitest";
import {
  AcpxClient,
  buildAcpxCancelArgs,
  buildAcpxCloseSessionArgs,
  buildAcpxEnsureSessionArgs,
  buildAcpxPromptArgs,
  buildAcpxSetOptionArgs,
  buildAcpxSteerPromptArgs,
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

  it("uses --approve-reads when readOnly is true and --agent for antigravity (keeping bare model name)", () => {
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

    const orchArgs = buildAcpxPromptArgs({
      route: parseRoute("antigravity:gemini-pro-orchestrator"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: true,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
    });
    const mIdx = orchArgs.indexOf("--model");
    expect(orchArgs[mIdx + 1]).toBe("gemini-pro-orchestrator");
  });

  it("maps effort to hyphen suffix for antigravity/agy models without double-appending", () => {
    const mediumArgs = buildAcpxPromptArgs({
      route: parseRoute("antigravity:gemini-4-neon:medium"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
    });
    const modelIdx = mediumArgs.indexOf("--model");
    expect(mediumArgs[modelIdx + 1]).toBe("gemini-4-neon-medium");

    const alreadySuffixed = buildAcpxPromptArgs({
      route: parseRoute("antigravity:gemini-4-neon-high:high"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
    });
    const idx2 = alreadySuffixed.indexOf("--model");
    expect(alreadySuffixed[idx2 + 1]).toBe("gemini-4-neon-high");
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
    expect(promptArgs).toContain("prompt");
    expect(promptArgs).toContain("-s");
    expect(promptArgs).toContain("crew-c-1");
    expect(promptArgs).not.toContain("exec");

    const agySessionArgs = buildAcpxPromptArgs({
      route: parseRoute("antigravity:gemini-helium"),
      cwd: "/tmp/work",
      mode: "session",
      readOnly: true,
      timeoutSec: 300,
      promptFile: "/tmp/p.txt",
      sessionName: "crew-c-1",
    });
    expect(agySessionArgs.slice(-5)).toEqual(["prompt", "-s", "crew-c-1", "-f", "/tmp/p.txt"]);

    expect(
      buildAcpxCancelArgs({
        route: req.route,
        cwd: req.cwd,
        sessionName: "crew-c-1",
      }),
    ).toEqual(["--cwd", "/tmp/work", "grok-build", "cancel", "-s", "crew-c-1"]);

    expect(
      buildAcpxCancelArgs({
        route: parseRoute("antigravity:gemini-4-neon"),
        cwd: "/tmp/work",
        sessionName: "crew-c-1",
      }),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--agent",
      "agy acp",
      "cancel",
      "-s",
      "crew-c-1",
    ]);
  });

  it("builds steer prompt args with --no-wait, -s, -f, and custom --agent before prompt", () => {
    expect(
      buildAcpxSteerPromptArgs({
        route: parseRoute("grok-build:grok-4.6"),
        cwd: "/tmp/work",
        readOnly: false,
        timeoutSec: 300,
        sessionName: "crew-c-1",
        promptFile: "/tmp/p.txt",
      }),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--approve-all",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "300",
      "--model",
      "grok-4.6",
      "grok-build",
      "prompt",
      "-s",
      "crew-c-1",
      "--no-wait",
      "-f",
      "/tmp/p.txt",
    ]);

    expect(
      buildAcpxSteerPromptArgs(
        {
          route: parseRoute("antigravity:gemini-4-neon"),
          cwd: "/tmp/work",
          readOnly: true,
          timeoutSec: 120,
          sessionName: "crew-c-2",
          promptFile: "/tmp/p.txt",
          interrupt: true,
        },
        { noWait: false },
      ),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--approve-reads",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "120",
      "--model",
      "gemini-4-neon",
      "--agent",
      "agy acp",
      "prompt",
      "-s",
      "crew-c-2",
      "-f",
      "/tmp/p.txt",
    ]);
  });

  it("builds set-option and close-session args for builtin and custom agents", () => {
    expect(
      buildAcpxSetOptionArgs({
        route: parseRoute("grok-build:grok-4.6?fast=true"),
        cwd: "/tmp/work",
        timeoutSec: 120,
        sessionName: "crew-exec-1",
        key: "fast",
        value: "true",
      }),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "120",
      "grok-build",
      "set",
      "-s",
      "crew-exec-1",
      "fast",
      "true",
    ]);

    expect(
      buildAcpxSetOptionArgs({
        route: parseRoute("antigravity:gemini-4-neon?fast=true"),
        cwd: "/tmp/work",
        timeoutSec: 120,
        sessionName: "crew-exec-1",
        key: "fast",
        value: "true",
      }),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "--non-interactive-permissions",
      "deny",
      "--timeout",
      "120",
      "--agent",
      "agy acp",
      "set",
      "-s",
      "crew-exec-1",
      "fast",
      "true",
    ]);

    expect(
      buildAcpxCloseSessionArgs({
        route: parseRoute("grok-build:grok-4.6?fast=true"),
        cwd: "/tmp/work",
        sessionName: "crew-exec-1",
      }),
    ).toEqual([
      "--cwd",
      "/tmp/work",
      "--format",
      "quiet",
      "grok-build",
      "sessions",
      "close",
      "crew-exec-1",
    ]);
  });
});

describe("AcpxClient.run", () => {
  it("runs single exec call when exec mode has no route options", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    });

    const client = new AcpxClient({ exec });
    const res = await client.run({
      route: parseRoute("grok-build:grok-4.6"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 120,
      promptFile: "/tmp/p.txt",
    });

    expect(res.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("exec");
  });

  it("uses ephemeral session + set + close in exec mode when route has options", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "fast reply", stderr: "" };
    });

    const client = new AcpxClient({
      exec,
      ephemeralSessionName: () => "crew-exec-test",
    });
    const res = await client.run({
      route: parseRoute("grok-build:grok-4.6?fast=true&reasoning_effort=low"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 120,
      promptFile: "/tmp/p.txt",
    });

    expect(res.exitCode).toBe(0);
    expect(res.stdout).toBe("fast reply");
    expect(calls).toHaveLength(5);
    expect(calls[0]).toContain("sessions");
    expect(calls[0]).toContain("new");
    expect(calls[0]).toContain("crew-exec-test");
    expect(calls[1].slice(-5)).toEqual(["set", "-s", "crew-exec-test", "fast", "true"]);
    expect(calls[2].slice(-5)).toEqual([
      "set",
      "-s",
      "crew-exec-test",
      "reasoning_effort",
      "low",
    ]);
    expect(calls[3]).toContain("-s");
    expect(calls[3]).toContain("crew-exec-test");
    expect(calls[3]).toContain("-f");
    expect(calls[4].slice(-3)).toEqual(["sessions", "close", "crew-exec-test"]);
  });

  it("closes ephemeral session even when applying a route option fails", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args.includes("set")) {
        return { exitCode: 1, stdout: "", stderr: "unsupported config option" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const client = new AcpxClient({
      exec,
      ephemeralSessionName: () => "crew-exec-fail",
    });
    const res = await client.run({
      route: parseRoute("grok-build:grok-4.6?fast=true"),
      cwd: "/tmp/work",
      mode: "exec",
      readOnly: false,
      timeoutSec: 120,
      promptFile: "/tmp/p.txt",
    });

    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("unsupported config option");
    expect(calls).toHaveLength(3);
    expect(calls[2].slice(-3)).toEqual(["sessions", "close", "crew-exec-fail"]);
  });

  it("runs sessions ensure, set options, then prompt in session mode without closing", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    });

    const client = new AcpxClient({ exec });
    const res = await client.run({
      route: parseRoute("grok-build:grok-4.5?fast=true"),
      cwd: "/tmp/work",
      mode: "session",
      readOnly: false,
      timeoutSec: 120,
      promptFile: "/tmp/p.txt",
      sessionName: "crew-c-2",
    });

    expect(res.exitCode).toBe(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain("ensure");
    expect(calls[1].slice(-5)).toEqual(["set", "-s", "crew-c-2", "fast", "true"]);
    expect(calls[2]).toContain("-s");
    expect(calls[2]).toContain("-f");
  });
});

describe("AcpxClient.steerSession", () => {
  it("queues a follow-up with prompt -s --no-wait -f", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "queued", stderr: "" };
    });
    const client = new AcpxClient({ exec });
    const res = await client.steerSession({
      route: parseRoute("grok-build:grok-4.6"),
      cwd: "/tmp/work",
      readOnly: false,
      timeoutSec: 120,
      sessionName: "crew-c-1",
      promptFile: "/tmp/p.txt",
    });
    expect(res.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("prompt");
    expect(calls[0]).toContain("-s");
    expect(calls[0]).toContain("crew-c-1");
    expect(calls[0]).toContain("--no-wait");
    expect(calls[0]).toContain("-f");
    expect(calls[0]).not.toContain("cancel");
  });

  it("cancels the in-flight turn before prompting when interrupt is set", async () => {
    const calls: string[][] = [];
    const exec: ExecFn = vi.fn(async (_bin, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "rewritten", stderr: "" };
    });
    const client = new AcpxClient({ exec });
    const res = await client.steerSession({
      route: parseRoute("grok-build:grok-4.6"),
      cwd: "/tmp/work",
      readOnly: false,
      timeoutSec: 120,
      sessionName: "crew-c-1",
      promptFile: "/tmp/p.txt",
      interrupt: true,
    });
    expect(res.exitCode).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual([
      "--cwd",
      "/tmp/work",
      "grok-build",
      "cancel",
      "-s",
      "crew-c-1",
    ]);
    expect(calls[1]).toContain("prompt");
    expect(calls[1]).toContain("-s");
    expect(calls[1]).toContain("crew-c-1");
    expect(calls[1]).toContain("-f");
    expect(calls[1]).not.toContain("--no-wait");
  });
});
