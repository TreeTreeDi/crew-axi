import { describe, expect, it } from "vitest";
import { AcpxClient } from "../src/acpx.js";
import { parseAcpxJsonLine, summarizeTrace } from "../src/trace.js";
import type { TraceEvent } from "../src/types.js";

describe("trace parser and summarizer", () => {
  const fixedTs = () => "2026-12-23T06:00:00.000Z";

  it("parses session/update events and ignores non-JSON lines", () => {
    expect(parseAcpxJsonLine("plain log line", fixedTs)).toBeNull();
    expect(parseAcpxJsonLine("{not json", fixedTs)).toBeNull();

    const msg = parseAcpxJsonLine(
      JSON.stringify({
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Hello " },
          },
        },
      }),
      fixedTs,
    );
    expect(msg?.messageChunk).toBe("Hello ");

    const thought = parseAcpxJsonLine(
      JSON.stringify({
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: "Checking file" },
          },
        },
      }),
      fixedTs,
    );
    expect(thought?.thoughtChunk).toBe("Checking file");

    const tool = parseAcpxJsonLine(
      JSON.stringify({
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t-1",
            title: "Read file",
            kind: "read",
            status: "in_progress",
            locations: [{ path: "/tmp/demo.ts" }],
          },
        },
      }),
      fixedTs,
    );
    expect(tool?.event).toEqual({
      ts: fixedTs(),
      kind: "tool",
      id: "t-1",
      title: "Read file",
      toolKind: "read",
      status: "in_progress",
      detail: "/tmp/demo.ts",
    });

    const plan = parseAcpxJsonLine(
      JSON.stringify({
        method: "session/update",
        params: {
          update: {
            sessionUpdate: "plan",
            entries: [
              { content: "Inspect code", status: "completed" },
              { content: "Run tests", status: "pending" },
            ],
          },
        },
      }),
      fixedTs,
    );
    expect(plan?.event?.kind).toBe("plan");

    const err = parseAcpxJsonLine(
      JSON.stringify({
        error: { message: "boom" },
      }),
      fixedTs,
    );
    expect(err?.event).toEqual({
      ts: fixedTs(),
      kind: "error",
      message: "boom",
    });
  });

  it("summarizes trace events and collapses tool updates by id", () => {
    const events: TraceEvent[] = [
      {
        ts: "2026-12-23T06:00:00.000Z",
        kind: "route_start",
        route: "grok-build:grok-4.6?fast=true",
        attempt: 1,
        total: 2,
      },
      {
        ts: "2026-12-23T06:00:01.000Z",
        kind: "tool",
        id: "t-1",
        title: "run_command",
        status: "in_progress",
        detail: "npm test",
      },
      {
        ts: "2026-12-23T06:00:02.000Z",
        kind: "thought",
        text: "Running unit tests now",
      },
      {
        ts: "2026-12-23T06:00:03.000Z",
        kind: "tool",
        id: "t-1",
        title: "tool",
        status: "completed",
      },
      {
        ts: "2026-12-23T06:00:04.000Z",
        kind: "message",
        text: "All tests pass.",
      },
      {
        ts: "2026-12-23T06:00:05.000Z",
        kind: "plan",
        entries: [{ content: "Verify build", status: "completed" }],
      },
      {
        ts: "2026-12-23T06:00:06.000Z",
        kind: "error",
        message: "minor warning",
      },
    ];

    const summary = summarizeTrace(events);
    expect(summary.currentRoute).toBe("grok-build:grok-4.6?fast=true");
    expect(summary.thought).toBe("Running unit tests now");
    expect(summary.message).toBe("All tests pass.");
    expect(summary.plan).toEqual([{ content: "Verify build", status: "completed" }]);
    expect(summary.errors).toEqual(["minor warning"]);
    expect(summary.steps).toHaveLength(1);
    expect(summary.steps[0]).toMatchObject({
      id: "t-1",
      title: "run_command",
      status: "completed",
      detail: "npm test",
    });
    expect(summary.eventCount).toBe(7);
  });

  it("streams --format json via AcpxClient.run and returns clean concatenated assistant output", async () => {
    const capturedArgs: string[][] = [];
    const traceEvents: TraceEvent[] = [];

    const client = new AcpxClient({
      exec: async (_cmd, args, options) => {
        capturedArgs.push(args);
        const lines = [
          JSON.stringify({
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-1",
                title: "read_file",
                status: "in_progress",
                locations: [{ path: "src/index.ts" }],
              },
            },
          }),
          JSON.stringify({
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Part 1 " },
              },
            },
          }),
          JSON.stringify({
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "tc-1",
                status: "completed",
              },
            },
          }),
          JSON.stringify({
            method: "session/update",
            params: {
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Part 2" },
              },
            },
          }),
        ];
        for (const line of lines) {
          options?.onStdoutLine?.(line);
        }
        return { exitCode: 0, stdout: lines.join("\n"), stderr: "" };
      },
    });

    const res = await client.run({
      route: { raw: "codex:gpt-6.2-sol", agent: "codex", model: "gpt-6.2-sol" },
      cwd: "/tmp",
      mode: "exec",
      readOnly: true,
      timeoutSec: 60,
      promptText: "hi",
      onTraceEvent: (ev) => traceEvents.push(ev),
    });

    expect(res.exitCode).toBe(0);
    expect(res.stdout).toBe("Part 1 Part 2");
    expect(capturedArgs[0]).toContain("--format");
    expect(capturedArgs[0]).toContain("json");
    expect(traceEvents.some((e) => e.kind === "tool" && e.id === "tc-1" && e.status === "in_progress")).toBe(true);
    expect(traceEvents.some((e) => e.kind === "tool" && e.id === "tc-1" && e.status === "completed")).toBe(true);
  });
});
