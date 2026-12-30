import { spawn } from "node:child_process";
import { join } from "node:path";
import { AxiError } from "axi-sdk-js";
import { collapseHome, type StructuredOutput } from "../format.js";
import {
  parseRoute,
  parseRouteListString,
  writeConfigPatch,
} from "../config.js";
import { startConfigUiServer } from "../ui/server.js";
import type { AppContext } from "./context.js";

function openInBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const cmdArgs =
    process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    // non-fatal if browser launcher unavailable
  }
}

export async function configCommand(
  args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const sub = args[0] ?? "show";

  if (sub === "ui") {
    let port = 0;
    let noOpen = false;
    for (let i = 1; i < args.length; i++) {
      const token = args[i];
      if (token === "--no-open") {
        noOpen = true;
      } else if (token === "--port" || token === "-p") {
        const next = args[++i];
        const parsed = Number(next);
        if (!next || !Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
          throw new AxiError(
            `Invalid --port value "${next ?? ""}": expected integer 0..65535`,
            "VALIDATION_ERROR",
          );
        }
        port = parsed;
      } else {
        throw new AxiError(`Unknown flag "${token}" for config ui`, "VALIDATION_ERROR", [
          "crew-axi config ui --port 4318 --no-open",
        ]);
      }
    }

    const started = await startConfigUiServer(ctx, { port });
    process.stderr.write(
      `crew-axi config ui running at ${started.url} (Ctrl+C to stop)\n`,
    );
    if (!noOpen) {
      openInBrowser(started.url);
    }

    await new Promise<void>((resolve) => {
      const shutdown = () => {
        process.off("SIGINT", shutdown);
        process.off("SIGTERM", shutdown);
        void started.close().finally(resolve);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    });

    return {
      stopped: true,
      url: started.url,
    };
  }

  if (sub === "show") {
    const { config, globalPath, globalExists, projectPath, projectExists, sources } =
      ctx.loadedConfig;

    const tiers = Object.entries(config.tiers).map(([name, routes]) => ({
      tier: name,
      routes: routes.join(" -> "),
      source: sources.tiers[name] ?? "default",
    }));

    return {
      global_config: `${collapseHome(globalPath, ctx.homeDir)} (${globalExists ? "loaded" : "not found"})`,
      project_config: projectPath
        ? `${collapseHome(projectPath, ctx.homeDir)} (${projectExists ? "loaded" : "not found"})`
        : "(none)",
      group: `${config.group} (${sources.group})`,
      parallel: `${config.parallel} (${sources.parallel})`,
      default_timeout: `${config.default_timeout}s (${sources.default_timeout})`,
      dev_ttl_minutes: `${config.dev_ttl_minutes} (${sources.dev_ttl_minutes})`,
      default_sop: config.default_sop
        ? `${config.default_sop} (${sources.default_sop})`
        : `(none) (${sources.default_sop})`,
      multica: config.multica?.enabled
        ? [
            "enabled",
            config.multica.workspace ? `workspace=${config.multica.workspace}` : undefined,
            config.multica.server_url ? `server=${config.multica.server_url}` : undefined,
            `(${sources.multica})`,
          ]
            .filter(Boolean)
            .join(" ")
        : `disabled (${sources.multica})`,
      tiers,
      next: [
        "crew-axi config ui",
        'crew-axi config set tier.med "antigravity:gemini-4-neon, grok-build:grok-4.6"',
        "crew-axi config set parallel 4",
      ],
    };
  }

  if (sub === "set") {
    let isProject = false;
    const rest: string[] = [];
    for (const token of args.slice(1)) {
      if (token === "--project" || token === "-p") {
        isProject = true;
      } else if (token.startsWith("-")) {
        throw new AxiError(`Unknown flag "${token}" for config set`, "VALIDATION_ERROR", [
          "crew-axi config --help",
        ]);
      } else {
        rest.push(token);
      }
    }

    const [key, ...valParts] = rest;
    const rawValue = valParts.join(" ").trim();
    if (!key || !rawValue) {
      throw new AxiError(
        "Missing key or value. Usage: crew-axi config set <key> <value> [--project]",
        "VALIDATION_ERROR",
        [
          'crew-axi config set tier.hard "codex:gpt-6.2-sol:high, antigravity:gemini-4-neon"',
          "crew-axi config set parallel 4",
        ],
      );
    }

    const targetPath = isProject
      ? ctx.loadedConfig.projectPath ?? join(ctx.cwd, ".crew-axi.yaml")
      : ctx.loadedConfig.globalPath;

    if (key === "parallel") {
      const num = Number(rawValue);
      if (!Number.isInteger(num) || num < 0) {
        throw new AxiError(
          `Invalid parallel value "${rawValue}": expected non-negative integer`,
          "VALIDATION_ERROR",
        );
      }
      writeConfigPatch(targetPath, { parallel: num });
      let pueueSynced = false;
      try {
        await ctx.pueue.ensureGroup(ctx.config.group, num);
        pueueSynced = true;
      } catch {
        pueueSynced = false;
      }
      return {
        updated: "parallel",
        value: num,
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        pueue_synced: pueueSynced,
        next: ["crew-axi config show"],
      };
    }

    if (key === "default_timeout") {
      const num = Number(rawValue);
      if (!Number.isFinite(num) || num <= 0) {
        throw new AxiError(
          `Invalid default_timeout "${rawValue}": expected positive seconds`,
          "VALIDATION_ERROR",
        );
      }
      writeConfigPatch(targetPath, { default_timeout: Math.floor(num) });
      return {
        updated: "default_timeout",
        value: Math.floor(num),
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        next: ["crew-axi config show"],
      };
    }

    if (key === "dev_ttl_minutes") {
      const num = Number(rawValue);
      if (!Number.isInteger(num) || num < 1) {
        throw new AxiError(
          `Invalid dev_ttl_minutes value "${rawValue}": expected a positive integer (minutes)`,
          "VALIDATION_ERROR",
        );
      }
      writeConfigPatch(targetPath, { dev_ttl_minutes: num });
      return {
        updated: "dev_ttl_minutes",
        value: num,
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        next: ["crew-axi config show"],
      };
    }

    if (key === "group") {
      writeConfigPatch(targetPath, { group: rawValue });
      return {
        updated: "group",
        value: rawValue,
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        next: ["crew-axi config show"],
      };
    }

    if (key.startsWith("tier.")) {
      const tierName = key.slice("tier.".length).trim();
      if (!tierName) {
        throw new AxiError("Tier name cannot be empty", "VALIDATION_ERROR");
      }
      const rawRoutes = parseRouteListString(rawValue);
      if (rawRoutes.length === 0) {
        throw new AxiError("At least one route is required", "VALIDATION_ERROR");
      }
      const routes = rawRoutes.map((r) => parseRoute(r).raw);
      writeConfigPatch(targetPath, { tierUpdate: { name: tierName, routes } });
      return {
        updated: `tier.${tierName}`,
        routes: routes.join(" -> "),
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        next: ["crew-axi config show", "crew-axi doctor"],
      };
    }

    if (key.startsWith("group.")) {
      const groupName = key.slice("group.".length).trim();
      if (!groupName) {
        throw new AxiError("Group name cannot be empty", "VALIDATION_ERROR");
      }
      const rawRoutes = parseRouteListString(rawValue);
      if (rawRoutes.length === 0) {
        throw new AxiError("At least one route is required", "VALIDATION_ERROR");
      }
      const routes = rawRoutes.map((r) => parseRoute(r).raw);
      writeConfigPatch(targetPath, { groupUpdate: { name: groupName, routes } });
      return {
        updated: `group.${groupName}`,
        routes: routes.join(" | "),
        scope: isProject ? "project" : "global",
        file: collapseHome(targetPath, ctx.homeDir),
        next: [`crew-axi fanout --group ${groupName} "Compare proposals"`],
      };
    }

    throw new AxiError(
      `Unsupported config key "${key}". Supported keys: tier.<name>, group.<name>, parallel, default_timeout, dev_ttl_minutes, group`,
      "VALIDATION_ERROR",
      ["crew-axi config show"],
    );
  }

  throw new AxiError(
    `Unknown config subcommand "${sub}". Use "show", "set", or "ui".`,
    "VALIDATION_ERROR",
    ["crew-axi config show", "crew-axi config ui"],
  );
}
