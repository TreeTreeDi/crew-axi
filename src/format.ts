import { homedir } from "node:os";

export type StructuredOutput = Record<string, unknown>;

export interface JsonFlagParse {
  json: boolean;
  rest: string[];
}

/** Strip a boolean `--json` flag from argv. The flag itself takes no value. */
export function extractJsonFlag(args: string[]): JsonFlagParse {
  const rest: string[] = [];
  let json = false;
  for (const token of args) {
    if (token === "--json") {
      json = true;
    } else {
      rest.push(token);
    }
  }
  return { json, rest };
}

/**
 * Default AXI output is TOON (axi-sdk-js encodes objects).
 * `--json` returns a pretty-printed JSON string so the SDK passes it through.
 */
export function encodeCliOutput(
  output: StructuredOutput | string,
  json: boolean,
): StructuredOutput | string {
  if (!json) return output;
  if (typeof output === "string") return output;
  return JSON.stringify(output, null, 2);
}

export function collapseHome(path: string, homeDir?: string): string {
  const home = homeDir ?? process.env.HOME ?? homedir();
  if (home && path.startsWith(home)) {
    return `~${path.slice(home.length)}`;
  }
  return path;
}

export const DEFAULT_READ_MAX_CHARS = 2400;
export const DEFAULT_READ_MAX_LINES = 60;
export const DEFAULT_EXCERPT_CHARS = 220;
export const DEFAULT_PROMPT_PREVIEW_CHARS = 72;

export function truncatePrompt(prompt: string, maxChars = DEFAULT_PROMPT_PREVIEW_CHARS): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, maxChars - 1)}…`;
}

export function makeExcerpt(text: string, maxChars = DEFAULT_EXCERPT_CHARS): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const compact = trimmed.replace(/\s+/g, " ");
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 1)}…`;
}

export interface TruncatedContent {
  content: string;
  truncated: boolean;
  total_bytes: number;
  total_lines: number;
  hint?: string;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

export function truncateOutput(
  text: string,
  jobId: string,
  full: boolean,
  maxChars = DEFAULT_READ_MAX_CHARS,
  maxLines = DEFAULT_READ_MAX_LINES,
): TruncatedContent {
  const totalBytes = Buffer.byteLength(text, "utf8");
  const lines = text.split("\n");
  const totalLines = lines.length;

  if (full) {
    return {
      content: text,
      truncated: false,
      total_bytes: totalBytes,
      total_lines: totalLines,
    };
  }

  let sliced = text;
  let wasTruncated = false;

  if (lines.length > maxLines) {
    sliced = lines.slice(0, maxLines).join("\n");
    wasTruncated = true;
  }
  if (sliced.length > maxChars) {
    sliced = sliced.slice(0, maxChars);
    wasTruncated = true;
  }

  if (!wasTruncated) {
    return {
      content: text,
      truncated: false,
      total_bytes: totalBytes,
      total_lines: totalLines,
    };
  }

  return {
    content: `${sliced.trimEnd()}\n…`,
    truncated: true,
    total_bytes: totalBytes,
    total_lines: totalLines,
    hint: `truncated (${formatBytes(totalBytes)}, ${totalLines} lines; pass --full: crew-axi read ${jobId} --full)`,
  };
}

export function formatDuration(startedAt?: string, endedAt?: string): string {
  if (!startedAt) return "0s";
  const startMs = Date.parse(startedAt);
  const endMs = endedAt ? Date.parse(endedAt) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return "0s";
  }
  const sec = Math.round((endMs - startMs) / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m}m` : `${m}m${s}s`;
}
