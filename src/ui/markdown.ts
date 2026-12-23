import { Marked, type RendererObject, type Tokens } from "marked";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafeUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^mailto:/i.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

const safeRenderer: RendererObject = {
  html({ text }: Tokens.HTML | Tokens.Tag) {
    return escapeHtml(text);
  },

  link(this: { parser: { parseInline: (tokens: Tokens.Generic[]) => string } }, token: Tokens.Link) {
    const label = this.parser.parseInline(token.tokens);
    const safeHref = isSafeUrl(token.href);
    if (!safeHref) {
      return label;
    }
    const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : "";
    return `<a href="${escapeHtml(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
  },

  image(token: Tokens.Image) {
    const safeSrc = isSafeUrl(token.href);
    const alt = escapeHtml(token.text || "");
    if (!safeSrc) {
      return alt;
    }
    const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : "";
    return `<img src="${escapeHtml(safeSrc)}" alt="${alt}"${titleAttr} loading="lazy" />`;
  },

  table(this: { parser: { parseInline: (tokens: Tokens.Generic[]) => string } }, token: Tokens.Table) {
    const headerCells = token.header
      .map((cell, i) => {
        const align = token.align[i] ? ` style="text-align:${token.align[i]}"` : "";
        return `<th${align}>${this.parser.parseInline(cell.tokens)}</th>`;
      })
      .join("");
    const bodyRows = token.rows
      .map((row) => {
        const cells = row
          .map((cell, i) => {
            const align = token.align[i] ? ` style="text-align:${token.align[i]}"` : "";
            return `<td${align}>${this.parser.parseInline(cell.tokens)}</td>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      })
      .join("");
    return `<div class="md-table-wrap"><table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>\n`;
  },
};

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
});
markedInstance.use({ renderer: safeRenderer });

export function renderMarkdownToSafeHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) return "";
  return markedInstance.parse(markdown, { async: false }) as string;
}
