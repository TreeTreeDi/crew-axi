import { resolve } from "node:path";
import { AxiError } from "axi-sdk-js";
import type { StructuredOutput } from "../format.js";
import { resolveProjectEnv } from "../project-env.js";
import type { AppContext } from "./context.js";

export interface ParsedEnvShowArgs {
  cwd?: string;
}

export function parseEnvShowArgs(args: string[]): ParsedEnvShowArgs {
  const result: ParsedEnvShowArgs = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--json") continue;
    if (token === "--cwd" || token === "-C") {
      const val = args[++i];
      if (!val) {
        throw new AxiError("Missing value for --cwd", "VALIDATION_ERROR", [
          "crew-axi env show --cwd /path/to/project",
        ]);
      }
      result.cwd = val;
    } else if (token.startsWith("-")) {
      throw new AxiError(`Unknown flag "${token}" for env show`, "VALIDATION_ERROR", [
        "crew-axi env show --help",
      ]);
    } else {
      throw new AxiError(
        `Unexpected extra argument "${token}" for env show`,
        "VALIDATION_ERROR",
        ["crew-axi env show [--cwd <path>]"],
      );
    }
  }
  return result;
}

export async function envCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const sub = args[0] && !args[0].startsWith("-") ? args[0] : "show";
  const rest = args[0] && !args[0].startsWith("-") ? args.slice(1) : args;

  if (sub !== "show") {
    throw new AxiError(`Unknown env subcommand "${sub}"`, "VALIDATION_ERROR", [
      "crew-axi env show [--cwd <path>] [--json]",
    ]);
  }

  const parsed = parseEnvShowArgs(rest);
  const cwd = resolve(parsed.cwd ?? ctx.cwd);
  const env = resolveProjectEnv({ cwd, homeDir: ctx.homeDir });
  return {
    project_root: env.project_root,
    cwd: env.cwd,
    init_cmd: env.init_cmd ?? null,
    dev_cmd: env.dev_cmd ?? null,
    port_range: env.port_range ?? null,
    preview_url: env.preview_url,
    readiness_path: env.readiness_path,
    readiness_timeout_ms: env.readiness_timeout_ms,
    idle_ttl_minutes: env.idle_ttl_minutes,
    cleanup_policy: env.cleanup_policy,
    source: env.source,
  };
}
