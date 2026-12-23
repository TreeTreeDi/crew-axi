import { Streamdown } from "streamdown";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { mermaid } from "@streamdown/mermaid";

const plugins = { code, mermaid, cjk };

interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
  compact?: boolean;
}

export function MarkdownView({ content, streaming = false, compact = false }: MarkdownViewProps) {
  const dark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
  return (
    <div className={`md-body ${compact ? "md-compact" : ""} ${streaming ? "stream-in" : ""}`}>
      <Streamdown
        plugins={plugins}
        isAnimating={streaming}
        mermaid={{ config: { theme: dark ? "dark" : "neutral" } }}
        controls={{
          mermaid: { panZoom: false, copy: true, download: true, fullscreen: true },
        }}
      >
        {content}
      </Streamdown>
    </div>
  );
}
