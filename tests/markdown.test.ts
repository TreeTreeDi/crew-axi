import { describe, expect, it } from "vitest";
import { renderMarkdownToSafeHtml } from "../src/ui/markdown.js";

describe("renderMarkdownToSafeHtml", () => {
  it("returns empty string for empty input", () => {
    expect(renderMarkdownToSafeHtml("")).toBe("");
    expect(renderMarkdownToSafeHtml("   \n")).toBe("");
  });

  it("renders headings, lists, bold CJK labels, inline code, fenced code, and links", () => {
    const md = [
      "# Report",
      "",
      "**DEST_URL（实查）**",
      "`http://dev.shuzhan63-lingtong-dev.k8s.dtstack.cn:8080/console/`",
      "",
      "**实际打开页面（实查）**",
      "**中文**测试",
      "",
      "- item 1",
      "- [example](https://example.com)",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain("<h1>Report</h1>");
    expect(html).toContain("<strong>DEST_URL（实查）</strong>");
    expect(html).toContain("<code>http://dev.shuzhan63-lingtong-dev.k8s.dtstack.cn:8080/console/</code>");
    expect(html).toContain("<strong>实际打开页面（实查）</strong>");
    expect(html).toContain("<strong>中文</strong>测试");
    expect(html).toContain("<li>item 1</li>");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">example</a>');
    expect(html).toContain("<pre><code");
  });

  it("wraps GFM tables in .md-table-wrap", () => {
    const md = [
      "| A | B |",
      "| --- | ---: |",
      "| 1 | 2 |",
    ].join("\n");
    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain('<div class="md-table-wrap"><table>');
    expect(html).toContain("<th>A</th>");
    expect(html).toContain('<td style="text-align:right">2</td>');
  });

  it("escapes raw HTML and blocks javascript: links", () => {
    const md = '<script>alert(1)</script> [click](javascript:alert(2))';
    const html = renderMarkdownToSafeHtml(md);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<a ");
    expect(html).toContain("click");
  });
});
