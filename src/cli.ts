import { runAxiCli, type AxiCliCommand } from "axi-sdk-js";
import { acceptCommand } from "./commands/accept.js";
import { autoCommand, tickInternalCommand } from "./commands/auto.js";
import { cancelCommand } from "./commands/cancel.js";
import { configCommand } from "./commands/config.js";
import {
  createAppContext,
  type AppContext,
  type CreateContextOptions,
} from "./commands/context.js";
import { deliveryCommand } from "./commands/delivery.js";
import { doctorCommand } from "./commands/doctor.js";
import { collectCommand, fanoutCommand } from "./commands/fanout.js";
import { homeCommand } from "./commands/home.js";
import { readCommand } from "./commands/read.js";
import { reviseCommand } from "./commands/revise.js";
import { runInternalCommand } from "./commands/run-internal.js";
import { sendCommand } from "./commands/send.js";
import { spawnCommand } from "./commands/spawn.js";
import { statusCommand } from "./commands/status.js";
import { steerCommand } from "./commands/steer.js";
import { syncCommand } from "./commands/sync.js";
import { traceCommand } from "./commands/trace.js";
import { waitCommand } from "./commands/wait.js";
import { cleanupCommand, devStartCommand, devStopCommand } from "./commands/dev.js";
import { envCommand } from "./commands/env.js";
import { encodeCliOutput, extractJsonFlag } from "./format.js";

export const CLI_VERSION = "0.2.0";
export const CLI_DESCRIPTION =
  "AXI-native async subagent orchestrator powered by Pueue + acpx";

export const TOP_LEVEL_HELP = `crew-axi v${CLI_VERSION} — ${CLI_DESCRIPTION}

Usage:
  crew-axi                                          Show live queue dashboard
  crew-axi spawn --tier <t> "<prompt>" [flags]      Enqueue async subagent job (--sop, --session, --backend, …)
  crew-axi fanout --group <g> "<prompt>" [flags]    Dispatch same prompt to multiple models in parallel
  crew-axi collect <batch_id|id...> [--full]        Collect fanout submissions without scoring/merging
  crew-axi wait <id...> [--any] [--timeout <sec>]   Block until jobs finish (0-token)
  crew-axi status <id>                              Job + delivery status
  crew-axi sync <id>                                Refresh a Multica-backed job from its Issue
  crew-axi delivery <id> [--version <N>]            Read a versioned DeliveryRecord
  crew-axi revise <id> "<feedback>"                 Request a new delivery version
  crew-axi accept <id> [--note "<text>"]            Accept an SOP delivery
  crew-axi env show [--cwd <path>]                  Show resolved per-project Dev env config
  crew-axi dev-start <id> [--auto] [--url <url> -- <cmd>]
                                                    Start a detached SOP preview (auto: project env)
  crew-axi dev-stop <id>                            Stop a tracked SOP preview server
  crew-axi cleanup                                  Stop expired tracked preview servers
  crew-axi read <id> [--full]                       Read job output (truncated by default)
  crew-axi trace <id> [--limit <N>]                 Inspect live progress & direction
  crew-axi send <id> "<prompt>"                     Send follow-up to a --session job
  crew-axi steer <id> "<prompt>" [--interrupt]      Redirect a running --session job
  crew-axi cancel <id...>                           Cancel queued or running jobs
  crew-axi auto [list|create|run|fire|pause|resume|ack|runs|rm]
                                                    Manage scheduled & hook automations
  crew-axi config show                              Show merged global + project config
  crew-axi config set <key> <value> [--project]     Update tier routes or parallel limit
  crew-axi config ui [--port <N>] [--no-open]       Launch local web config editor
  crew-axi doctor                                   Check pueue, pueued, acpx & tiers

Pass --json after any Manager command to emit JSON instead of TOON.
Run "crew-axi <command> --help" for command-specific flags.
Exit codes: 0 success, 1 runtime error, 2 validation/usage error.`;

const COMMAND_HELP: Record<string, string> = {
  spawn: `Usage: crew-axi spawn --tier <tier> "<prompt>" [options]

Options:
  -t, --tier <tier>              Difficulty tier from config (e.g. low, med, hard) [required]
  -C, --cwd <dir>                Working directory for the subagent (default: current dir)
  -s, --session                  Start a persistent acpx session (enables send / steer)
      --no-session               Force a one-shot exec job (overrides --sop session default)
      --read-only                Restrict agent permissions to read-only (--approve-reads)
      --timeout <sec>            Per-attempt timeout in seconds (default: config default_timeout)
  -f, --file <path>              Read prompt text from file instead of positional args
      --exclude-vendor <v1,v2>   Skip routes from listed vendors (e.g. google,openai)
      --judge <batch|id>         Auto-exclude vendors used by the given batch or job(s)
      --sop <id>                 Apply SOP <id> (project .crew-axi/sops overrides global)
      --delivery-mode <mode>     Override SOP delivery_mode: direct | inbox | on_demand
                                 (requires --sop; does not persist without --sop)
      --backend <local|multica>  Execution backend (default: local). \`multica\` is used
                                 when passed explicitly, or when config.multica.enabled
                                 is true and --backend is not local.
      --json                     Emit JSON instead of TOON

--sop snapshots the resolved SOP onto the job, injects it into the prompt, and
defaults to --session so later revise rounds can reuse the session. config.yaml
default_sop is display-only and is NEVER applied unless --sop is passed.`,

  fanout: `Usage: crew-axi fanout (--group <name> | --routes "<r1, r2>") "<prompt>" [options]

Dispatch the same prompt concurrently to multiple models (no fallback across models).
Only handles dispatch & collection; scoring and merging stay in the caller.

Options:
  -g, --group <name>            Named multi-model group from config (groups.<name>)
  -r, --routes "<r1, r2>"       Inline comma-separated route list
  -C, --cwd <dir>               Working directory for all jobs
      --read-only               Restrict agent permissions to read-only
  -s, --session                 Start persistent acpx sessions
      --exclude-vendor <v1,v2>  Exclude specific vendors from the group
      --wait                    Wait for all jobs to finish and return collected outputs
      --timeout <sec>           Per-job timeout in seconds
  -f, --file <path>             Read prompt text from file`,

  collect: `Usage: crew-axi collect <batch_id | job_id...> [--full]

Collect outputs and vendor metadata for a fanout batch (or job list) without scoring or merging.`,

  wait: `Usage: crew-axi wait <id...> [options]

Options:
      --all                    Wait for all listed jobs to finish (default)
      --any                    Return as soon as any listed job finishes
      --timeout <sec>          Maximum seconds to wait before timing out
      --json                   Emit JSON instead of TOON
      --notify-cmd <cmd>       Run <cmd> when wait resolves (env: CREW_JOB_ID,
                               CREW_STATUS, CREW_DELIVERY_STATUS,
                               CREW_DELIVERY_VERSION, CREW_INBOX_REQUIRED)`,

  status: `Usage: crew-axi status <id> [options]

Show execution status plus SOP delivery fields (delivery_status, inbox_required, …).
For Multica-backed jobs, polls the mapped Issue/run first.

Options:
      --json            Emit JSON instead of TOON`,

  sync: `Usage: crew-axi sync <id> [options]

Poll a Multica-backed job's mapped Issue, collect delivery artifacts, and
validate through the SOP delivery protocol (Crew Inbox when inbox_required).

Options:
      --json            Emit JSON instead of TOON`,

  delivery: `Usage: crew-axi delivery <id> [options]

Read the latest (or specified) DeliveryRecord for an SOP job.

Options:
      --version <N>     Delivery version to read (default: latest pointer)
      --json            Emit JSON instead of TOON`,

  revise: `Usage: crew-axi revise <id> "<feedback>" [options]

Request a new delivery version (vN+1) and dispatch a follow-up turn.
Session SOP jobs reuse the persistent acpx session; exec jobs are re-enqueued.

Options:
      --json            Emit JSON instead of TOON`,

  accept: `Usage: crew-axi accept <id> [options]

Mark an SOP job's delivery as accepted and clear inbox_required.
Stops a tracked detached preview (SIGTERM, then SIGKILL) when crew-axi
recorded it in jobs/<id>/dev-server.json.

Options:
      --note <text>     Optional acceptance note
      --json            Emit JSON instead of TOON`,

  env: `Usage: crew-axi env show [--cwd <path>] [--json]

Inspect the resolved per-project Dev environment: \`.crew-axi/env.yaml\`,
optional global \`~/.config/crew-axi/projects.yaml\`, then package.json
scripts.dev / scripts.start. Never invents a start command.

Options:
  -C, --cwd <path>      Project directory (default: current dir)
      --json            Emit JSON instead of TOON`,

  "dev-start": `Usage: crew-axi dev-start <id> --auto [--cwd <dir>] [--ttl <min>]
       crew-axi dev-start <id> --url <url> [--cwd <dir>] [--ttl <min>] -- <command> [args...]

Start a detached local preview for an SOP job. The process gets its own
process group, stdio is appended to jobs/<id>/dev.log, and { pid, pgid, url,
cwd, started_at, ttl_minutes, status } is written to jobs/<id>/dev-server.json
so the server survives after the acpx / pueue worker exits.

--auto resolves the project env, allocates a free port (skipping both bound
TCP ports and tracked jobs/*/dev-server.json ports), substitutes \${PORT},
sets PORT / CREW_DEV_PORT / CREW_JOB_ID, runs optional init_cmd, then waits
for a real HTTP readiness probe (status < 500). Failure stops the process
group and returns the log tail — never a fake URL.

Options:
      --auto            Use resolved project env + port allocation + probe
      --url <url>       http(s) localhost/dev URL (required unless --auto)
      --cwd <dir>       Working directory (default: job cwd / env cwd)
      --ttl <min>       Idle TTL in minutes (default: env idle_ttl_minutes, 60)
      --json            Emit JSON instead of TOON`,

  "dev-stop": `Usage: crew-axi dev-stop <id>
       crew-axi dev-stop --expired

Stop a tracked SOP preview process group (SIGTERM, then SIGKILL).
Only signals PIDs recorded in jobs/<id>/dev-server.json. Never runs git.

Options:
      --expired         Stop every tracked preview past its ttl_minutes
      --json            Emit JSON instead of TOON`,

  cleanup: `Usage: crew-axi cleanup [options]

Stop expired tracked SOP preview servers (idle TTL, default 60 minutes).
Only signals processes recorded in jobs/<id>/dev-server.json. Never runs git,
never discards uncommitted changes, never kills unrelated PIDs.

Options:
      --json            Emit JSON instead of TOON`,

  read: `Usage: crew-axi read <id> [options]

Options:
      --full            Return full output without truncation
      --json            Emit JSON instead of TOON`,

  trace: `Usage: crew-axi trace <id> [options]

Show a compact live progress snapshot (recent tool calls, plan, latest reasoning,
and errors) so a parent agent can decide whether to keep waiting, steer, or cancel.

Options:
  -n, --limit <N>       Number of recent tool steps to show (default: 8, max: 50)`,

  send: `Usage: crew-axi send <id> "<prompt>" [options]

Send a follow-up prompt to a job originally spawned with --session.

Options:
  -f, --file <path>     Read follow-up prompt text from file`,

  steer: `Usage: crew-axi steer <id> "<prompt>" [options]

Redirect a running --session job mid-flight (acpx native queue / cancel).
Default queues the new prompt with acpx --no-wait. Pass --interrupt to
cancel the current turn, then immediately continue on the same session.

Only jobs spawned with --session can be steered. One-shot exec jobs fail
with exit code 2.

Options:
      --interrupt       Cancel the current turn, then continue on the same session
  -f, --file <path>     Read steer prompt text from file`,

  cancel: `Usage: crew-axi cancel <id...>

Cancel queued or running jobs (idempotent: already-finished jobs exit 0).`,

  config: `Usage:
  crew-axi config show
  crew-axi config set tier.<name> "<route1>, <route2>" [--project]
  crew-axi config set parallel <N> [--project]
  crew-axi config set default_timeout <sec> [--project]
  crew-axi config set dev_ttl_minutes <min> [--project]
  crew-axi config ui [--port <N>] [--no-open]

Route syntax: <agent>[:<model>[:<effort>]][?k=v&k2=v2]
Examples:
  crew-axi config set tier.low "grok-build:grok-4.6?fast=true, grok-build:grok-4.5?fast=true"
  crew-axi config set tier.hard "codex:gpt-6.2-sol:high, antigravity:gemini-4-neon"`,

  doctor: `Usage: crew-axi doctor

Check pueue CLI, pueued daemon, acpx CLI, and configured tier fallback chains.`,

  auto: `Usage:
  crew-axi auto                                     List automations & 0-token savings
  crew-axi auto create <name> (--every 10m | --cron "<expr>" | --hook | --once --by +20m) --tier <t> "<prompt>"
      [--precheck "<cmd>"] [--cwd <dir>] [--allow-write] [--reuse-session] [--missed-grace 15m] [--notify on-attention|on-error|always|never]
  crew-axi auto run <name>                          Trigger a manual run now (skips precheck)
  crew-axi auto fire <name> [--payload <json>]      Trigger a hook automation
  crew-axi auto pause|resume|ack|rm <name>          Pause, resume (resets breaker), ack alerts, or remove
  crew-axi auto runs <name> [--limit 16]            Show recent run history`,
};

function wrap(
  fn: (args: string[], ctx: AppContext) => ReturnType<AxiCliCommand<AppContext>>,
): AxiCliCommand<AppContext> {
  return async (args, ctx) => {
    if (!ctx) {
      throw new Error("Internal error: missing AppContext");
    }
    const { json, rest } = extractJsonFlag(args);
    const result = await fn(rest, ctx);
    return encodeCliOutput(result as Record<string, unknown> | string, json);
  };
}

export interface RunCrewCliOptions {
  argv?: string[];
  stdout?: { write: (chunk: string) => unknown };
  contextOptions?: CreateContextOptions;
}

export async function runCrewCli(options?: RunCrewCliOptions): Promise<void> {
  await runAxiCli<AppContext>({
    description: CLI_DESCRIPTION,
    version: CLI_VERSION,
    packageName: "crew-axi",
    argv: options?.argv,
    stdout: options?.stdout,
    topLevelHelp: TOP_LEVEL_HELP,
    getCommandHelp: (cmd) => COMMAND_HELP[cmd] ?? null,
    resolveContext: () => createAppContext(options?.contextOptions),
    home: wrap(homeCommand),
    commands: {
      spawn: wrap(spawnCommand),
      fanout: wrap(fanoutCommand),
      collect: wrap(collectCommand),
      wait: wrap(waitCommand),
      status: wrap(statusCommand),
      sync: wrap(syncCommand),
      delivery: wrap(deliveryCommand),
      revise: wrap(reviseCommand),
      accept: wrap(acceptCommand),
      env: wrap(envCommand),
      "dev-start": wrap(devStartCommand),
      "dev-stop": wrap(devStopCommand),
      cleanup: wrap(cleanupCommand),
      read: wrap(readCommand),
      trace: wrap(traceCommand),
      send: wrap(sendCommand),
      steer: wrap(steerCommand),
      cancel: wrap(cancelCommand),
      auto: wrap(autoCommand),
      config: wrap(configCommand),
      doctor: wrap(doctorCommand),
      _run: wrap(runInternalCommand),
      _tick: wrap(tickInternalCommand),
    },
  });
}
