import type { AgentInfo, DraftConfig, JobLogPayload, JobSummary, StatsPayload, TraceToolStep } from "../lib/api";
import type { PreviewFixture } from "./types";

const T0 = Date.parse("2026-12-23T08:40:00.000Z");

function iso(offsetMs: number): string {
  return new Date(T0 + offsetMs).toISOString();
}

function dur(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

export const STREAM_CORPUS = [
  "Scanning `src/runner.ts` for fallback edges.\n\n",
  "## Findings so far\n\n",
  "1. Rate-limit exits skip `attempts[].ended_at` when acpx dies mid-stream.\n",
  "2. `hard` chain advances, but the live trace still labels the dead route.\n",
  "3. Mermaid below is the observed state machine — not a proposal.\n\n",
  "```mermaid\nflowchart LR\n  spawn[spawn --tier hard] --> q[pueue queue]\n  q --> r1[codex:gpt-6.2-sol:high]\n  r1 -->|rate limit| r2[antigravity:gemini-4-neon]\n  r2 --> wait[crew-axi wait]\n  wait --> read[read --full]\n```\n\n",
  "### Patch sketch\n\n",
  "- Keep `currentRoute` in the trace header while the next candidate boots.\n",
  "- Surface `killed` as a first-class cancel, not a failed attempt.\n",
  "- Truncate thought tails on CJK punctuation, not byte windows.\n\n",
  "> Do **not** invent a chat box. This surface is observe + cancel only.\n\n",
  "```ts\nif (status === 'killed') return summarizeCancel(job);\n```\n\n",
  "Next: rewrite the retry table so fallbacks are a column, not a surprise.\n",
].join("");

const jobs: JobSummary[] = [
  {
    id: "c-24",
    tier: "hard",
    status: "queued",
    mode: "exec",
    prompt: "Rewrite retry state machine and add unit tests for cancel mid-fallback",
    promptPreview: "Rewrite retry state machine and add unit tests for cancel mid-fallback",
    attempts: 0,
    duration: "queued",
    created_at: iso(18 * 60_000),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-23",
    tier: "hard",
    status: "running",
    mode: "session",
    prompt: "Diagnose why hard-tier jobs stall on the second fallback after a Codex rate limit",
    promptPreview: "Diagnose why hard-tier jobs stall on the second fallback after a Codex rate limit",
    used_route: "antigravity:gemini-4-neon",
    attempts: 2,
    duration: dur(7 * 60_000 + 12_000),
    created_at: iso(8 * 60_000),
    started_at: iso(8 * 60_000 + 900),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-22",
    tier: "med",
    status: "running",
    mode: "exec",
    prompt: "Audit auth middleware and emit a Mermaid threat map of session + steer races",
    promptPreview: "Audit auth middleware and emit a Mermaid threat map of session + steer races",
    used_route: "antigravity:gemini-4-neon",
    attempts: 1,
    duration: dur(3 * 60_000 + 40_000),
    created_at: iso(12 * 60_000),
    started_at: iso(12 * 60_000 + 400),
    cwd: "/Users/shane/src/treehouse",
  },
  {
    id: "c-21",
    tier: "low",
    status: "running",
    mode: "exec",
    prompt: "Scan src/ for deprecated token helpers",
    promptPreview: "Scan src/ for deprecated token helpers",
    used_route: "grok-build:grok-4.6?fast=true",
    attempts: 1,
    duration: dur(48_000),
    created_at: iso(16 * 60_000),
    started_at: iso(16 * 60_000 + 200),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-20",
    tier: "low",
    status: "done",
    mode: "exec",
    prompt: "Summarize last 20 commits touching src/ui",
    promptPreview: "Summarize last 20 commits touching src/ui",
    used_route: "grok-build:grok-4.6?fast=true",
    attempts: 1,
    duration: "41s",
    created_at: iso(-22 * 60_000),
    started_at: iso(-22 * 60_000 + 100),
    ended_at: iso(-22 * 60_000 + 41_000),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-19",
    tier: "med",
    status: "done",
    mode: "session",
    prompt: "Review ConfigView tag chips against SKILL.md sync markers",
    promptPreview: "Review ConfigView tag chips against SKILL.md sync markers",
    used_route: "grok-build:grok-4.6",
    attempts: 1,
    duration: "2m 08s",
    created_at: iso(-48 * 60_000),
    started_at: iso(-48 * 60_000 + 200),
    ended_at: iso(-48 * 60_000 + 128_000),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-18",
    tier: "hard",
    status: "failed",
    mode: "exec",
    prompt: "Port WKWebView GPU pause to the previous Vite bundle",
    promptPreview: "Port WKWebView GPU pause to the previous Vite bundle",
    used_route: "antigravity:gemini-4-neon",
    attempts: 2,
    duration: "4m 11s",
    created_at: iso(-90 * 60_000),
    started_at: iso(-90 * 60_000 + 300),
    ended_at: iso(-90 * 60_000 + 251_000),
    cwd: "/Users/shane/src/crew-axi",
    error: "All fallback routes failed: rate_limit → tool_error",
  },
  {
    id: "c-17",
    tier: "low",
    status: "killed",
    mode: "exec",
    prompt: "Enumerate unused lucide icons in the header",
    promptPreview: "Enumerate unused lucide icons in the header",
    used_route: "gemini:flash",
    attempts: 1,
    duration: "12s",
    created_at: iso(-110 * 60_000),
    started_at: iso(-110 * 60_000 + 80),
    ended_at: iso(-110 * 60_000 + 12_000),
    cwd: "/Users/shane/src/crew-axi",
  },
  {
    id: "c-16",
    tier: "med",
    status: "done",
    mode: "exec",
    prompt: "Diff stats aggregation for 7d vs all ranges",
    promptPreview: "Diff stats aggregation for 7d vs all ranges",
    used_route: "grok-build:grok-4.6",
    attempts: 1,
    duration: "1m 44s",
    created_at: iso(-140 * 60_000),
    started_at: iso(-140 * 60_000 + 150),
    ended_at: iso(-140 * 60_000 + 104_000),
    cwd: "/Users/shane/work/notes",
  },
  {
    id: "c-15",
    tier: "hard",
    status: "done",
    mode: "session",
    prompt: "Implement interactive tier_notes chips and SKILL.md sync",
    promptPreview: "Implement interactive tier_notes chips and SKILL.md sync",
    used_route: "codex:gpt-6.2-sol:high",
    attempts: 1,
    duration: "11m 02s",
    created_at: iso(-200 * 60_000),
    started_at: iso(-200 * 60_000 + 400),
    ended_at: iso(-200 * 60_000 + 662_000),
    cwd: "/Users/shane/src/crew-axi",
  },
];

function step(
  id: string,
  title: string,
  status: string,
  offset: number,
  extra?: Partial<TraceToolStep>,
): TraceToolStep {
  return {
    id,
    title,
    status,
    ts: iso(offset),
    ...extra,
  };
}

const logs: Record<string, JobLogPayload> = {
  "c-23": {
    id: "c-23",
    status: "running",
    tier: "hard",
    mode: "session",
    used_route: "antigravity:gemini-4-neon",
    duration: dur(7 * 60_000),
    prompt: jobs[1].prompt,
    attempts: [],
    output: "",
    trace: {
      currentRoute: "antigravity:gemini-4-neon",
      thought:
        "Codex 429'd on the first hop. Holding the live route label on the fallback so the operator can see the chain, not a blank pill. Next I'll dump the last 40 acpx events and mark the cancel path.",
      message: STREAM_CORPUS.slice(0, 280),
      plan: [
        { content: "Reproduce the rate-limit hop", status: "completed" },
        { content: "Trace currentRoute across fallback", status: "in_progress" },
        { content: "Lock cancel as killed, not failed", status: "pending" },
      ],
      steps: [
        step("s1", "Read src/runner.ts", "completed", 8 * 60_000 + 2_000, {
          toolKind: "read",
          detail: "fallback loop",
        }),
        step("s2", "grep rate_limit", "completed", 8 * 60_000 + 18_000, {
          toolKind: "search",
          detail: "src/",
        }),
        step("s3", "acpx session dump", "in_progress", 8 * 60_000 + 90_000, {
          toolKind: "exec",
          detail: "codex 429 → antigravity",
        }),
        step("s4", "Write failing test", "pending", 8 * 60_000 + 400_000, {
          toolKind: "edit",
        }),
      ],
      errors: ["codex:gpt-6.2-sol:high → rate_limit (429) after 38s"],
      eventCount: 11,
    },
  },
  "c-22": {
    id: "c-22",
    status: "running",
    tier: "med",
    mode: "exec",
    used_route: "antigravity:gemini-4-neon",
    duration: dur(3 * 60_000),
    prompt: jobs[2].prompt,
    attempts: [],
    output: STREAM_CORPUS.slice(0, 420),
    trace: {
      currentRoute: "antigravity:gemini-4-neon",
      thought: "Mapping session verbs. Steer stays off this surface.",
      message: STREAM_CORPUS.slice(0, 520),
      plan: [
        { content: "Inventory session verbs", status: "completed" },
        { content: "Draw the race map", status: "in_progress" },
        { content: "Propose observe-only UI seams", status: "pending" },
      ],
      steps: [
        step("m1", "Read src/commands/steer.ts", "completed", 12 * 60_000 + 1_000, {
          toolKind: "read",
        }),
        step("m2", "Read src/commands/send.ts", "completed", 12 * 60_000 + 12_000, {
          toolKind: "read",
        }),
        step("m3", "Draft mermaid race map", "in_progress", 12 * 60_000 + 80_000, {
          toolKind: "edit",
        }),
      ],
      errors: [],
      eventCount: 8,
    },
  },
  "c-21": {
    id: "c-21",
    status: "running",
    tier: "low",
    mode: "exec",
    used_route: "grok-build:grok-4.6?fast=true",
    duration: dur(48_000),
    prompt: jobs[3].prompt,
    attempts: [],
    output: "Found 3 deprecated helpers in `src/format.ts`. No call sites remain in `src/ui`.",
    trace: {
      currentRoute: "grok-build:grok-4.6?fast=true",
      thought: "Quick grep. Three helpers, zero live callers.",
      message: "Found 3 deprecated helpers in `src/format.ts`.",
      plan: [
        { content: "Grep helpers", status: "completed" },
        { content: "Confirm no callers", status: "in_progress" },
      ],
      steps: [
        step("l1", "grep token helpers", "completed", 16 * 60_000 + 400, { toolKind: "search" }),
        step("l2", "Read src/format.ts", "in_progress", 16 * 60_000 + 12_000, { toolKind: "read" }),
      ],
      errors: [],
      eventCount: 4,
    },
  },
  "c-20": {
    id: "c-20",
    status: "done",
    tier: "low",
    mode: "exec",
    used_route: "grok-build:grok-4.6?fast=true",
    duration: "41s",
    prompt: jobs[4].prompt,
    attempts: [],
    output:
      "## Last 20 `src/ui` commits\n\n- React migrate + Streamdown Mermaid\n- Stats dashboard + i18n\n- Jobs monitor API\n\nQuiet window. No chat surface leaked in.",
    trace: {
      currentRoute: "grok-build:grok-4.6?fast=true",
      message: "## Last 20 `src/ui` commits\n\nQuiet window.",
      plan: [{ content: "git log src/ui", status: "completed" }],
      steps: [step("d1", "git log", "completed", -22 * 60_000 + 2_000, { toolKind: "exec" })],
      errors: [],
      eventCount: 2,
    },
  },
  "c-18": {
    id: "c-18",
    status: "failed",
    tier: "hard",
    mode: "exec",
    used_route: "antigravity:gemini-4-neon",
    duration: "4m 11s",
    prompt: jobs[6].prompt,
    attempts: [],
    output: "",
    trace: {
      currentRoute: "antigravity:gemini-4-neon",
      thought: "Both hops died. This is a failed chain, not a cancel.",
      message: "",
      plan: [
        { content: "Locate GPU pause hooks", status: "completed" },
        { content: "Port to previous bundle", status: "failed" },
      ],
      steps: [
        step("f1", "Read WKWebView wrapper", "completed", -90 * 60_000 + 4_000, { toolKind: "read" }),
        step("f2", "Patch pause on blur", "failed", -90 * 60_000 + 90_000, { toolKind: "edit" }),
      ],
      errors: [
        "codex:gpt-6.2-sol:high → rate_limit",
        "antigravity:gemini-4-neon → tool_error: WebGL context lost during write",
      ],
      eventCount: 6,
    },
  },
  "c-17": {
    id: "c-17",
    status: "killed",
    tier: "low",
    mode: "exec",
    used_route: "gemini:flash",
    duration: "12s",
    prompt: jobs[7].prompt,
    attempts: [],
    output: "",
    trace: {
      currentRoute: "gemini:flash",
      message: "",
      plan: [{ content: "List lucide imports", status: "cancelled" }],
      steps: [step("k1", "grep lucide-react", "cancelled", -110 * 60_000 + 3_000, { toolKind: "search" })],
      errors: [],
      eventCount: 2,
    },
  },
  "c-15": {
    id: "c-15",
    status: "done",
    tier: "hard",
    mode: "session",
    used_route: "codex:gpt-6.2-sol:high",
    duration: "11m 02s",
    prompt: jobs[9].prompt,
    attempts: [],
    output:
      "Shipped interactive `tier_notes` chips. SKILL.md markers stay idempotent on the second save.\n\n```mermaid\nflowchart TD\n  chip[tier chip] --> yaml[config.yaml]\n  yaml --> skill[SKILL.md markers]\n```",
    trace: {
      currentRoute: "codex:gpt-6.2-sol:high",
      message: "Shipped interactive `tier_notes` chips.",
      plan: [
        { content: "Chip input", status: "completed" },
        { content: "SKILL.md sync", status: "completed" },
      ],
      steps: [
        step("h1", "Edit ConfigView.tsx", "completed", -200 * 60_000 + 20_000, { toolKind: "edit" }),
        step("h2", "Add ui.test.ts cases", "completed", -200 * 60_000 + 400_000, { toolKind: "edit" }),
      ],
      errors: [],
      eventCount: 9,
    },
  },
};

logs["c-19"] = {
  id: "c-19",
  status: "done",
  tier: "med",
  mode: "session",
  used_route: "grok-build:grok-4.6",
  duration: "2m 08s",
  prompt: jobs[5].prompt,
  attempts: [],
  output: "Chips and SKILL.md markers agree. Second save does not duplicate the fence.",
  trace: {
    currentRoute: "grok-build:grok-4.6",
    message: "Chips and SKILL.md markers agree.",
    plan: [{ content: "Read syncSkillTiersSection", status: "completed" }],
    steps: [step("n1", "Read server.ts", "completed", -48 * 60_000 + 4_000, { toolKind: "read" })],
    errors: [],
    eventCount: 3,
  },
};

logs["c-16"] = {
  id: "c-16",
  status: "done",
  tier: "med",
  mode: "exec",
  used_route: "grok-build:grok-4.6",
  duration: "1m 44s",
  prompt: jobs[8].prompt,
  attempts: [],
  output: "7d window is a slice of `all`. Fallback count is attempt-based, not job-based.",
  trace: {
    currentRoute: "grok-build:grok-4.6",
    message: "7d window is a slice of `all`.",
    plan: [{ content: "Compare aggregators", status: "completed" }],
    steps: [step("p1", "Read buildStatsPayload", "completed", -140 * 60_000 + 8_000, { toolKind: "read" })],
    errors: [],
    eventCount: 2,
  },
};

logs["c-24"] = {
  id: "c-24",
  status: "queued",
  tier: "hard",
  mode: "exec",
  used_route: undefined,
  duration: "queued",
  prompt: jobs[0].prompt,
  attempts: [],
  output: "",
  trace: { plan: [], steps: [], errors: [], eventCount: 0 },
};

function buildDaily(): StatsPayload["daily"] {
  const out: StatsPayload["daily"] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(T0 - i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    const total = 4 + ((i * 7) % 11);
    const failed = i % 7 === 0 ? 1 : 0;
    const killed = i % 11 === 0 ? 1 : 0;
    const done = total - failed - killed;
    out.push({ date, total, done, failed, killed });
  }
  return out;
}

const daily = buildDaily();
const totalJobs = daily.reduce((a, d) => a + d.total, 0);
const doneJobs = daily.reduce((a, d) => a + d.done, 0);

const stats: StatsPayload = {
  summary: {
    total: totalJobs,
    done: doneJobs,
    failed: daily.reduce((a, d) => a + d.failed, 0),
    killed: daily.reduce((a, d) => a + d.killed, 0),
    running: 3,
    queued: 1,
    readOnly: 38,
    write: totalJobs - 38,
    fallbackCount: 17,
    successRate: Math.round((doneJobs / totalJobs) * 100),
    totalDurationSec: 48_920,
    avgDurationSec: 214,
    medianDurationSec: 96,
    maxDurationSec: 1840,
  },
  daily,
  routes: [
    { route: "grok-build:grok-4.6?fast=true", total: 86, ok: 84, fail: 2, successRate: 98, avgDurationSec: 42 },
    { route: "grok-build:grok-4.6", total: 54, ok: 51, fail: 3, successRate: 94, avgDurationSec: 188 },
    { route: "antigravity:gemini-4-neon", total: 41, ok: 33, fail: 8, successRate: 80, avgDurationSec: 410 },
    { route: "codex:gpt-6.2-sol:high", total: 29, ok: 21, fail: 8, successRate: 72, avgDurationSec: 640 },
    { route: "gemini:flash", total: 18, ok: 16, fail: 2, successRate: 89, avgDurationSec: 28 },
  ],
  tiers: [
    { tier: "low", total: 88, share: 39, avgDurationSec: 44 },
    { tier: "med", total: 76, share: 33, avgDurationSec: 196 },
    { tier: "hard", total: 64, share: 28, avgDurationSec: 512 },
  ],
  projects: [
    { name: "crew-axi", total: 142, share: 62 },
    { name: "treehouse", total: 51, share: 22 },
    { name: "notes", total: 35, share: 16 },
  ],
};

const draft: DraftConfig = {
  group: "crew-axi",
  parallel: 4,
  default_timeout: 900,
  tiers: {
    low: [
      { agent: "grok-build", model: "grok-4.6", effort: "", options: "fast=true" },
      { agent: "gemini", model: "flash", effort: "", options: "" },
    ],
    med: [
      { agent: "antigravity", model: "gemini-4-neon", effort: "", options: "" },
      { agent: "grok-build", model: "grok-4.6", effort: "", options: "" },
    ],
    hard: [
      { agent: "codex", model: "gpt-6.2-sol", effort: "high", options: "" },
      { agent: "antigravity", model: "gemini-4-neon", effort: "", options: "" },
    ],
  },
  tier_notes: {
    low: "调研、查代码、总结",
    med: "审计、补测试、中等重构",
    hard: "复杂重构、排查、长会话",
  },
  agents: { antigravity: "agy acp" },
};

const agents: AgentInfo[] = [
  {
    name: "grok-build",
    kind: "builtin",
    installed: true,
    enabled: true,
    models: ["grok-4.6", "grok-4.7", "grok-4.5"],
    pickerModels: ["grok-4.6", "grok-4.7"],
    selectedModels: ["grok-4.6"],
  },
  {
    name: "antigravity",
    kind: "custom",
    command: "agy acp",
    installed: true,
    enabled: true,
    models: ["gemini-4-neon", "claude-sonnet-5-5", "claude-opus-5-5"],
    pickerModels: ["gemini-4-neon", "claude-sonnet-5-5"],
    selectedModels: ["gemini-4-neon"],
    effortsByModel: { "gemini-4-neon": ["low", "medium", "high", "xhigh"] },
  },
  {
    name: "codex",
    kind: "builtin",
    installed: true,
    enabled: true,
    models: ["gpt-6.2-sol", "gpt-5.4"],
    pickerModels: ["gpt-6.2-sol"],
    selectedModels: ["gpt-6.2-sol"],
    effortsByModel: { "gpt-6.2-sol": ["medium", "high"] },
  },
  {
    name: "gemini",
    kind: "builtin",
    installed: true,
    enabled: false,
    models: ["flash", "pro"],
    pickerModels: ["flash"],
  },
  {
    name: "claude",
    kind: "builtin",
    installed: false,
    enabled: false,
    models: ["sonnet", "opus"],
  },
];

export function cloneFixture(): PreviewFixture {
  const counts = { running: 0, queued: 0, done: 0, failed: 0, killed: 0 };
  for (const j of jobs) counts[j.status] += 1;
  return {
    daemonState: "running",
    counts,
    jobs: jobs.map((j) => ({ ...j })),
    logs: JSON.parse(JSON.stringify(logs)) as Record<string, JobLogPayload>,
    stats: JSON.parse(JSON.stringify(stats)) as StatsPayload,
    draft: JSON.parse(JSON.stringify(draft)) as DraftConfig,
    agents: JSON.parse(JSON.stringify(agents)) as AgentInfo[],
  };
}

