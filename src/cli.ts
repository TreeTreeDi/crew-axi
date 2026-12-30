import { runAxiCli, type AxiCliCommand } from "axi-sdk-js";
import { autoCommand, tickInternalCommand } from "./commands/auto.js";
import { cancelCommand } from "./commands/cancel.js";
import { configCommand } from "./commands/config.js";
import {
  createAppContext,
  type AppContext,
  type CreateContextOptions,
} from "./commands/context.js";
import { doctorCommand } from "./commands/doctor.js";
import { collectCommand, fanoutCommand } from "./commands/fanout.js";
import { homeCommand } from "./commands/home.js";
import { readCommand } from "./commands/read.js";
import { runInternalCommand } from "./commands/run-internal.js";
import { sendCommand } from "./commands/send.js";
import { spawnCommand } from "./commands/spawn.js";
import { steerCommand } from "./commands/steer.js";
import { traceCommand } from "./commands/trace.js";
import { waitCommand } from "./commands/wait.js";

export const CLI_VERSION = "0.2.0";
export const CLI_DESCRIPTION =
  "AXI-native async subagent orchestrator powered by Pueue + acpx";

export const TOP_LEVEL_HELP = `crew-axi v${CLI_VERSION} — ${CLI_DESCRIPTION}

Usage:
  crew-axi                                          Show live queue dashboard
  crew-axi spawn --tier <t> "<prompt>" [flags]      Enqueue async subagent job (with fallback)
  crew-axi fanout --group <g> "<prompt>" [flags]    Dispatch same prompt to multiple models in parallel
  crew-axi collect <batch_id|id...> [--full]        Collect fanout submissions without scoring/merging
  crew-axi wait <id...> [--any] [--timeout <sec>]   Block until jobs finish (0-token)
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

Run "crew-axi <command> --help" for command-specific flags.
Exit codes: 0 success, 1 runtime error, 2 validation/usage error.`;

const COMMAND_HELP: Record<string, string> = {
  spawn: `Usage: crew-axi spawn --tier <tier> "<prompt>" [options]

Options:
  -t, --tier <tier>     Difficulty tier from config (e.g. low, med, hard) [required]
  -C, --cwd <dir>       Working directory for the subagent (default: current dir)
  -s, --session         Start a persistent acpx session (enables send / steer)
      --read-only       Restrict agent permissions to read-only (--approve-reads)
      --timeout <sec>   Per-attempt timeout in seconds (default: config default_timeout)
  -f, --file <path>     Read prompt text from file instead of positional args
      --exclude-vendor <v1,v2>  Skip routes from listed vendors (e.g. google,openai)
      --judge <batch|id>        Auto-exclude vendors used by the given batch or job(s)`,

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
      --all             Wait for all listed jobs to finish (default)
      --any             Return as soon as any listed job finishes
      --timeout <sec>   Maximum seconds to wait before timing out`,

  read: `Usage: crew-axi read <id> [options]

Options:
      --full            Return full output without truncation`,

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
  return (args, ctx) => {
    if (!ctx) {
      throw new Error("Internal error: missing AppContext");
    }
    return fn(args, ctx);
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
