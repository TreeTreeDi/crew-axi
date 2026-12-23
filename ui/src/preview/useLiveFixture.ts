import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PreviewFixture } from "./types";
import { STREAM_CORPUS, cloneFixture } from "./fixture";

function recount(fx: PreviewFixture): PreviewFixture {
  const counts = { running: 0, queued: 0, done: 0, failed: 0, killed: 0 };
  for (const j of fx.jobs) counts[j.status] += 1;
  return { ...fx, counts };
}

export function useLiveFixture() {
  const [fixture, setFixture] = useState<PreviewFixture>(() => cloneFixture());
  const cursor = useRef(280);
  const started = useRef(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setFixture((prev) => {
        const next = {
          ...prev,
          jobs: prev.jobs.map((j) => ({ ...j })),
          logs: { ...prev.logs },
        };
        const elapsed = Date.now() - started.current;
        for (const job of next.jobs) {
          if (job.status !== "running") continue;
          const secs = Math.floor(elapsed / 1000) + 12;
          const m = Math.floor(secs / 60);
          const s = secs % 60;
          job.duration = m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
          const log = next.logs[job.id];
          if (!log?.trace) continue;
          cursor.current = Math.min(STREAM_CORPUS.length, cursor.current + 18);
          const slice = STREAM_CORPUS.slice(0, cursor.current);
          log.trace = { ...log.trace, message: slice };
          log.output = slice;
          log.duration = job.duration;
        }
        return recount(next);
      });
    }, 90);
    return () => window.clearInterval(id);
  }, []);

  const onCancel = useCallback((id: string) => {
    setFixture((prev) => {
      const jobs = prev.jobs.map((j) =>
        j.id === id && (j.status === "running" || j.status === "queued")
          ? { ...j, status: "killed" as const, duration: j.duration === "queued" ? "0s" : j.duration }
          : j,
      );
      const logs = { ...prev.logs };
      if (logs[id]) {
        logs[id] = {
          ...logs[id],
          status: "killed",
          trace: logs[id].trace
            ? {
                ...logs[id].trace,
                steps: logs[id].trace.steps.map((s) =>
                  ["completed", "done", "succeeded", "failed", "cancelled"].includes(s.status)
                    ? s
                    : { ...s, status: "cancelled" },
                ),
              }
            : logs[id].trace,
        };
      }
      return recount({ ...prev, jobs, logs });
    });
  }, []);

  const onMoveRoute = useCallback((tier: string, idx: number, dir: -1 | 1) => {
    setFixture((prev) => {
      const list = [...(prev.draft.tiers[tier] ?? [])];
      const target = idx + dir;
      if (target < 0 || target >= list.length) return prev;
      [list[idx], list[target]] = [list[target], list[idx]];
      return {
        ...prev,
        draft: { ...prev.draft, tiers: { ...prev.draft.tiers, [tier]: list } },
      };
    });
  }, []);

  const onAddChip = useCallback((tier: string, tag: string) => {
    const t = tag.trim();
    if (!t) return;
    setFixture((prev) => {
      const cur = (prev.draft.tier_notes[tier] ?? "")
        .split(/[、,，]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (cur.includes(t)) return prev;
      return {
        ...prev,
        draft: {
          ...prev.draft,
          tier_notes: { ...prev.draft.tier_notes, [tier]: [...cur, t].join("、") },
        },
      };
    });
  }, []);

  const onRemoveChip = useCallback((tier: string, tag: string) => {
    setFixture((prev) => {
      const cur = (prev.draft.tier_notes[tier] ?? "")
        .split(/[、,，]+/)
        .map((x) => x.trim())
        .filter((x) => x && x !== tag);
      return {
        ...prev,
        draft: { ...prev.draft, tier_notes: { ...prev.draft.tier_notes, [tier]: cur.join("、") } },
      };
    });
  }, []);

  const liveLevel = useMemo(() => {
    const n = fixture.counts.running + fixture.counts.queued * 0.35;
    return Math.min(1, n / 4);
  }, [fixture.counts.queued, fixture.counts.running]);

  return { fixture, liveLevel, onCancel, onMoveRoute, onAddChip, onRemoveChip };
}

export function parseChips(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[、,，]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}
