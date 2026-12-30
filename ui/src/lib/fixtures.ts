import type {
  AgentInfo,
  DraftConfig,
  InboxPayload,
  JobDeliveriesPayload,
  JobLogPayload,
  JobsPayload,
  ServerState,
  StatsPayload,
} from "./api";

const NOW = Date.parse("2026-12-23T09:18:00.000Z");

function iso(offsetMs: number): string {
  return new Date(NOW + offsetMs).toISOString();
}

const MERMAID = `\`\`\`mermaid
flowchart LR
  spawn[spawn --tier hard] --> route[codex:gpt-6.2-sol]
  route --> tools[Read + Grep]
  tools --> patch[Apply patch]
  patch --> test[npm test]
\`\`\``;

const STREAMING_MD = `## Audit snapshot

The retry path still races the cancel token.

${MERMAID}

| Check | Result |
| --- | --- |
| typecheck | pass |
| build:ui | pass |
| tests | 1 flake |

Continuing with the timeout branch…`;

export const FIXTURE_JOBS: JobsPayload = {
  daemonState: "running",
  counts: { running: 3, queued: 1, done: 5, failed: 1, killed: 1 },
  jobs: [
    {
      id: "c-41",
      tier: "hard",
      status: "running",
      mode: "session",
      prompt: "Implement retry state machine and cover the timeout path with tests.",
      promptPreview: "Implement retry state machine and cover the timeout path…",
      used_route: "codex:gpt-6.2-sol:high",
      attempts: 1,
      duration: "4m 12s",
      created_at: iso(-252000),
      started_at: iso(-250000),
      cwd: "/Users/shane/work/crew-axi",
    },
    {
      id: "c-40",
      tier: "med",
      status: "running",
      mode: "exec",
      prompt: "Refactor config hydration so draft tiers stay in lockstep with YAML.",
      promptPreview: "Refactor config hydration so draft tiers stay in lockstep…",
      used_route: "antigravity:gemini-4-neon",
      attempts: 1,
      duration: "2m 08s",
      created_at: iso(-140000),
      started_at: iso(-138000),
      cwd: "/Users/shane/work/crew-axi",
    },
    {
      id: "c-39",
      tier: "low",
      status: "running",
      mode: "exec",
      prompt: "Find all callers of hydrateDraft() and summarize the contract.",
      promptPreview: "Find all callers of hydrateDraft() and summarize the contract.",
      used_route: "grok-build:grok-4.6?fast=true",
      attempts: 1,
      duration: "48s",
      created_at: iso(-52000),
      started_at: iso(-50000),
      cwd: "/Users/shane/work/crew-axi",
    },
    {
      id: "c-38",
      tier: "low",
      status: "queued",
      mode: "exec",
      prompt: "List remaining inline style overrides in ui/src.",
      promptPreview: "List remaining inline style overrides in ui/src.",
      attempts: 0,
      duration: "—",
      created_at: iso(-12000),
      cwd: "/Users/shane/work/crew-axi",
    },
    {
      id: "c-42",
      tier: "med",
      status: "done",
      mode: "session",
      prompt: "Add a settings toggle and ship screenshots with a live preview URL.",
      promptPreview: "Add a settings toggle and ship screenshots with a live preview URL.",
      used_route: "grok-build:grok-4.6",
      attempts: 1,
      duration: "3m 40s",
      created_at: iso(-700000),
      started_at: iso(-690000),
      ended_at: iso(-470000),
      cwd: "/Users/shane/work/crew-axi",
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "delivered",
      delivery_version: 2,
      inbox_required: true,
    },
    {
      id: "c-37",
      tier: "med",
      status: "done",
      mode: "exec",
      prompt: "Write i18n keys for empty states and tooltips.",
      promptPreview: "Write i18n keys for empty states and tooltips.",
      used_route: "grok-build:grok-4.6",
      attempts: 1,
      duration: "1m 22s",
      created_at: iso(-920000),
      started_at: iso(-910000),
      ended_at: iso(-828000),
      cwd: "/Users/shane/work/notes",
    },
    {
      id: "c-36",
      tier: "hard",
      status: "failed",
      mode: "session",
      prompt: "Reproduce the 720×480 clipping on Config routing rows.",
      promptPreview: "Reproduce the 720×480 clipping on Config routing rows.",
      used_route: "codex:gpt-6.2-sol:high",
      attempts: 2,
      duration: "6m 04s",
      created_at: iso(-1_800_000),
      started_at: iso(-1_790_000),
      ended_at: iso(-1_426_000),
      cwd: "/Users/shane/work/crew-axi",
      error: "route timeout after 900s",
    },
    {
      id: "c-35",
      tier: "low",
      status: "killed",
      mode: "exec",
      prompt: "Draft a changelog blurb for the UI refresh.",
      promptPreview: "Draft a changelog blurb for the UI refresh.",
      used_route: "grok-build:grok-4.5?fast=true",
      attempts: 1,
      duration: "12s",
      created_at: iso(-2_400_000),
      started_at: iso(-2_395_000),
      ended_at: iso(-2_383_000),
      cwd: "/Users/shane/work/crew-axi",
    },
    {
      id: "c-34",
      tier: "med",
      status: "done",
      mode: "exec",
      prompt: "Summarize yesterday's spawn failures by route.",
      promptPreview: "Summarize yesterday's spawn failures by route.",
      used_route: "antigravity:gemini-4-neon",
      attempts: 1,
      duration: "54s",
      created_at: iso(-3_200_000),
      started_at: iso(-3_190_000),
      ended_at: iso(-3_136_000),
      cwd: "/Users/shane/work/notes",
    },
  ],
};

export const FIXTURE_INBOX: InboxPayload = {
  count: 2,
  items: [
    {
      job_id: "c-42",
      title: "Add a settings toggle and ship screenshots with a live preview URL.",
      prompt: "Add a settings toggle and ship screenshots with a live preview URL.",
      sop_id: "development",
      sop_name: "Development",
      sop_delivery_mode: "inbox",
      delivery_status: "delivered",
      delivery_version: 2,
      source: "local",
      deep_link: "#inbox/c-42",
      dev_alive: true,
      dev_status: "ready",
      dev_url: "http://localhost:5173",
      dev_restartable: true,
      delivery: {
        version: 2,
        summary: "Settings toggle ships with light and dark screenshots.",
        status: "ready",
        created_at: iso(-470000),
        dev_url: "http://localhost:5173",
        screenshots: [
          { path: "screenshots/light.png", label: "Light" },
          { path: "screenshots/dark.png", label: "Dark" },
        ],
        checks: [
          { name: "typecheck", status: "pass" },
          { name: "tests", status: "pass" },
          { name: "e2e", status: "skip", detail: "no browser" },
        ],
        diff_stat: "8 files changed, 214 insertions(+), 11 deletions(-)",
        notes: "Default off. Keyboard accessible.",
      },
    },
    {
      job_id: "c-43",
      title: "Fix the empty-state copy on the settings page.",
      prompt: "Fix the empty-state copy on the settings page.",
      sop_id: "bugfix",
      sop_name: "Bugfix",
      sop_delivery_mode: "inbox",
      delivery_status: "validation_failed",
      delivery_version: 1,
      source: "local",
      deep_link: "#inbox/c-43",
      dev_alive: false,
      dev_status: "idle_stopped",
      dev_url: "http://localhost:5174",
      dev_restartable: true,
      delivery: {
        version: 1,
        summary: "Copy updated; screenshot path was wrong.",
        status: "ready",
        created_at: iso(-200000),
        dev_url: "http://localhost:5174",
      },
      delivery_errors: ["SOP requires screenshots: at least one existing screenshot file"],
    },
  ],
};

export const FIXTURE_DELIVERIES: Record<string, JobDeliveriesPayload> = {
  "c-42": {
    job_id: "c-42",
    latest_version: 2,
    versions: [
      {
        version: 1,
        delivery: {
          version: 1,
          summary: "First pass: toggle renders, missing dark-theme shot.",
          status: "blocked",
          created_at: iso(-520000),
          checks: [
            { name: "typecheck", status: "pass" },
            { name: "visual", status: "fail", detail: "dark theme" },
          ],
        },
      },
      {
        version: 2,
        delivery: {
          version: 2,
          summary: "Settings toggle ships with light and dark screenshots.",
          status: "ready",
          created_at: iso(-470000),
          dev_url: "http://localhost:5173",
          screenshots: [
            { path: "screenshots/light.png", label: "Light" },
            { path: "screenshots/dark.png", label: "Dark" },
          ],
          checks: [
            { name: "typecheck", status: "pass" },
            { name: "tests", status: "pass" },
            { name: "e2e", status: "skip", detail: "no browser" },
          ],
          diff_stat: "8 files changed, 214 insertions(+), 11 deletions(-)",
          notes: "Default off. Keyboard accessible.",
        },
      },
    ],
  },
};

export const FIXTURE_LOGS: Record<string, JobLogPayload> = {
  "c-42": {
    id: "c-42",
    status: "done",
    tier: "med",
    mode: "session",
    used_route: "grok-build:grok-4.6",
    duration: "3m 40s",
    prompt: "Add a settings toggle and ship screenshots with a live preview URL.",
    attempts: [],
    output: "Shipped the settings toggle. Preview at http://localhost:5173.",
    sop_id: "development",
    sop_name: "Development",
    sop_delivery_mode: "inbox",
    delivery_status: "delivered",
    delivery_version: 2,
    inbox_required: true,
  },
  "c-41": {
    id: "c-41",
    status: "running",
    tier: "hard",
    mode: "session",
    used_route: "codex:gpt-6.2-sol:high",
    duration: "4m 12s",
    prompt: "Implement retry state machine and cover the timeout path with tests.",
    attempts: [],
    output: STREAMING_MD,
    trace: {
      currentRoute: "codex:gpt-6.2-sol:high",
      thought:
        "The cancel token is captured too early. I'll thread AbortSignal through wait() and add a test that fires cancel mid-retry.",
      message: STREAMING_MD,
      plan: [
        { content: "Read retry + cancel modules", status: "completed" },
        { content: "Thread AbortSignal through wait()", status: "in_progress" },
        { content: "Add timeout-path tests", status: "pending" },
      ],
      steps: [
        {
          id: "s1",
          title: "Read `src/runner.ts`",
          toolKind: "read",
          status: "completed",
          detail: "src/runner.ts",
          ts: iso(-240000),
        },
        {
          id: "s2",
          title: "Grep `cancelCommand`",
          toolKind: "search",
          status: "completed",
          detail: "src/commands/cancel.ts",
          ts: iso(-180000),
        },
        {
          id: "s3",
          title: "Edit `src/runner.ts`",
          toolKind: "write",
          status: "in_progress",
          detail: "apply_patch",
          ts: iso(-40000),
        },
      ],
      errors: [],
      eventCount: 12,
    },
  },
  "c-36": {
    id: "c-36",
    status: "failed",
    tier: "hard",
    mode: "session",
    used_route: "codex:gpt-6.2-sol:high",
    duration: "6m 04s",
    prompt: "Reproduce the 720×480 clipping on Config routing rows.",
    attempts: [],
    output: "Route timed out after 900s.\n\n```\nError: keep-alive stalled\n```",
    trace: {
      currentRoute: "codex:gpt-6.2-sol:high",
      plan: [{ content: "Open Config at 720×480", status: "completed" }],
      steps: [
        {
          id: "e1",
          title: "Resize window",
          toolKind: "tool",
          status: "failed",
          detail: "viewport 720×480",
          ts: iso(-1_500_000),
        },
      ],
      errors: ["route timeout after 900s", "keep-alive stalled"],
      eventCount: 4,
    },
  },
};

export const FIXTURE_STATS: StatsPayload = {
  summary: {
    total: 128,
    done: 109,
    failed: 11,
    killed: 5,
    running: 3,
    queued: 1,
    readOnly: 41,
    write: 87,
    fallbackCount: 9,
    successRate: 85,
    totalDurationSec: 18_420,
    avgDurationSec: 144,
    medianDurationSec: 96,
    maxDurationSec: 1840,
  },
  daily: Array.from({ length: 14 }, (_, i) => {
    const d = new Date(NOW - (13 - i) * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    const total = [4, 7, 5, 9, 11, 6, 8, 12, 10, 7, 9, 14, 8, 11][i];
    const failed = [0, 1, 0, 1, 2, 0, 1, 1, 0, 0, 1, 2, 0, 1][i];
    const killed = i === 3 || i === 11 ? 1 : 0;
    return { date, total, done: total - failed - killed, failed, killed };
  }),
  routes: [
    { route: "grok-build:grok-4.6?fast=true", total: 48, ok: 46, fail: 2, successRate: 96, avgDurationSec: 52 },
    { route: "antigravity:gemini-4-neon", total: 31, ok: 27, fail: 4, successRate: 87, avgDurationSec: 188 },
    { route: "codex:gpt-6.2-sol:high", total: 22, ok: 16, fail: 6, successRate: 73, avgDurationSec: 410 },
    { route: "grok-build:grok-4.5", total: 18, ok: 17, fail: 1, successRate: 94, avgDurationSec: 71 },
  ],
  tiers: [
    { tier: "low", total: 61, share: 48, avgDurationSec: 58 },
    { tier: "med", total: 39, share: 30, avgDurationSec: 142 },
    { tier: "hard", total: 28, share: 22, avgDurationSec: 388 },
  ],
  projects: [
    { name: "crew-axi", total: 86, share: 67 },
    { name: "notes", total: 24, share: 19 },
    { name: "macos", total: 18, share: 14 },
  ],
};

const AGENTS: AgentInfo[] = [
  {
    name: "grok-build",
    kind: "builtin",
    installed: true,
    enabled: true,
    models: ["grok-4.6", "grok-4.5", "grok-4.7"],
    pickerModels: ["grok-4.6", "grok-4.5"],
    selectedModels: ["grok-4.6", "grok-4.5"],
  },
  {
    name: "antigravity",
    kind: "custom",
    command: "agy acp",
    installed: true,
    enabled: true,
    models: ["gemini-4-neon", "claude-sonnet-5-5"],
    pickerModels: ["gemini-4-neon"],
    selectedModels: ["gemini-4-neon"],
    effortsByModel: { "gemini-4-neon": ["low", "medium", "high", "xhigh"] },
  },
  {
    name: "codex",
    kind: "builtin",
    installed: true,
    enabled: true,
    models: ["gpt-6.2-sol", "gpt-5.2"],
    pickerModels: ["gpt-6.2-sol"],
    selectedModels: ["gpt-6.2-sol"],
  },
  {
    name: "gemini",
    kind: "builtin",
    installed: false,
    enabled: false,
    models: ["flash"],
  },
];

export const FIXTURE_STATE: ServerState = {
  config: {
    group: "crew-axi",
    parallel: 4,
    default_timeout: 900,
    tiers: {
      low: ["grok-build:grok-4.6?fast=true", "grok-build:grok-4.5"],
      med: ["antigravity:gemini-4-neon", "grok-build:grok-4.6"],
      hard: ["codex:gpt-6.2-sol:high", "antigravity:gemini-4-neon"],
    },
    groups: {
      council: [
        "codex:gpt-6.2-sol",
        "antigravity:gemini-4-neon",
        "grok-build:grok-4.6",
      ],
    },
    tier_notes: {
      low: "调研、查代码、总结",
      med: "中等重构",
      hard: "复杂排查",
    },
    agents: { antigravity: "agy acp" },
  },
  catalog: {
    enabledAgents: ["grok-build", "antigravity", "codex"],
    selectedModels: {
      "grok-build": ["grok-4.6", "grok-4.5"],
      antigravity: ["gemini-4-neon"],
      codex: ["gpt-6.2-sol"],
    },
    customModels: {},
  },
  agents: AGENTS,
};

export const FIXTURE_DRAFT: DraftConfig = {
  group: "crew-axi",
  parallel: 4,
  default_timeout: 900,
  tiers: {
    low: [
      { agent: "grok-build", model: "grok-4.6", effort: "", options: "fast=true" },
      { agent: "grok-build", model: "grok-4.5", effort: "", options: "" },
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
  groups: {
    council: [
      { agent: "codex", model: "gpt-6.2-sol", effort: "", options: "" },
      { agent: "antigravity", model: "gemini-4-neon", effort: "", options: "" },
      { agent: "grok-build", model: "grok-4.6", effort: "", options: "" },
    ],
  },
  tier_notes: {
    low: "调研、查代码、总结",
    med: "中等重构",
    hard: "复杂排查",
  },
  agents: { antigravity: "agy acp" },
};
