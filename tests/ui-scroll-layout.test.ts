import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

function readSrc(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function firstIndex(src: string, needle: string): number {
  const i = src.indexOf(needle);
  expect(i, `missing ${needle}`).toBeGreaterThan(-1);
  return i;
}

describe("scrollbar layout shift guards", () => {
  it("reserves classic scrollbar width on every vertical scroller", () => {
    const css = readSrc("ui/src/styles/tokens.css");
    const gutterBlock = css.slice(
      firstIndex(css, "/* Classic macOS scrollbars"),
      firstIndex(css, "@supports not (scrollbar-gutter: stable)"),
    );

    for (const selector of [
      ".sheet-scroll-body",
      ".log-pane-body",
      ".inline-log-body",
      ".log-detail-prompt",
      ".stats-wrap",
      ".config-wrap",
      ".inbox-wrap",
      ".pop-list",
      "[data-slot=\"scroll-area-viewport\"]",
    ]) {
      expect(gutterBlock).toContain(selector);
    }

    const viewport = readSrc("ui/src/components/ui/scroll-area.tsx");
    expect(viewport).toContain("scrollbar-gutter:stable");
    expect(viewport).toContain("data-slot=\"scroll-area-viewport\"");
  });

  it("keeps Jobs detail chrome outside the scroll body", () => {
    const src = readSrc("ui/src/components/JobsView.tsx");
    const head = firstIndex(src, 'className="log-detail-head"');
    const body = firstIndex(src, 'className="log-pane-body"');
    expect(head).toBeLessThan(body);

    const between = src.slice(head, body);
    expect(between).not.toMatch(/overflow-y:\s*auto/);
    expect(src).toContain('className="jobs-pane jobs-detail"');
    expect(src).toContain('className="sheet-scroll-body"');
    expect(src).toContain("invisible pointer-events-none");
  });

  it("keeps Inbox chrome outside the scroll body", () => {
    const src = readSrc("ui/src/components/InboxView.tsx");
    expect(src).toContain('className="inbox-layout"');
    expect(src).toContain('className="inbox-toolbar"');
    expect(src).toContain('className="inbox-wrap"');
    expect(src).toContain('className="inbox-actions"');
    const toolbar = firstIndex(src, 'className="inbox-toolbar"');
    const wrap = firstIndex(src, 'className="inbox-wrap"');
    const actions = firstIndex(src, 'className="inbox-actions"');
    expect(toolbar).toBeLessThan(wrap);
    expect(wrap).toBeLessThan(actions);
  });

  it("keeps Config section tabs outside the scroll body", () => {
    const src = readSrc("ui/src/components/ConfigView.tsx");
    expect(src).toContain("function ConfigFrame");
    expect(src).toContain('className="config-toolbar"');
    expect(src).toContain('className="config-wrap"');
    const toolbar = firstIndex(src, 'className="config-toolbar"');
    const wrap = firstIndex(src, 'className="config-wrap"');
    expect(toolbar).toBeLessThan(wrap);
    expect(src).toContain('{ value: "routing"');
    expect(src).toContain('{ value: "clis"');
    expect(src).toContain('{ value: "sop"');
    expect(src).toContain('{ value: "multica"');
  });

  it("slides the tab pill with Base UI Tabs.Indicator instead of offsetLeft", () => {
    const src = readSrc("ui/src/components/ui/segmented-control.tsx");
    expect(src).toContain("Tabs.Indicator");
    expect(src).not.toContain("offsetLeft");
    expect(src).not.toContain("ResizeObserver");

    const css = readSrc("ui/src/styles/tokens.css");
    expect(css).toContain("var(--active-tab-left");
    expect(css).toContain("var(--active-tab-width");
  });

  it("keeps observe-only jobs chrome and the three routing tiers", () => {
    const jobs = readSrc("ui/src/components/JobsView.tsx");
    expect(jobs).toContain("onCancelJob");
    expect(jobs).toContain("DeliveryView");
    expect(jobs.toLowerCase()).not.toMatch(/steer|chat input|prompt box/);

    const delivery = readSrc("ui/src/components/DeliveryView.tsx");
    expect(delivery.toLowerCase()).not.toMatch(/steer|chat input|prompt box/);
    expect(delivery.toLowerCase()).not.toContain("approve");
    expect(delivery.toLowerCase()).not.toContain("reject");
    expect(delivery).not.toMatch(/<(input|textarea)\b/);
    expect(delivery).not.toContain("inboxAccept");
    expect(delivery).not.toContain("apiInbox");

    const header = readSrc("ui/src/components/Header.tsx");
    expect(header).toContain('value: "inbox"');
    expect(header).toContain("inboxCount");

    const config = readSrc("ui/src/components/ConfigView.tsx");
    expect(config).toContain('["low", "med", "hard"]');
    expect(config).toContain("tier_notes");
    expect(config).not.toContain("addTier");
    expect(config).toContain('value: "sop"');
    expect(config).toContain('value: "routing"');
    expect(config).toContain('value: "clis"');
  });
});
