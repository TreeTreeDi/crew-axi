import { useState } from "react";
import { StatCards, type StatCardsStat } from "./designme/stat-cards/StatCards";
import { fmtSec, type StatsPayload } from "../lib/api";

interface StatsViewProps {
  data: StatsPayload | null;
  t: (k: string) => string;
}

export function StatsView({ data, t }: StatsViewProps) {
  const [hoverDay, setHoverDay] = useState<string | null>(null);

  if (!data) {
    return (
      <div className="empty">
        <div className="empty-title">Loading…</div>
      </div>
    );
  }

  const { summary: s, daily, routes, tiers, projects } = data;
  const maxDay = Math.max(1, ...daily.map((d) => d.total));
  const chartW = 720;
  const chartH = 104;
  const slotW = daily.length > 0 ? chartW / daily.length : chartW;
  const barW = Math.max(8, Math.min(34, slotW * 0.54));
  const labelStep = daily.length > 14 ? Math.ceil(daily.length / 8) : 1;

  const activeDay = hoverDay ? daily.find((d) => d.date === hoverDay) : undefined;
  const daySummary = activeDay
    ? `${activeDay.date} · ${activeDay.total} ${t("jobsCount")} (${activeDay.done} ${t("done")}${
        activeDay.failed + activeDay.killed > 0 ? `, ${activeDay.failed + activeDay.killed} ${t("stop")}` : ""
      })`
    : daily.length > 0
      ? `${daily[0].date.slice(5)} – ${daily[daily.length - 1].date.slice(5)}`
      : t("noActivity");

  const dailyTotals = daily.length > 0 ? daily.map((d) => d.total) : [0, 0];
  const dailyDoneRates =
    daily.length > 0 ? daily.map((d) => (d.total > 0 ? Math.round((d.done / d.total) * 100) : 100)) : [100, 100];
  const dailyFails = daily.length > 0 ? daily.map((d) => d.failed + d.killed) : [0, 0];

  const kpiStats: StatCardsStat[] = [
    {
      icon: "cpu",
      label: t("totalJobs"),
      values: [{ value: s.total, change: 0, points: dailyTotals }],
    },
    {
      icon: "ok",
      label: t("successRate"),
      suffix: "%",
      values: [{ value: s.successRate, change: 0, points: dailyDoneRates }],
    },
    {
      icon: "bolt",
      label: t("asyncTime"),
      suffix: "m",
      values: [
        {
          value: Math.round(s.totalDurationSec / 60),
          change: 0,
          points: dailyTotals.map((n) => Math.max(1, n)),
        },
      ],
    },
    {
      icon: "warn",
      label: t("fallbacks"),
      lowerIsBetter: true,
      values: [{ value: s.fallbackCount, change: 0, points: dailyFails }],
    },
  ];

  return (
    <div className="stats-wrap">
      <div className="stats-inner">
        <StatCards stats={kpiStats} periods={[{ label: "range" }]} />

        <div className="stats-card">
          <div className="stats-card-head">
            <span className="stats-card-title">{t("dailyActivity")}</span>
            <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
              {daySummary}
            </span>
          </div>
          <div className="stats-chart-box">
            {daily.length === 0 ? (
              <div className="empty" style={{ padding: "24px 0" }}>
                <span className="mono" style={{ fontSize: 11.5 }}>{t("noActivity")}</span>
              </div>
            ) : (
              <svg className="chart-svg" viewBox={`0 0 ${chartW} ${chartH + 22}`}>
                {daily.map((d, i) => {
                  const cx = i * slotW + slotW / 2;
                  const x = cx - barW / 2;
                  const doneH = (d.done / maxDay) * (chartH - 12);
                  const badCount = d.failed + d.killed;
                  const badH = (badCount / maxDay) * (chartH - 12);
                  const yDone = chartH - doneH;
                  const yBad = chartH - doneH - badH;
                  const showLbl = i % labelStep === 0 || i === daily.length - 1;
                  const op = hoverDay && hoverDay !== d.date ? 0.4 : 1;
                  return (
                    <g
                      key={d.date}
                      onMouseEnter={() => setHoverDay(d.date)}
                      onMouseLeave={() => setHoverDay(null)}
                    >
                      <rect
                        className="chart-bar-bg"
                        x={x}
                        y={12}
                        width={barW}
                        height={chartH - 12}
                        rx={3}
                        opacity={0.55}
                      />
                      {doneH > 0 && (
                        <rect
                          className="chart-bar-done"
                          x={x}
                          y={yDone}
                          width={barW}
                          height={Math.max(2, doneH)}
                          rx={3}
                          opacity={op}
                        />
                      )}
                      {badH > 0 && (
                        <rect
                          className="chart-bar-fail"
                          x={x}
                          y={yBad}
                          width={barW}
                          height={Math.max(2, badH)}
                          rx={3}
                        />
                      )}
                      {showLbl && (
                        <text className="chart-lbl" x={cx} y={chartH + 16}>
                          {d.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </div>

        <div className="stats-card">
          <div className="stats-card-head">
            <span className="stats-card-title">{t("routeHealth")}</span>
            <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
              {routes.length} {t("routesCount")}
            </span>
          </div>
          {routes.length === 0 ? (
            <div className="empty" style={{ padding: "24px 0" }}>
              <span className="mono" style={{ fontSize: 11.5 }}>{t("noAttempts")}</span>
            </div>
          ) : (
            <table className="stats-table">
              <thead>
                <tr>
                  <th>{t("route")}</th>
                  <th className="num">{t("calls")}</th>
                  <th className="num">{t("success")}</th>
                  <th className="num">{t("avgTime")}</th>
                </tr>
              </thead>
              <tbody>
                {routes.map((r) => (
                  <tr key={r.route}>
                    <td>
                      <span className="route-name">{r.route}</span>
                    </td>
                    <td className="num">{r.total}</td>
                    <td className="num">
                      <span className="rate-cell">
                        <span className="bar-track">
                          <span
                            className={`bar-fill ${r.fail > 0 ? "bad" : ""}`}
                            style={{ display: "block", width: `${r.successRate}%` }}
                          />
                        </span>
                        <span
                          style={{
                            minWidth: 40,
                            color: r.fail > 0 ? "var(--danger)" : "var(--ink)",
                          }}
                        >
                          {r.successRate}%
                        </span>
                      </span>
                    </td>
                    <td className="num">{fmtSec(r.avgDurationSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="stats-split">
          <div className="stats-card">
            <div className="stats-card-head">
              <span className="stats-card-title">{t("tiers")}</span>
            </div>
            <div className="dist-list">
              {tiers.length === 0 ? (
                <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>—</span>
              ) : (
                tiers.map((item) => (
                  <div key={item.tier} className="dist-row">
                    <span className="dist-label">{item.tier}</span>
                    <span className="bar-track" style={{ width: 78 }}>
                      <span
                        className="bar-fill ink"
                        style={{ display: "block", width: `${item.share}%` }}
                      />
                    </span>
                    <span className="dist-val">
                      {item.total} · {fmtSec(item.avgDurationSec)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="stats-card">
            <div className="stats-card-head">
              <span className="stats-card-title">{t("projects")}</span>
            </div>
            <div className="dist-list">
              {projects.length === 0 ? (
                <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>—</span>
              ) : (
                projects.map((p) => (
                  <div key={p.name} className="dist-row">
                    <span className="dist-label" title={p.name}>
                      {p.name}
                    </span>
                    <span className="bar-track" style={{ width: 78 }}>
                      <span
                        className="bar-fill ink"
                        style={{ display: "block", width: `${p.share}%` }}
                      />
                    </span>
                    <span className="dist-val">
                      {p.total} ({p.share}%)
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
