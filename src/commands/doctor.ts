import { parseRoute } from "../config.js";
import { resolveAgentArgs } from "../acpx.js";
import { ACPX_UPGRADE_CMD, checkAcpxUpdate, type AcpxUpdateStatus } from "../acpx-update.js";
import type { StructuredOutput } from "../format.js";
import type { AppContext } from "./context.js";

export async function doctorCommand(
  _args: string[],
  ctx: AppContext,
): Promise<StructuredOutput> {
  const [pueueVer, acpxVer] = await Promise.all([
    ctx.pueue.version(),
    ctx.acpx.version(),
  ]);

  let daemonOk = false;
  let daemonDetail = "not checked";
  let groupOk = false;
  let groupParallel: number | undefined;

  if (pueueVer.installed) {
    try {
      const st = await ctx.pueue.status();
      daemonOk = true;
      daemonDetail = "running";
      const grp = st.groups[ctx.config.group];
      if (grp) {
        groupOk = true;
        groupParallel = grp.parallel_tasks;
      } else {
        daemonDetail = `running (group "${ctx.config.group}" will be created on first spawn)`;
      }
    } catch (err) {
      daemonOk = false;
      daemonDetail = err instanceof Error ? err.message : "unreachable";
    }
  } else {
    daemonDetail = "pueue not installed";
  }

  const acpxUpdate: AcpxUpdateStatus | undefined = acpxVer.installed
    ? await checkAcpxUpdate({
        installedVersion: acpxVer.version ?? null,
        homeDir: ctx.homeDir,
        now: ctx.now,
      })
    : undefined;

  const checks = [
    {
      component: "pueue",
      status: pueueVer.installed ? "ok" : "missing",
      detail: pueueVer.installed ? pueueVer.version! : pueueVer.error!,
    },
    {
      component: "pueued",
      status: daemonOk ? "ok" : "down",
      detail: groupOk
        ? `running (group=${ctx.config.group}, parallel=${groupParallel})`
        : daemonDetail,
    },
    {
      component: "acpx",
      status: !acpxVer.installed
        ? "missing"
        : acpxUpdate?.outdated
          ? "outdated"
          : "ok",
      detail: !acpxVer.installed
        ? acpxVer.error!
        : acpxUpdate?.outdated && acpxUpdate.latest
          ? `${acpxUpdate.installed ?? acpxVer.version!} (latest ${acpxUpdate.latest})`
          : acpxVer.version!,
    },
  ];

  const tiers = Object.entries(ctx.config.tiers).map(([tier, routeStrings]) => {
    const resolved = routeStrings.map((raw) => {
      const spec = parseRoute(raw);
      const target = resolveAgentArgs(spec.agent, ctx.config.agents);
      return target.kind === "raw" ? `${raw} (--agent "${target.command}")` : raw;
    });
    return {
      tier,
      candidates: routeStrings.length,
      chain: resolved.join(" -> "),
    };
  });

  const allReady = pueueVer.installed && daemonOk && acpxVer.installed;
  const next: string[] = [];
  if (!pueueVer.installed) {
    next.push("brew install pueue");
  } else if (!daemonOk) {
    next.push("brew services start pueue");
  }
  if (!acpxVer.installed) {
    next.push("npm install -g acpx");
  } else if (acpxUpdate?.outdated) {
    next.push(ACPX_UPGRADE_CMD);
  }
  if (allReady) {
    const firstTier = Object.keys(ctx.config.tiers)[0] ?? "low";
    next.push(`crew-axi spawn --tier ${firstTier} "Say hello"`);
    next.push("crew-axi config show");
  }

  return {
    ready: allReady,
    checks,
    ...(acpxUpdate ? { acpx_update: acpxUpdate } : {}),
    tiers,
    next,
  };
}
