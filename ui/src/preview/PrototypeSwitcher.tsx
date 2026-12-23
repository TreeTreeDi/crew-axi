import { useEffect } from "react";
import { VARIANT_META, type PreviewVariant } from "./types";

const ORDER: PreviewVariant[] = ["A", "B", "C"];

interface Props {
  current: PreviewVariant;
  onChange: (v: PreviewVariant) => void;
}

export function PrototypeSwitcher({ current, onChange }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const i = ORDER.indexOf(current);
      const next = e.key === "ArrowRight" ? ORDER[(i + 1) % ORDER.length] : ORDER[(i - 1 + ORDER.length) % ORDER.length];
      onChange(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, onChange]);

  const i = ORDER.indexOf(current);
  const meta = VARIANT_META[current];

  return (
    <div className="px-switcher" role="navigation" aria-label="Prototype variants">
      <button
        type="button"
        aria-label="Previous variant"
        onClick={() => onChange(ORDER[(i - 1 + ORDER.length) % ORDER.length])}
      >
        ←
      </button>
      <div className="px-sw-label">
        {current} · {meta.name}
        <div className="px-sw-meta">{meta.blurb}</div>
      </div>
      <button
        type="button"
        aria-label="Next variant"
        onClick={() => onChange(ORDER[(i + 1) % ORDER.length])}
      >
        →
      </button>
      <a href="/?mode=window" className="px-sw-exit">
        prod
      </a>
    </div>
  );
}
