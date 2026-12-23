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
  return (
    <div className={`md-body ${compact ? "md-compact" : ""}`}>
      <Streamdown plugins={plugins} isAnimating={streaming}>
        {content}
      </Streamdown>
    </div>
  );
}
