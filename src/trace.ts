import type { TraceEvent } from "./types.js";

export interface ParsedAcpxLine {
  event?: TraceEvent;
  messageChunk?: string;
  thoughtChunk?: string;
}

function extractToolDetail(update: Record<string, unknown>): string | undefined {
  const locations = update.locations;
  if (Array.isArray(locations) && locations.length > 0) {
    const first = locations[0] as Record<string, unknown> | undefined;
    if (typeof first?.path === "string" && first.path.trim()) {
      return first.path.trim().slice(0, 140);
    }
  }
  const rawInput = update.rawInput;
  if (typeof rawInput === "string" && rawInput.trim()) {
    return rawInput.replace(/\s+/g, " ").trim().slice(0, 120);
  }
  if (rawInput && typeof rawInput === "object") {
    const rec = rawInput as Record<string, unknown>;
    const candidate =
      rec.command ?? rec.CommandLine ?? rec.path ?? rec.Path ?? rec.query ?? rec.url;
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.replace(/\s+/g, " ").trim().slice(0, 120);
    }
  }
  return undefined;
}

export function parseAcpxJsonLine(
  line: string,
  nowIso: () => string = () => new Date().toISOString(),
): ParsedAcpxLine | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;

  let msg: Record<string, unknown>;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    msg = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (msg.error && typeof msg.error === "object") {
    const errRec = msg.error as Record<string, unknown>;
    const errMsg =
      typeof errRec.message === "string" && errRec.message.trim()
        ? errRec.message.trim()
        : JSON.stringify(errRec);
    return {
      event: {
        ts: nowIso(),
        kind: "error",
        message: errMsg.slice(0, 300),
      },
    };
  }

  if (msg.method !== "session/update") return null;
  const params = msg.params as Record<string, unknown> | undefined;
  const update = params?.update as Record<string, unknown> | undefined;
  if (!update || typeof update !== "object") return null;

  const sessionUpdate = update.sessionUpdate;
  if (sessionUpdate === "agent_message_chunk") {
    const content = update.content as Record<string, unknown> | undefined;
    if (content?.type === "text" && typeof content.text === "string") {
      return { messageChunk: content.text };
    }
    return null;
  }

  if (sessionUpdate === "agent_thought_chunk") {
    const content = update.content as Record<string, unknown> | undefined;
    if (content?.type === "text" && typeof content.text === "string") {
      return { thoughtChunk: content.text };
    }
    return null;
  }

  if (sessionUpdate === "tool_call" || sessionUpdate === "tool_call_update") {
    const id =
      typeof update.toolCallId === "string" && update.toolCallId.trim()
        ? update.toolCallId.trim()
        : typeof update.id === "string" && update.id.trim()
          ? update.id.trim()
          : `${sessionUpdate}-${nowIso()}`;
    const toolKind =
      typeof update.kind === "string" && update.kind.trim()
        ? update.kind.trim()
        : undefined;
    const title =
      typeof update.title === "string" && update.title.trim()
        ? update.title.trim()
        : toolKind ?? "tool";
    const status =
      typeof update.status === "string" && update.status.trim()
        ? update.status.trim()
        : "in_progress";
    const detail = extractToolDetail(update);
    return {
      event: {
        ts: nowIso(),
        kind: "tool",
        id,
        title,
        toolKind,
        status,
        detail,
      },
    };
  }

  if (sessionUpdate === "plan" && Array.isArray(update.entries)) {
    const entries = update.entries
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
      .map((e) => ({
        content: typeof e.content === "string" ? e.content : String(e.content ?? ""),
        status: typeof e.status === "string" ? e.status : "pending",
      }))
      .filter((e) => e.content.trim().length > 0);
    if (entries.length > 0) {
      return {
        event: {
          ts: nowIso(),
          kind: "plan",
          entries,
        },
      };
    }
  }

  return null;
}

export interface TraceToolStep {
  id: string;
  title: string;
  toolKind?: string;
  status: string;
  detail?: string;
  ts: string;
}

export interface TraceSummary {
  currentRoute?: string;
  thought?: string;
  message?: string;
  plan: Array<{ content: string; status: string }>;
  steps: TraceToolStep[];
  errors: string[];
  eventCount: number;
}

export function summarizeTrace(events: TraceEvent[]): TraceSummary {
  const stepMap = new Map<string, TraceToolStep>();
  const stepOrder: string[] = [];
  let currentRoute: string | undefined;
  let thought: string | undefined;
  let message: string | undefined;
  let plan: Array<{ content: string; status: string }> = [];
  const errors: string[] = [];

  for (const ev of events) {
    if (ev.kind === "route_start") {
      currentRoute = ev.route;
    } else if (ev.kind === "thought") {
      const trimmed = ev.text.trim();
      if (trimmed) thought = trimmed.slice(-500);
    } else if (ev.kind === "message") {
      message = ev.text;
    } else if (ev.kind === "plan") {
      plan = ev.entries;
    } else if (ev.kind === "error") {
      errors.push(ev.message);
    } else if (ev.kind === "tool") {
      const existing = stepMap.get(ev.id);
      if (existing) {
        if (ev.title && ev.title !== "tool") existing.title = ev.title;
        if (ev.toolKind) existing.toolKind = ev.toolKind;
        if (ev.status) existing.status = ev.status;
        if (ev.detail) existing.detail = ev.detail;
        existing.ts = ev.ts;
      } else {
        stepOrder.push(ev.id);
        stepMap.set(ev.id, {
          id: ev.id,
          title: ev.title,
          toolKind: ev.toolKind,
          status: ev.status,
          detail: ev.detail,
          ts: ev.ts,
        });
      }
    }
  }

  return {
    currentRoute,
    thought,
    message,
    plan,
    steps: stepOrder.map((id) => stepMap.get(id)!),
    errors,
    eventCount: events.length,
  };
}
