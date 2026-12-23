export function renderConfigUiHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>crew-axi</title>
<style>
  /*
   * Vibe Craft Studio + emil-design-eng
   * Whisper-quiet tactile surfaces with subtle dot-matrix canvas, tabular mono readouts,
   * concentric radii, origin-aware popovers, and interruptible CSS transitions.
   */
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --bg: #F8F8F7;
    --bg-dot: rgba(24, 24, 27, 0.055);
    --sheet: #FFFFFF;
    --sheet-sub: #FAFAFA;
    --sheet-foot: #FCFCFB;
    --pill: rgba(24, 24, 27, 0.048);
    --pill-h: rgba(24, 24, 27, 0.09);
    --row-h: rgba(24, 24, 27, 0.024);
    --row-sel: rgba(24, 24, 27, 0.052);
    --seg-bg: rgba(24, 24, 27, 0.06);
    --ink: #18181B;
    --ink-2: #52525B;
    --muted: #7C7C85;
    --faint: #A1A1AA;
    --line: rgba(24, 24, 27, 0.075);
    --ring: rgba(24, 24, 27, 0.18);
    --ok: #15803D;
    --ok-bg: rgba(21, 128, 61, 0.10);
    --run: #059669;
    --warn: #B45309;
    --warn-bg: rgba(180, 83, 9, 0.10);
    --danger: #C23A3A;
    --danger-soft: rgba(194, 58, 58, 0.10);
    --log-bg: #F7F7F5;
    --shadow-sheet: 0 1px 2px rgba(0, 0, 0, 0.035), 0 0 0 1px rgba(24, 24, 27, 0.065);
    --shadow-seg: 0 1px 2px rgba(0, 0, 0, 0.08), 0 0 0 0.5px rgba(24, 24, 27, 0.06);
    --shadow-pop: 0 14px 36px -6px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.05), 0 0 0 1px rgba(24, 24, 27, 0.08);
    --shadow-toast: 0 10px 26px rgba(0, 0, 0, 0.16), 0 0 0 1px rgba(255, 255, 255, 0.08);
    --sans: "OPPO Sans 4.0", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Geist", system-ui, sans-serif;
    --mono: ui-monospace, "SF Mono", "Geist Mono", Menlo, Consolas, monospace;
    color-scheme: light dark;
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #121214;
      --bg-dot: rgba(255, 255, 255, 0.05);
      --sheet: #1B1B1E;
      --sheet-sub: #17171A;
      --sheet-foot: #161619;
      --pill: rgba(255, 255, 255, 0.07);
      --pill-h: rgba(255, 255, 255, 0.125);
      --row-h: rgba(255, 255, 255, 0.03);
      --row-sel: rgba(255, 255, 255, 0.075);
      --seg-bg: rgba(255, 255, 255, 0.07);
      --ink: #F4F4F5;
      --ink-2: #B4B4BC;
      --muted: #82828C;
      --faint: #5F5F68;
      --line: rgba(255, 255, 255, 0.08);
      --ring: rgba(255, 255, 255, 0.24);
      --ok: #34D399;
      --ok-bg: rgba(52, 211, 153, 0.13);
      --run: #34D399;
      --warn: #FBBF24;
      --warn-bg: rgba(251, 191, 36, 0.13);
      --danger: #F87171;
      --danger-soft: rgba(248, 113, 113, 0.15);
      --log-bg: #141417;
      --shadow-sheet: 0 1px 2px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(255, 255, 255, 0.08);
      --shadow-seg: 0 1px 2px rgba(0, 0, 0, 0.4), inset 0 0.5px 0 rgba(255, 255, 255, 0.08);
      --shadow-pop: 0 16px 42px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.12);
      --shadow-toast: 0 10px 28px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.12);
    }
  }

  html, body {
    height: 100%;
    background-color: var(--bg);
    background-image: radial-gradient(var(--bg-dot) 1px, transparent 1px);
    background-size: 18px 18px;
    color: var(--ink);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  button, input { font-family: inherit; font-size: inherit; color: inherit; }
  button { cursor: pointer; }
  button:focus-visible, input:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }

  /* App Shell */
  .shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  body.mode-popover .shell {
    max-width: 520px;
    margin: 0 auto;
    padding: 12px 14px 12px;
    height: 100vh;
  }
  body.mode-window .shell {
    width: 100%;
    height: 100vh;
    padding: 16px 20px 20px;
  }

  /* Compact Header */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
    padding: 0 2px;
    flex-shrink: 0;
  }
  .head-left {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 600;
    letter-spacing: -0.015em;
  }
  .brand-mark {
    width: 18px;
    height: 18px;
    border-radius: 5px;
    background: var(--ink);
    color: var(--sheet);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 600;
  }
  .head-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* Segmented Tab Control */
  .seg {
    display: inline-flex;
    background: var(--seg-bg);
    padding: 2px;
    border-radius: 7px;
    gap: 1px;
  }
  .seg button {
    border: none;
    background: transparent;
    padding: 3.5px 10px;
    border-radius: 5px;
    font-size: 12px;
    font-weight: 500;
    color: var(--ink-2);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: color 140ms ease, transform 160ms var(--ease-out);
  }
  .seg button:active { transform: scale(0.97); }
  .seg button.active {
    background: var(--sheet);
    color: var(--ink);
    box-shadow: var(--shadow-seg);
  }
  .seg-badge {
    font-family: var(--mono);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    padding: 0 5px;
    height: 16px;
    line-height: 16px;
    border-radius: 999px;
    background: var(--ok-bg);
    color: var(--ok);
    font-weight: 600;
  }

  /* Buttons */
  .btn {
    height: 27px;
    padding: 0 10px;
    border-radius: 7px;
    border: none;
    box-shadow: inset 0 0 0 1px var(--line);
    background: var(--sheet);
    color: var(--ink-2);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    transition: background-color 140ms ease, color 140ms ease, transform 160ms var(--ease-out);
  }
  .btn:active { transform: scale(0.97); }
  .btn.primary {
    background: var(--ink);
    color: var(--sheet);
    box-shadow: none;
  }
  .btn.ghost {
    background: transparent;
    box-shadow: none;
    color: var(--muted);
    padding: 0 7px;
  }
  .btn.danger {
    color: var(--danger);
    box-shadow: inset 0 0 0 1px rgba(194, 58, 58, 0.25);
  }
  .btn.icon {
    width: 27px;
    padding: 0;
    font-size: 13px;
  }

  /* Elevated Sheet Card */
  .sheet {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .sheet.scroll {
    flex: 1;
    min-height: 0;
  }
  .sheet-scroll-body {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
  }

  /* Window Mode 2-Pane Split for Jobs */
  .jobs-split {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 290px 1fr;
    gap: 12px;
  }
  .jobs-pane {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }
  .pane-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
    flex-shrink: 0;
    gap: 8px;
  }
  .pane-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }

  /* Job Status Dots */
  .s-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
  }
  .s-dot.running {
    background: var(--run);
    animation: pulse-dot 1.8s ease-in-out infinite;
  }
  .s-dot.queued { background: var(--warn); }
  .s-dot.done { background: var(--faint); }
  .s-dot.failed, .s-dot.killed { background: var(--danger); }
  @keyframes pulse-dot {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
  }

  .status-pill {
    font-family: var(--mono);
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--pill);
    color: var(--ink-2);
    text-transform: lowercase;
  }
  .status-pill.running { background: var(--ok-bg); color: var(--ok); }
  .status-pill.queued { background: var(--warn-bg); color: var(--warn); }
  .status-pill.failed, .status-pill.killed { background: var(--danger-soft); color: var(--danger); }

  /* Job Row */
  .job-item {
    border-bottom: 1px solid var(--line);
    transition: background-color 120ms ease;
  }
  .job-item:last-child { border-bottom: none; }
  .job-row {
    width: 100%;
    border: none;
    background: transparent;
    padding: 10px 13px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: background-color 120ms ease;
  }
  .job-row.sel { background: var(--row-sel); }
  .job-row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .job-meta-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .job-id {
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink);
  }
  .job-tier {
    font-family: var(--mono);
    font-size: 10.5px;
    color: var(--muted);
    background: var(--pill);
    padding: 0.5px 5px;
    border-radius: 4px;
  }
  .job-dur {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .job-prompt {
    font-size: 12px;
    color: var(--ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .job-sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 10.5px;
    color: var(--muted);
    gap: 8px;
  }

  /* Inline Log Preview in Popover */
  .job-inline-log {
    padding: 0 13px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--sheet-sub);
    border-top: 1px solid var(--line);
  }
  .inline-log-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 8px;
    gap: 8px;
  }
  .log-pre {
    background: var(--log-bg);
    box-shadow: inset 0 0 0 1px var(--line);
    border-radius: 7px;
    padding: 10px 12px;
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.55;
    color: var(--ink-2);
    white-space: pre-wrap;
    word-break: break-word;
    overflow-y: auto;
    max-height: 180px;
  }
  .log-pane-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 16px;
    background: var(--log-bg);
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.6;
    color: var(--ink);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .log-detail-head {
    padding: 12px 16px;
    border-bottom: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }
  .log-detail-prompt {
    font-size: 13px;
    color: var(--ink);
    line-height: 1.45;
    max-height: 60px;
    overflow-y: auto;
  }
  .log-detail-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .meta-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
  }

  /* Empty State */
  .empty {
    padding: 40px 20px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--muted);
  }
  .empty-title {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--ink-2);
  }
  .empty-cmd {
    margin-top: 2px;
    font-family: var(--mono);
    font-size: 11.5px;
    padding: 5px 10px;
    border-radius: 6px;
    background: var(--pill);
    color: var(--ink-2);
  }

  /* Config Sheet (centered in window mode, full-bleed scrollbar) */
  .config-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    width: auto;
    max-width: none;
    margin: 0 -20px -20px;
    padding: 12px 20px 20px;
  }
  body.mode-popover .config-wrap {
    margin: 0 -14px -12px;
    padding: 4px 14px 12px;
  }
  .config-inner {
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
  }
  .config-inner.wide {
    max-width: 600px;
  }
  .config-sheet {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    overflow: visible;
  }
  .tier-sec { border-bottom: 1px solid var(--line); }
  .tier-sec:last-of-type { border-bottom: none; }
  .tier-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px 4px;
    gap: 8px;
  }
  .tier-bar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .tier-name {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    flex-shrink: 0;
  }
  .tier-note-inp {
    flex: 1;
    min-width: 80px;
    max-width: 300px;
    height: 22px;
    padding: 0 7px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--ink-2);
    font-size: 11.5px;
    outline: none;
    transition: background-color 140ms ease, box-shadow 140ms ease;
  }
  .tier-note-inp::placeholder { color: var(--faint); }
  .tier-note-inp:focus {
    background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--ring);
  }
  @media (hover: hover) and (pointer: fine) {
    .tier-note-inp:hover { background: var(--pill); }
  }

  .route-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 14px;
    gap: 8px;
    position: relative;
    transition: background-color 120ms ease;
  }
  .route-row:last-child { padding-bottom: 10px; }
  .route-left {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .idx {
    width: 14px;
    font-family: var(--mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    text-align: center;
    flex-shrink: 0;
  }

  .pill {
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    border: none;
    background: var(--pill);
    color: var(--ink);
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background-color 140ms ease, color 140ms ease, transform 160ms var(--ease-out);
  }
  .pill:active { transform: scale(0.97); }
  .pill.open {
    background: var(--sheet);
    box-shadow: inset 0 0 0 1px var(--ring);
  }
  .pill.chip {
    background: transparent;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 11px;
    padding: 0 6px;
  }
  .pill.chip.on {
    background: var(--sheet);
    box-shadow: inset 0 0 0 1px var(--line);
    color: var(--ink-2);
  }
  .dot {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: var(--ok);
    flex-shrink: 0;
  }
  .dot.missing { background: var(--warn); }

  .row-acts {
    display: flex;
    gap: 1px;
    opacity: 0;
    transition: opacity 140ms ease;
  }
  .route-row:focus-within .row-acts { opacity: 1; }
  .ic {
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 11px;
    transition: background-color 120ms ease, color 120ms ease, transform 160ms var(--ease-out);
  }
  .ic:active { transform: scale(0.94); }

  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-top: 1px solid var(--line);
    background: var(--sheet-foot);
    border-radius: 0 0 12px 12px;
    font-size: 12px;
    color: var(--ink-2);
    gap: 10px;
  }
  .foot-left { display: flex; align-items: center; gap: 14px; }
  .step {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .step button {
    width: 21px;
    height: 21px;
    border: none;
    box-shadow: inset 0 0 0 1px var(--line);
    border-radius: 5px;
    background: var(--sheet);
    font-family: var(--mono);
    line-height: 1;
    transition: background-color 120ms ease, transform 160ms var(--ease-out);
  }
  .step button:active { transform: scale(0.94); }

  /* Origin-aware Popover */
  .pop {
    position: absolute;
    top: calc(100% + 5px);
    left: 28px;
    z-index: 60;
    width: 312px;
    background: var(--sheet);
    border-radius: 10px;
    box-shadow: var(--shadow-pop);
    padding: 7px;
    transform-origin: top left;
    opacity: 1;
    transform: scale(1) translateY(0);
    transition: transform 160ms var(--ease-out), opacity 160ms var(--ease-out);
  }
  .pop.flip-up {
    top: auto;
    bottom: calc(100% + 5px);
    transform-origin: bottom left;
  }
  @starting-style {
    .pop { opacity: 0; transform: scale(0.96) translateY(-3px); }
    .pop.flip-up { opacity: 0; transform: scale(0.96) translateY(3px); }
  }
  .inp {
    width: 100%;
    height: 28px;
    padding: 0 8px;
    border: none;
    box-shadow: inset 0 0 0 1px var(--line);
    border-radius: 6px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 11.5px;
    outline: none;
    transition: box-shadow 140ms ease, background-color 140ms ease;
  }
  .inp:focus { box-shadow: inset 0 0 0 1px var(--ring); background: var(--sheet); }
  .pop-list {
    margin-top: 5px;
    max-height: 185px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .pop-item {
    width: 100%;
    border: none;
    border-radius: 6px;
    background: transparent;
    padding: 5.5px 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    text-align: left;
    font-size: 12px;
    transition: background-color 120ms ease, transform 160ms var(--ease-out);
  }
  .pop-item:active { transform: scale(0.985); }
  .pop-item.sel { background: var(--ink); color: var(--sheet); }
  .pop-custom {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
    display: grid;
    grid-template-columns: 1fr 1.2fr auto;
    gap: 4px;
  }

  .yaml-box {
    margin-top: 10px;
    background: var(--sheet);
    border-radius: 10px;
    box-shadow: var(--shadow-sheet);
    padding: 12px 14px;
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.6;
    white-space: pre;
    overflow: auto;
    color: var(--ink-2);
    opacity: 1;
    transform: translateY(0);
    transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out);
  }
  @starting-style {
    .yaml-box { opacity: 0; transform: translateY(-4px); }
  }

  /* Native-only Popover Micro Footer */
  .native-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 8px;
    padding: 2px 2px 0;
    flex-shrink: 0;
    font-size: 11.5px;
    color: var(--muted);
  }

  /* Daemon warning banner */
  .warn-bar {
    padding: 7px 12px;
    font-size: 11.5px;
    color: var(--warn);
    background: var(--warn-bg);
    border-bottom: 1px solid var(--line);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  /* Toast */
  .toast {
    position: fixed;
    bottom: 18px;
    left: 50%;
    z-index: 90;
    background: var(--ink);
    color: var(--sheet);
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    box-shadow: var(--shadow-toast);
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, 140%);
    transition: transform 400ms ease, opacity 320ms ease;
  }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }

  /* Stats Dashboard (full-bleed scrollbar, centered inner content) */
  .stats-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    width: auto;
    max-width: none;
    margin: 0 -20px -20px;
    padding: 2px 20px 20px;
  }
  body.mode-popover .stats-wrap {
    margin: 0 -14px -12px;
    padding: 2px 14px 12px;
  }
  .stats-inner {
    width: 100%;
    max-width: 880px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    flex-shrink: 0;
  }
  body.mode-popover .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .kpi-card {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .kpi-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--muted);
    letter-spacing: 0.01em;
  }
  .kpi-val {
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.025em;
    color: var(--ink);
    line-height: 1.2;
  }
  .kpi-sub {
    font-family: var(--mono);
    font-size: 10.5px;
    color: var(--muted);
  }
  .stats-card {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    overflow: hidden;
    flex-shrink: 0;
  }
  .stats-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 15px;
    border-bottom: 1px solid var(--line);
    gap: 8px;
  }
  .stats-card-title {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .stats-chart-box {
    padding: 14px 15px 10px;
  }
  .chart-svg {
    width: 100%;
    height: 128px;
    display: block;
    overflow: visible;
  }
  .chart-bar-hit { cursor: default; }
  .chart-bar-done { fill: var(--ink); transition: opacity 140ms ease; }
  .chart-bar-fail { fill: var(--danger); opacity: 0.85; }
  .chart-bar-bg { fill: var(--pill); }
  .chart-lbl {
    font-family: var(--mono);
    font-size: 9.5px;
    fill: var(--muted);
    text-anchor: middle;
  }
  .stats-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  .stats-table th {
    text-align: left;
    padding: 8px 15px;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--muted);
    border-bottom: 1px solid var(--line);
    background: var(--sheet-sub);
  }
  .stats-table th.num, .stats-table td.num {
    text-align: right;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
  }
  .stats-table td {
    padding: 9px 15px;
    border-bottom: 1px solid var(--line);
    color: var(--ink-2);
  }
  .stats-table tr:last-child td { border-bottom: none; }
  .route-name {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--ink);
    word-break: break-all;
  }
  .rate-cell {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .bar-track {
    width: 56px;
    height: 5px;
    border-radius: 999px;
    background: var(--pill);
    overflow: hidden;
    flex-shrink: 0;
  }
  .bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--ok);
  }
  .bar-fill.bad { background: var(--danger); }
  .bar-fill.ink { background: var(--ink); }
  .stats-split {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    flex-shrink: 0;
  }
  body.mode-popover .stats-split {
    grid-template-columns: 1fr;
  }
  .dist-list {
    padding: 10px 15px 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .dist-row {
    display: grid;
    grid-template-columns: 1fr 78px auto;
    align-items: center;
    gap: 10px;
    font-size: 12px;
  }
  .dist-label {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dist-val {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
    .stats-table tbody tr:hover td { background: var(--row-h); }
  }

  /* Config Sub-Tabs & CLI Shortlist (Magpie-inspired) */
  .config-sub-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    gap: 10px;
  }
  .cli-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .cli-card {
    background: var(--sheet);
    border-radius: 12px;
    box-shadow: var(--shadow-sheet);
    overflow: hidden;
  }
  .cli-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 11px 14px;
    gap: 10px;
  }
  .cli-head-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .cli-name {
    font-family: var(--mono);
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
  }
  .cli-kind {
    font-family: var(--mono);
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--pill);
    color: var(--muted);
  }
  .cli-meta {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
  }
  .cli-body {
    border-top: 1px solid var(--line);
    padding: 11px 14px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--sheet-sub);
  }
  .cli-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .cli-group-lbl {
    font-size: 10.5px;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .cli-group-sep {
    border-top: 1px solid var(--line);
    padding-top: 9px;
    margin-top: 2px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .m-chip {
    height: 25px;
    padding: 0 9px;
    border-radius: 6px;
    border: none;
    background: var(--sheet);
    box-shadow: inset 0 0 0 1px var(--line);
    color: var(--ink-2);
    font-family: var(--mono);
    font-size: 11px;
    transition: background-color 140ms ease, color 140ms ease, transform 160ms var(--ease-out);
  }
  .m-chip:active { transform: scale(0.97); }
  .m-chip.on {
    background: var(--ink);
    color: var(--sheet);
    box-shadow: none;
  }
  .cli-add-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .cli-foot-note {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--muted);
  }
  /* Quiet iOS/macOS style toggle switch */
  .sw {
    position: relative;
    width: 30px;
    height: 18px;
    border-radius: 999px;
    border: none;
    background: var(--pill-h);
    flex-shrink: 0;
    transition: background-color 160ms var(--ease-out);
  }
  .sw::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 999px;
    background: var(--sheet);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
    transition: transform 160ms var(--ease-out);
  }
  .sw.on { background: var(--ink); }
  .sw.on::after { transform: translateX(12px); }
  @media (hover: hover) and (pointer: fine) {
    .m-chip:hover { background: var(--pill); color: var(--ink); }
    .m-chip.on:hover { background: var(--ink); color: var(--sheet); opacity: 0.9; }
  }

  /* Agent Trace Timeline */
  .trace-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-family: var(--sans);
    white-space: normal;
  }
  .trace-status {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 11px;
    border-radius: 9px;
    background: var(--sheet-sub);
    box-shadow: inset 0 0 0 1px var(--line);
    font-size: 12px;
    color: var(--ink-2);
    min-width: 0;
  }
  .trace-pulse {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--ok);
    flex-shrink: 0;
    animation: tracePulse 1.6s ease-in-out infinite;
  }
  @keyframes tracePulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.86); }
  }
  .trace-status-route {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .trace-status-text {
    font-size: 12px;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .trace-section-lbl {
    font-size: 10.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 5px;
  }
  .trace-plan {
    border-radius: 9px;
    background: var(--sheet-sub);
    box-shadow: inset 0 0 0 1px var(--line);
    padding: 9px 11px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .trace-plan-item {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: 12px;
    color: var(--ink-2);
    line-height: 1.45;
  }
  .trace-plan-item.done { color: var(--muted); text-decoration: line-through; }
  .trace-steps {
    display: flex;
    flex-direction: column;
    border-radius: 9px;
    box-shadow: inset 0 0 0 1px var(--line);
    overflow: hidden;
    background: var(--sheet);
  }
  .trace-step {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 7px 11px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
    min-width: 0;
  }
  .trace-step:last-child { border-bottom: none; }
  .trace-step-icon {
    width: 12px;
    flex-shrink: 0;
    text-align: center;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
  }
  .trace-step-icon.ok { color: var(--ok); }
  .trace-step-icon.err { color: var(--danger); }
  .trace-step-icon.run { color: var(--ok); }
  .trace-step-title {
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--ink);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .trace-step-detail {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .trace-errors {
    border-radius: 9px;
    background: var(--danger-soft);
    padding: 8px 11px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--danger);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .trace-thought {
    border-left: 2px solid var(--line-strong);
    padding: 3px 0 3px 10px;
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--muted);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .trace-msg {
    margin: 0;
    padding: 10px 12px;
    border-radius: 9px;
    background: var(--sheet-sub);
    box-shadow: inset 0 0 0 1px var(--line);
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.58;
    color: var(--ink-2);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .trace-mini {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 10px 4px;
    border-bottom: 1px solid var(--line);
    background: var(--sheet-sub);
  }
  .trace-mini-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--mono);
    font-size: 10.5px;
    color: var(--muted);
    min-width: 0;
  }
  .trace-mini-row span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .trace-pulse { animation: none; }
  }

  /* Safe GFM Markdown body */
  .md-body {
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.65;
    color: var(--ink);
    white-space: normal;
    word-break: break-word;
  }
  .md-body.md-compact {
    font-size: 11.5px;
    line-height: 1.55;
  }
  .md-body > :first-child { margin-top: 0; }
  .md-body > :last-child { margin-bottom: 0; }
  .md-body p { margin: 0 0 10px; }
  .md-body h1, .md-body h2, .md-body h3, .md-body h4 {
    margin: 16px 0 8px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ink);
    letter-spacing: -0.01em;
  }
  .md-body h1 { font-size: 17px; padding-bottom: 4px; border-bottom: 1px solid var(--line); }
  .md-body h2 { font-size: 15px; }
  .md-body h3 { font-size: 13.5px; }
  .md-body h4 { font-size: 12.5px; color: var(--ink-2); }
  .md-body ul, .md-body ol { margin: 0 0 10px; padding-left: 20px; }
  .md-body li { margin: 3px 0; }
  .md-body li > p { margin-bottom: 4px; }
  .md-body blockquote {
    margin: 8px 0 10px;
    padding: 4px 12px;
    border-left: 3px solid var(--line-strong);
    color: var(--muted);
  }
  .md-body hr {
    border: none;
    border-top: 1px solid var(--line);
    margin: 14px 0;
  }
  .md-body strong { font-weight: 600; color: var(--ink); }
  .md-body a {
    color: var(--ink);
    text-decoration: underline;
    text-decoration-color: var(--line-strong);
    text-underline-offset: 2px;
  }
  .md-body a:hover { text-decoration-color: var(--ink); }
  .md-body code {
    font-family: var(--mono);
    font-size: 0.9em;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--pill);
    color: var(--ink);
    word-break: break-all;
  }
  .md-body pre {
    margin: 8px 0 12px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--sheet-sub);
    box-shadow: inset 0 0 0 1px var(--line);
    overflow-x: auto;
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.55;
    white-space: pre;
  }
  .md-body pre code {
    padding: 0;
    background: transparent;
    border-radius: 0;
    font-size: inherit;
    word-break: normal;
  }
  .md-body .md-table-wrap {
    margin: 8px 0 12px;
    overflow-x: auto;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .md-body table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    background: var(--sheet);
  }
  .md-body th, .md-body td {
    padding: 7px 10px;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .md-body th {
    font-weight: 600;
    font-size: 11px;
    color: var(--muted);
    background: var(--sheet-sub);
  }
  .md-body tbody tr:last-child td { border-bottom: none; }
  .md-body img {
    max-width: 100%;
    border-radius: 8px;
    border: 1px solid var(--line);
  }

  @media (hover: hover) and (pointer: fine) {
    .btn:hover { background: var(--pill); color: var(--ink); }
    .btn.primary:hover { background: var(--ink); color: var(--sheet); opacity: 0.88; }
    .btn.ghost:hover { background: var(--pill); color: var(--ink); }
    .btn.danger:hover { background: var(--danger-soft); color: var(--danger); }
    .job-row:hover { background: var(--row-h); }
    .job-row.sel:hover { background: var(--row-sel); }
    .route-row:hover { background: var(--row-h); }
    .route-row:hover .row-acts { opacity: 1; }
    .pill:hover { background: var(--pill-h); }
    .pill.chip:hover { background: var(--pill); color: var(--ink); }
    .ic:hover { background: var(--pill-h); color: var(--ink); }
    .ic.del:hover { color: var(--danger); background: var(--danger-soft); }
    .step button:hover { background: var(--pill); }
    .pop-item:hover { background: var(--pill); }
    .pop-item.sel:hover { background: var(--ink); }
  }

  @media (prefers-reduced-motion: reduce) {
    .s-dot.running { animation: none; }
    .btn:active, .pill:active, .seg button:active, .ic:active, .step button:active, .pop-item:active {
      transform: none;
    }
    .pop, .pop.flip-up, .yaml-box {
      transform: none !important;
      transition: opacity 150ms ease;
    }
    .toast {
      transform: translate(-50%, 0) !important;
      transition: opacity 200ms ease;
    }
  }
</style>
</head>
<body>
<div id="root" class="shell"><div style="padding:24px;color:#7C7C85;font-size:12.5px;">Loading crew-axi…</div></div>
<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script>
const params = new URLSearchParams(location.search);
const MODE = params.get("mode") === "window" ? "window" : "popover";
document.body.classList.add("mode-" + MODE);

const NATIVE = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.crewAxi);
const EFFORTS = ["", "low", "medium", "high"];
const TIMEOUTS = [300, 600, 900, 1800];

const I18N = {
  zh: {
    jobs: "任务",
    stats: "统计",
    config: "配置",
    routing: "路由",
    clis: "CLI 接入",
    save: "保存",
    saved: "已保存",
    saving: "保存中…",
    copy: "复制",
    copyLog: "复制日志",
    cancel: "取消",
    refresh: "刷新",
    openWindow: "独立窗口",
    sync: "同步",
    syncing: "同步中…",
    clear: "清空",
    add: "添加",
    addTier: "+ 档位",
    parallel: "并发",
    queue: "队列",
    noJobs: "暂无任务",
    noJobSel: "未选择任务",
    loadingLog: "加载日志…",
    waitingOut: "（等待输出…）",
    emptyOut: "（无输出）",
    totalJobs: "总任务",
    successRate: "成功率",
    asyncTime: "累计耗时",
    fallbacks: "自动兜底",
    dailyActivity: "每日趋势",
    routeHealth: "路由战绩",
    tiers: "档位分布",
    projects: "项目分布",
    route: "路由",
    calls: "次数",
    success: "成功率",
    avgTime: "均耗时",
    selected: "已选",
    available: "可选",
    allShown: "当前全部已发现模型均可在路由中选择",
    noCached: "暂无模型缓存，点击同步或在下方手动添加。",
    uninstalled: "未安装的内置 CLI",
    addCustomModel: "添加自定义模型名（如 grok-4.7）",
    manageClis: "管理 CLI →",
    enabledOnly: "仅已启用",
    showAll: "显示全部",
    searchPlaceholder: "搜索已启用 CLI 或模型…",
    noMatch: "无匹配模型",
    taskTagPlaceholder: "+ 适用任务标签（如：调研、查代码）",
    read: "只读",
    write: "写入",
    done: "完成",
    stop: "终止",
    med: "中位",
    max: "最长",
    routesCount: "条路由",
    jobsCount: "个任务",
    noActivity: "该时间范围内无记录",
    noAttempts: "暂无路由调用记录",
    all: "全部",
    mediumDefault: "medium (默认)",
    notifyOn: "通知：开",
    notifyMuted: "通知：静音",
    quit: "退出",
    trace: "轨迹",
    output: "输出",
    noTrace: "暂无轨迹事件（旧任务或尚未输出）",
    thinking: "思考中…",
    working: "执行中",
    plan: "计划",
    liveOutput: "实时输出",
  },
  en: {
    jobs: "Jobs",
    stats: "Stats",
    config: "Config",
    routing: "Routing",
    clis: "CLIs",
    save: "Save",
    saved: "Saved",
    saving: "Saving…",
    copy: "Copy",
    copyLog: "Copy log",
    cancel: "Cancel",
    refresh: "Refresh",
    openWindow: "Open Window",
    sync: "Sync",
    syncing: "Syncing…",
    clear: "Clear",
    add: "Add",
    addTier: "+ Tier",
    parallel: "parallel",
    queue: "Queue",
    noJobs: "No jobs yet",
    noJobSel: "No job selected",
    loadingLog: "Loading log…",
    waitingOut: "(Waiting for output…)",
    emptyOut: "(Empty output)",
    totalJobs: "Total Jobs",
    successRate: "Success Rate",
    asyncTime: "Async Time",
    fallbacks: "Fallbacks",
    dailyActivity: "Daily Activity",
    routeHealth: "Route Health",
    tiers: "Tiers",
    projects: "Projects",
    route: "Route",
    calls: "Calls",
    success: "Success",
    avgTime: "Avg Time",
    selected: "Selected",
    available: "Available",
    allShown: "All discovered models shown in Routing",
    noCached: "No models cached yet — click Sync or add one below.",
    uninstalled: "Uninstalled built-ins",
    addCustomModel: "Add custom model slug (e.g. grok-4.7)",
    manageClis: "Manage CLIs →",
    enabledOnly: "Enabled only",
    showAll: "Show all",
    searchPlaceholder: "Search enabled CLIs or models…",
    noMatch: "No matching models",
    taskTagPlaceholder: "+ Add task tag (e.g. research, lookup)",
    read: "read",
    write: "write",
    done: "done",
    stop: "stop",
    med: "med",
    max: "max",
    routesCount: "routes",
    jobsCount: "jobs",
    noActivity: "No activity in range",
    noAttempts: "No route attempts yet",
    all: "All",
    mediumDefault: "medium (default)",
    notifyOn: "Notify: On",
    notifyMuted: "Notify: Muted",
    quit: "Quit",
    trace: "Trace",
    output: "Output",
    noTrace: "No trace events yet",
    thinking: "Thinking…",
    working: "Working",
    plan: "Plan",
    liveOutput: "Live output",
  },
};

function getSavedLang() {
  try {
    return localStorage.getItem("crew-axi-lang") === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

const state = {
  lang: getSavedLang(),
  tab: "jobs", // "jobs" | "stats" | "config"
  loading: true,
  saving: false,
  dirty: false,
  showYaml: false,
  showAllAgents: false,
  openPop: null,
  q: "",
  muted: false,
  // Stats state
  statsRange: "all", // "7d" | "30d" | "all"
  statsData: null,
  hoverDay: null,
  // Config state (global only)
  configSub: "routing", // "routing" | "clis"
  probing: {},
  serverState: null,
  draft: null,
  // Jobs state
  daemonState: "running",
  counts: { running: 0, queued: 0, done: 0, failed: 0, killed: 0 },
  jobs: [],
  selectedJobId: null,
  jobLog: null, // { id, status, tier, mode, used_route, duration, prompt, attempts, output, trace }
  logView: "auto", // "auto" | "trace" | "output"
  loadingLog: false,
};

let pollTimer = null;
let lastJobsSig = "";
let lastLogSig = "";

function t(key) {
  return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
}

function toggleLang() {
  state.lang = state.lang === "zh" ? "en" : "zh";
  try { localStorage.setItem("crew-axi-lang", state.lang); } catch {}
  render();
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function postNative(payloadObj) {
  if (NATIVE) {
    window.webkit.messageHandlers.crewAxi.postMessage(payloadObj);
  }
}

function openWindow() {
  if (NATIVE) {
    postNative({ type: "openWindow" });
  } else {
    window.open("/?mode=window", "_blank", "noopener");
  }
}

function toggleMute() {
  state.muted = !state.muted;
  postNative({ type: "toggleMute" });
  render();
}

function quitApp() {
  postNative({ type: "quit" });
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__tt);
  window.__tt = setTimeout(() => el.classList.remove("show"), 2200);
}

function copyText(text, label) {
  if (!text) return;
  navigator.clipboard?.writeText(text).then(
    () => toast(label || "Copied"),
    () => toast("Copy failed")
  );
}

function parseRouteStr(raw) {
  const t = String(raw || "").trim();
  const qIdx = t.indexOf("?");
  const base = qIdx === -1 ? t : t.slice(0, qIdx).trim();
  const options = qIdx === -1 ? "" : t.slice(qIdx + 1).trim();
  const p = base.split(":").map(x => x.trim());
  return { agent: p[0] || "codex", model: p[1] || "", effort: p[2] || "", options };
}

function formatRouteObj(r) {
  let out = (r.agent || "codex").trim();
  if (r.model && r.model.trim()) {
    out += ":" + r.model.trim();
    if (r.effort && r.effort.trim()) out += ":" + r.effort.trim();
  } else if (r.effort && r.effort.trim()) {
    out += "::" + r.effort.trim();
  }
  if (r.options && r.options.trim()) out += "?" + r.options.trim().replace(/^\\?/, "");
  return out;
}

function configPayload() {
  const tiers = {};
  for (const [k, arr] of Object.entries(state.draft.tiers)) tiers[k] = arr.map(formatRouteObj);
  const tier_notes = {};
  for (const [k, v] of Object.entries(state.draft.tier_notes || {})) {
    const trimmed = String(v || "").trim();
    if (trimmed && tiers[k]) tier_notes[k] = trimmed;
  }
  return {
    scope: "global",
    group: state.draft.group,
    parallel: state.draft.parallel,
    default_timeout: state.draft.default_timeout,
    tiers,
    tier_notes,
    agents: state.draft.agents,
  };
}

function yamlText() {
  const p = configPayload();
  const lines = ["group: " + p.group, "parallel: " + p.parallel, "default_timeout: " + p.default_timeout, "tiers:"];
  for (const [tKey, rs] of Object.entries(p.tiers)) {
    lines.push("  " + tKey + ":");
    for (const r of rs) lines.push("    - " + r);
  }
  const notes = Object.entries(p.tier_notes || {});
  if (notes.length) {
    lines.push("tier_notes:");
    for (const [k, v] of notes) lines.push("  " + k + ": " + JSON.stringify(v));
  }
  const ag = Object.entries(p.agents || {});
  if (ag.length) {
    lines.push("agents:");
    for (const [k, v] of ag) lines.push("  " + k + ": " + v);
  }
  return lines.join("\\n");
}

function hydrateConfig(data) {
  state.serverState = data;
  const tiers = {};
  for (const [k, arr] of Object.entries(data.config.tiers || {})) tiers[k] = arr.map(parseRouteStr);
  state.draft = {
    group: data.config.group,
    parallel: data.config.parallel,
    default_timeout: data.config.default_timeout,
    tiers,
    tier_notes: { ...(data.config.tier_notes || {}) },
    agents: { ...(data.config.agents || {}) },
  };
  state.dirty = false;
}

async function fetchConfig() {
  const res = await fetch("/api/state");
  if (res.ok) hydrateConfig(await res.json());
}

async function fetchStats(range = state.statsRange) {
  try {
    const res = await fetch("/api/stats?range=" + encodeURIComponent(range));
    if (res.ok) {
      state.statsData = await res.json();
      state.hoverDay = null;
    }
  } catch {
    // ignore transient errors
  }
}

async function setStatsRange(range) {
  if (state.statsRange === range) return;
  state.statsRange = range;
  await fetchStats(range);
  render();
}

function fmtSec(sec) {
  if (!sec || sec <= 0) return "0s";
  if (sec < 60) return Math.round(sec) + "s";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return s === 0 ? m + "m" : m + "m " + s + "s";
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm === 0 ? h + "h" : h + "h " + rm + "m";
}

async function fetchJobs(refreshLog = false, fromPoll = false) {
  try {
    const res = await fetch("/api/jobs");
    if (!res.ok) return false;
    const data = await res.json();
    const nextSig = JSON.stringify({
      daemonState: data.daemonState,
      counts: data.counts,
      jobs: data.jobs,
    });
    const jobsChanged = nextSig !== lastJobsSig;
    lastJobsSig = nextSig;

    state.daemonState = data.daemonState;
    state.counts = data.counts || state.counts;
    state.jobs = data.jobs || [];

    let logChanged = false;
    if (MODE === "window" && !state.selectedJobId && state.jobs.length > 0) {
      state.selectedJobId = state.jobs[0].id;
      logChanged = await fetchJobLog(state.selectedJobId, false, fromPoll);
    } else if (state.selectedJobId && !state.jobs.some(j => j.id === state.selectedJobId)) {
      state.selectedJobId = null;
      state.jobLog = null;
      lastLogSig = "";
      logChanged = true;
    } else if (refreshLog && state.selectedJobId) {
      logChanged = await fetchJobLog(state.selectedJobId, false, fromPoll);
    }
    return jobsChanged || logChanged;
  } catch {
    // ignore transient poll errors
    return false;
  }
}

async function fetchJobLog(id, showLoading = true, fromPoll = false) {
  if (!id) return false;
  if (showLoading) { state.loadingLog = true; render(); }
  try {
    const res = await fetch("/api/jobs/" + encodeURIComponent(id) + "/log");
    if (res.ok) {
      const data = await res.json();
      if (state.selectedJobId === id) {
        const nextLogSig = JSON.stringify(data);
        if (fromPoll && nextLogSig === lastLogSig) {
          return false;
        }
        lastLogSig = nextLogSig;
        state.jobLog = data;
        if (!fromPoll) {
          state.loadingLog = false;
          render();
        }
        return true;
      }
    }
    return false;
  } finally {
    if (state.loadingLog) {
      state.loadingLog = false;
      render();
    }
  }
}

async function selectJob(id) {
  if (MODE === "popover" && state.selectedJobId === id) {
    state.selectedJobId = null;
    state.jobLog = null;
    lastLogSig = "";
    render();
    return;
  }
  state.selectedJobId = id;
  state.jobLog = null;
  state.logView = "auto";
  lastLogSig = "";
  await fetchJobLog(id, true, false);
}

function setLogView(v) {
  state.logView = v;
  render();
}

function effectiveLogView(selJob, log) {
  if (state.logView !== "auto") return state.logView;
  const active = selJob && (selJob.status === "running" || selJob.status === "queued");
  if (active && log?.trace?.eventCount > 0) return "trace";
  return "output";
}

function traceStepIcon(status) {
  const s = String(status || "").toLowerCase();
  if (s === "completed" || s === "done" || s === "succeeded") {
    return '<span class="trace-step-icon ok">✓</span>';
  }
  if (s === "failed" || s === "error" || s === "cancelled") {
    return '<span class="trace-step-icon err">✕</span>';
  }
  return '<span class="trace-step-icon run"><i class="trace-pulse" style="display:inline-block;width:6px;height:6px;vertical-align:middle;"></i></span>';
}

function renderTraceBody(trace, active) {
  if (!trace || !trace.eventCount) {
    return '<div class="empty" style="margin:auto;"><div class="empty-title">' + esc(t("noTrace")) + '</div></div>';
  }
  const steps = trace.steps || [];
  const plan = trace.plan || [];
  const errors = trace.errors || [];
  const runningStep = [...steps].reverse().find(st => {
    const s = String(st.status || "").toLowerCase();
    return s !== "completed" && s !== "done" && s !== "failed" && s !== "error" && s !== "cancelled";
  });
  const parts = [];

  if (active) {
    const statusTxt = runningStep
      ? runningStep.title
      : (trace.thought ? t("thinking") : t("working"));
    parts.push(
      '<div class="trace-status">' +
        '<i class="trace-pulse"></i>' +
        '<span class="trace-status-text">' + esc(statusTxt) + '</span>' +
        (trace.currentRoute ? '<span class="trace-status-route">' + esc(trace.currentRoute) + '</span>' : "") +
      '</div>',
    );
  }

  if (plan.length > 0) {
    parts.push(
      '<div>' +
        '<div class="trace-section-lbl">' + esc(t("plan")) + '</div>' +
        '<div class="trace-plan">' +
          plan.map(p => {
            const done = String(p.status || "").toLowerCase() === "completed";
            return '<div class="trace-plan-item ' + (done ? "done" : "") + '">' +
              '<span>' + (done ? "✓" : "○") + '</span>' +
              '<span>' + esc(p.content) + '</span>' +
            '</div>';
          }).join("") +
        '</div>' +
      '</div>',
    );
  }

  if (steps.length > 0) {
    parts.push(
      '<div class="trace-steps">' +
        steps.map(st =>
          '<div class="trace-step">' +
            traceStepIcon(st.status) +
            '<span class="trace-step-title">' + esc(st.title) + '</span>' +
            (st.detail ? '<span class="trace-step-detail">' + esc(st.detail) + '</span>' : "") +
          '</div>',
        ).join("") +
      '</div>',
    );
  }

  if (errors.length > 0) {
    parts.push('<div class="trace-errors">' + errors.map(e => esc(e)).join("\\n") + '</div>');
  }

  if (active && trace.thought) {
    parts.push('<div class="trace-thought">' + esc(trace.thought) + '</div>');
  }

  if (trace.message && trace.message.trim()) {
    parts.push(
      '<div>' +
        '<div class="trace-section-lbl">' + esc(t("liveOutput")) + '</div>' +
        (trace.messageHtml
          ? '<div class="trace-msg md-body">' + trace.messageHtml + '</div>'
          : '<pre class="trace-msg">' + esc(trace.message) + '</pre>') +
      '</div>',
    );
  }

  if (parts.length === 0) {
    return '<div class="empty" style="margin:auto;"><div class="empty-title">' + esc(t("noTrace")) + '</div></div>';
  }
  return parts.join("");
}

async function cancelJob(id, ev) {
  ev?.stopPropagation();
  try {
    const res = await fetch("/api/jobs/" + encodeURIComponent(id) + "/cancel", { method: "POST" });
    if (!res.ok) { toast("Cancel failed"); return; }
    const data = await res.json();
    if (data.jobs) {
      state.daemonState = data.jobs.daemonState;
      state.counts = data.jobs.counts;
      state.jobs = data.jobs.jobs;
    }
    if (state.selectedJobId === id) {
      await fetchJobLog(id, false);
    }
    toast("Cancelled " + id);
    render();
  } catch (e) {
    toast("Cancel error: " + e.message);
  }
}

async function saveConfig() {
  if (state.saving || !state.draft) return;
  state.saving = true;
  render();
  try {
    const res = await fetch("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(configPayload()),
    });
    const data = await res.json();
    if (!res.ok) { toast(data.error || "Save failed"); state.saving = false; render(); return; }
    hydrateConfig(data.state);
    state.saving = false;
    toast(
      (state.lang === "zh" ? "已保存" : "Saved") +
        (data.pueueSynced ? (state.lang === "zh" ? " · 队列已同步" : " · pueue synced") : "") +
        (data.skillSynced ? (state.lang === "zh" ? " · 规则已同步" : " · skill synced") : ""),
    );
    render();
  } catch (e) {
    state.saving = false;
    toast("Save error: " + e.message);
    render();
  }
}

function switchTab(tab) {
  state.tab = tab;
  state.openPop = null;
  if (tab === "jobs") {
    void fetchJobs(true).then(() => render());
  } else if (tab === "stats") {
    void fetchStats(state.statsRange).then(() => render());
  }
  render();
  updatePolling();
}

function updatePolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (document.hidden || state.tab !== "jobs") return;
  pollTimer = setInterval(async () => {
    if (document.hidden || state.tab !== "jobs") return;
    const changed = await fetchJobs(true, true);
    if (changed) render();
  }, 2000);
}

document.addEventListener("visibilitychange", () => {
  updatePolling();
  if (!document.hidden && state.tab === "jobs") {
    void fetchJobs(true).then(() => render());
  }
});

// Config mutation helpers
function isInstalled(name) {
  const a = (state.serverState?.agents || []).find(x => x.name === name);
  return a ? a.installed : false;
}

function openPop(tier, idx, ev) {
  ev.stopPropagation();
  const same = state.openPop && state.openPop.tier === tier && state.openPop.idx === idx;
  if (same) { state.openPop = null; }
  else {
    const rect = ev.currentTarget?.getBoundingClientRect?.();
    state.openPop = { tier, idx, flipUp: Boolean(rect && window.innerHeight - rect.bottom < 290) };
  }
  state.q = "";
  render();
  if (!same) setTimeout(() => document.getElementById("pop-q")?.focus(), 0);
}

function pick(tier, idx, agent, model) {
  state.draft.tiers[tier][idx].agent = agent;
  state.draft.tiers[tier][idx].model = model;
  state.openPop = null;
  state.dirty = true;
  render();
}

function setCustom(tier, idx) {
  const a = document.getElementById("ca")?.value.trim();
  const m = document.getElementById("cm")?.value.trim() || "";
  if (a) pick(tier, idx, a, m);
}

function cycleEffort(tier, idx, ev) {
  ev.stopPropagation();
  const route = state.draft.tiers[tier][idx];
  const agentObj = (state.serverState?.agents || []).find(a => a.name === route.agent);
  const modelEfforts = agentObj?.effortsByModel?.[route.model];
  const list = ["", ...(modelEfforts && modelEfforts.length > 0 ? modelEfforts : ["low", "medium", "high"])];
  const cur = route.effort || "";
  const curIdx = list.indexOf(cur);
  route.effort = list[(curIdx + 1) % list.length];
  state.dirty = true;
  render();
}

function toggleOpt(tier, idx, ev) {
  ev.stopPropagation();
  const r = state.draft.tiers[tier][idx];
  if (!r.options) { r.options = "fast=true"; state.dirty = true; render(); return; }
  const next = prompt("Options (清空则移除):", r.options);
  if (next === null) return;
  r.options = next.trim();
  state.dirty = true;
  render();
}

function move(tier, idx, d) {
  const arr = state.draft.tiers[tier];
  const n = idx + d;
  if (n < 0 || n >= arr.length) return;
  [arr[idx], arr[n]] = [arr[n], arr[idx]];
  state.dirty = true;
  render();
}

function delRoute(tier, idx) {
  const arr = state.draft.tiers[tier];
  if (arr.length <= 1) { toast("至少保留 1 条路由"); return; }
  arr.splice(idx, 1);
  state.dirty = true;
  render();
}

function addRoute(tier) {
  const first = (state.serverState?.agents || []).find(a => a.installed);
  state.draft.tiers[tier].push({ agent: first?.name || "codex", model: first?.models?.[0] || "", effort: "", options: "" });
  state.openPop = { tier, idx: state.draft.tiers[tier].length - 1, flipUp: false };
  state.q = "";
  state.dirty = true;
  render();
  setTimeout(() => document.getElementById("pop-q")?.focus(), 0);
}

function addTier() {
  const n = prompt("新 Tier 名称（如 review）:");
  if (!n || !n.trim()) return;
  const k = n.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!k || state.draft.tiers[k]) return;
  const first = (state.serverState?.agents || []).find(a => a.installed);
  state.draft.tiers[k] = [{ agent: first?.name || "codex", model: first?.models?.[0] || "", effort: "", options: "" }];
  state.dirty = true;
  render();
}

function cycleTimeout() {
  const idx = TIMEOUTS.indexOf(state.draft.default_timeout);
  state.draft.default_timeout = TIMEOUTS[(idx + 1) % TIMEOUTS.length];
  state.dirty = true;
  render();
}

function renderHeader() {
  const running = state.counts.running || 0;
  return \`
  <header class="head">
    <div class="head-left">
      <div class="brand"><span class="brand-mark">c</span><span>crew-axi</span></div>
      <div class="seg" role="tablist">
        <button role="tab" aria-selected="\${state.tab === "jobs"}" class="\${state.tab === "jobs" ? "active" : ""}" onclick="switchTab('jobs')">
          \${t("jobs")}\${running > 0 ? '<span class="seg-badge">' + running + '</span>' : ""}
        </button>
        <button role="tab" aria-selected="\${state.tab === "stats"}" class="\${state.tab === "stats" ? "active" : ""}" onclick="switchTab('stats')">
          \${t("stats")}
        </button>
        <button role="tab" aria-selected="\${state.tab === "config"}" class="\${state.tab === "config" ? "active" : ""}" onclick="switchTab('config')">
          \${t("config")}
        </button>
      </div>
    </div>
    <div class="head-right">
      \${state.tab === "config"
        ? '<button class="btn ' + (state.dirty ? "primary" : "") + '" onclick="saveConfig()">' + (state.saving ? t("saving") : (state.dirty ? t("save") : t("saved"))) + '</button>'
        : state.tab === "stats"
          ? '<div class="seg">' +
              '<button class="' + (state.statsRange === "7d" ? "active" : "") + '" onclick="setStatsRange(\\'7d\\')">7D</button>' +
              '<button class="' + (state.statsRange === "30d" ? "active" : "") + '" onclick="setStatsRange(\\'30d\\')">30D</button>' +
              '<button class="' + (state.statsRange === "all" ? "active" : "") + '" onclick="setStatsRange(\\'all\\')">' + t("all") + '</button>' +
            '</div>'
          : '<button class="btn ghost" style="font-size:11.5px;" onclick="fetchJobs(true).then(render)" title="' + t("refresh") + '">↻</button>'}
      <button class="btn ghost mono" style="height:25px;font-size:11px;padding:0 6px;" onclick="toggleLang()" title="Switch language">\${state.lang === "zh" ? "EN" : "中"}</button>
      \${MODE === "popover"
        ? '<button class="btn icon" onclick="openWindow()" title="' + t("openWindow") + '" aria-label="' + t("openWindow") + '">⤢</button>'
        : ""}
    </div>
  </header>\`;
}

function renderJobRow(j, inlineMode) {
  const sel = state.selectedJobId === j.id;
  const active = j.status === "running" || j.status === "queued";
  const log = sel && state.jobLog?.id === j.id ? state.jobLog : null;
  const outputText = log
    ? (log.output && log.output.trim() ? log.output : (active ? "(Waiting for output…)" : "(Empty output)"))
    : (state.loadingLog && sel ? "Loading log…" : "");

  return \`
  <div class="job-item">
    <button class="job-row \${sel ? "sel" : ""}" onclick="selectJob('\${esc(j.id)}')">
      <div class="job-row-top">
        <div class="job-meta-left">
          <i class="s-dot \${esc(j.status)}"></i>
          <span class="job-id">\${esc(j.id)}</span>
          <span class="job-tier">\${esc(j.tier)}</span>
        </div>
        <span class="job-dur">\${esc(j.duration)}</span>
      </div>
      <div class="job-prompt">\${esc(j.promptPreview || j.prompt)}</div>
      <div class="job-sub">
        <span>\${esc(j.used_route || j.status)}</span>
        \${active ? '<span style="color:var(--ok);">' + esc(j.status) + '</span>' : '<span>' + esc(j.status) + '</span>'}
      </div>
    </button>
    \${inlineMode && sel ? \`
      <div class="job-inline-log">
        <div class="inline-log-bar">
          <span class="mono" style="font-size:10.5px;color:var(--muted);">\${esc(j.used_route || j.mode)}</span>
          <div style="display:flex;gap:5px;">
            <button class="btn ghost" style="height:23px;font-size:11px;" onclick="copyText(state.jobLog?.output || '', 'Log copied')">Copy</button>
            \${active ? '<button class="btn danger" style="height:23px;font-size:11px;padding:0 8px;" onclick="cancelJob(\\'' + esc(j.id) + '\\', event)">Cancel</button>' : ""}
            <button class="btn ghost" style="height:23px;font-size:11px;" onclick="openWindow()">⤢</button>
          </div>
        </div>
        \${active && log?.trace?.steps?.length > 0 ? \`
          <div class="trace-mini">
            \${log.trace.steps.slice(-4).map(st =>
              '<div class="trace-mini-row">' +
                traceStepIcon(st.status) +
                '<span>' + esc(st.title) + (st.detail ? ' · ' + esc(st.detail) : '') + '</span>' +
              '</div>'
            ).join("")}
          </div>
        \` : ""}
        \${log?.outputHtml
          ? '<div id="inline-log-pre" class="log-pre md-body md-compact">' + log.outputHtml + '</div>'
          : '<pre id="inline-log-pre" class="log-pre">' + esc(outputText) + '</pre>'}
      </div>
    \` : ""}
  </div>\`;
}

function renderJobsPopover() {
  const visible = state.jobs.slice(0, 12);
  return \`
  <div class="sheet scroll">
    \${state.daemonState === "unreachable"
      ? '<div class="warn-bar"><span>pueued unreachable</span><span class="mono">brew services start pueue</span></div>'
      : ""}
    <div id="jobs-list-scroll" class="sheet-scroll-body">
      \${visible.length === 0
        ? '<div class="empty"><div class="empty-title">No jobs yet</div><div class="empty-cmd">crew-axi spawn --tier low "…"</div></div>'
        : visible.map(j => renderJobRow(j, true)).join("")}
    </div>
  </div>\`;
}

function renderJobsWindow() {
  const selJob = state.jobs.find(j => j.id === state.selectedJobId);
  const log = selJob && state.jobLog?.id === selJob.id ? state.jobLog : null;
  const active = selJob && (selJob.status === "running" || selJob.status === "queued");
  const trace = log?.trace || null;
  const traceCount = trace?.steps?.length || 0;
  const view = selJob ? effectiveLogView(selJob, log) : "output";
  const out = log
    ? (log.output && log.output.trim() ? log.output : (active ? t("waitingOut") : t("emptyOut")))
    : (state.loadingLog ? t("loadingLog") : t("noJobSel"));

  return \`
  <div class="jobs-split">
    <div class="jobs-pane">
      <div class="pane-head">
        <span class="pane-title">\${t("queue")} (\${state.jobs.length})</span>
        <span class="mono" style="font-size:10.5px;color:var(--muted);">
          \${state.counts.running}r · \${state.counts.queued}q
        </span>
      </div>
      \${state.daemonState === "unreachable"
        ? '<div class="warn-bar"><span>pueued down</span></div>'
        : ""}
      <div id="jobs-list-scroll" class="sheet-scroll-body">
        \${state.jobs.length === 0
          ? '<div class="empty"><div class="empty-title">' + t("noJobs") + '</div></div>'
          : state.jobs.map(j => renderJobRow(j, false)).join("")}
      </div>
    </div>

    <div class="jobs-pane">
      \${selJob ? \`
        <div class="log-detail-head">
          <div class="log-detail-meta">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="mono" style="font-size:13px;font-weight:600;">\${esc(selJob.id)}</span>
              <span class="status-pill \${esc(selJob.status)}">\${esc(selJob.status)}</span>
              <span class="job-tier">\${esc(selJob.tier)}</span>
              <span class="mono" style="font-size:11px;color:var(--muted);">\${esc(selJob.duration)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <div class="seg" role="tablist">
                <button role="tab" aria-selected="\${view === "output"}" class="\${view === "output" ? "active" : ""}" onclick="setLogView('output')">\${t("output")}</button>
                <button role="tab" aria-selected="\${view === "trace"}" class="\${view === "trace" ? "active" : ""}" onclick="setLogView('trace')">\${t("trace")}\${traceCount > 0 ? '<span class="seg-badge">' + traceCount + '</span>' : ""}</button>
              </div>
              <button class="btn" style="height:25px;font-size:11.5px;" onclick="copyText(state.jobLog?.output || '', 'Log copied')">\${t("copyLog")}</button>
              \${active ? '<button class="btn danger" style="height:25px;font-size:11.5px;" onclick="cancelJob(\\'' + esc(selJob.id) + '\\', event)">' + t("cancel") + '</button>' : ""}
            </div>
          </div>
          <div class="log-detail-prompt">\${esc(selJob.prompt)}</div>
          <div class="meta-pills">
            \${selJob.used_route ? '<span>route: ' + esc(selJob.used_route) + '</span>' : ""}
            <span>mode: \${esc(selJob.mode)}</span>
            \${selJob.attempts > 1 ? '<span>attempts: ' + selJob.attempts + '</span>' : ""}
          </div>
        </div>
        \${view === "trace"
          ? '<div id="log-pane-body" class="log-pane-body trace-wrap">' + renderTraceBody(trace, active) + '</div>'
          : (log?.outputHtml
              ? '<div id="log-pane-body" class="log-pane-body md-body">' + log.outputHtml + '</div>'
              : '<pre id="log-pane-body" class="log-pane-body">' + esc(out) + '</pre>')}
      \` : '<div class="empty" style="margin:auto;"><div class="empty-title">' + t("noJobSel") + '</div><div class="empty-cmd">crew-axi spawn --tier low "…"</div></div>'}
    </div>
  </div>\`;
}

async function saveCatalog(patch) {
  if (!state.serverState) return;
  const cur = state.serverState.catalog || {
    enabledAgents: [],
    selectedModels: {},
    customModels: {},
  };
  const next = {
    enabledAgents: patch.enabledAgents ?? cur.enabledAgents,
    selectedModels: patch.selectedModels ?? cur.selectedModels,
    customModels: patch.customModels ?? cur.customModels,
  };
  try {
    const res = await fetch("/api/catalog", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    if (!res.ok) {
      toast("Failed to update CLI catalog");
      return;
    }
    const data = await res.json();
    state.serverState.catalog = data.catalog;
    state.serverState.agents = data.agents;
    render();
  } catch (e) {
    toast("Catalog error: " + e.message);
  }
}

async function toggleAgentEnabled(name) {
  const cur = state.serverState?.catalog?.enabledAgents || [];
  const next = cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name];
  await saveCatalog({ enabledAgents: next });
}

async function toggleModelSelected(agentName, modelId) {
  const curMap = { ...(state.serverState?.catalog?.selectedModels || {}) };
  const list = [...(curMap[agentName] || [])];
  const idx = list.indexOf(modelId);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(modelId);
  if (list.length > 0) curMap[agentName] = list;
  else delete curMap[agentName];
  await saveCatalog({ selectedModels: curMap });
}

async function clearModelSelection(agentName) {
  const curMap = { ...(state.serverState?.catalog?.selectedModels || {}) };
  delete curMap[agentName];
  await saveCatalog({ selectedModels: curMap });
}

async function addCustomModel(agentName) {
  const inp = document.getElementById("add-m-" + agentName);
  const val = inp?.value?.trim();
  if (!val) return;
  const customMap = { ...(state.serverState?.catalog?.customModels || {}) };
  const customList = [...(customMap[agentName] || [])];
  if (!customList.includes(val)) customList.push(val);
  customMap[agentName] = customList;

  const selMap = { ...(state.serverState?.catalog?.selectedModels || {}) };
  if (selMap[agentName] && selMap[agentName].length > 0) {
    if (!selMap[agentName].includes(val)) selMap[agentName] = [...selMap[agentName], val];
  }
  await saveCatalog({ customModels: customMap, selectedModels: selMap });
  toast("Added " + val);
}

async function syncAgentModels(agentName) {
  if (state.probing[agentName]) return;
  state.probing[agentName] = true;
  render();
  try {
    const res = await fetch("/api/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent: agentName }),
    });
    const data = await res.json();
    if (data.agents && state.serverState) {
      state.serverState.agents = data.agents;
    }
    toast(data.probe?.detail || ("Synced " + agentName));
  } catch (e) {
    toast("Sync failed: " + e.message);
  } finally {
    delete state.probing[agentName];
    render();
  }
}

function renderPop(tier, idx, r) {
  const allAgents = state.serverState?.agents || [];
  const agents = allAgents.filter(a => a.enabled || state.showAllAgents);
  const q = state.q.trim().toLowerCase();
  const items = [];
  for (const a of agents) {
    const list = (a.pickerModels && a.pickerModels.length > 0) ? a.pickerModels : a.models;
    for (const m of list) {
      if (!q || (a.name + "/" + m).toLowerCase().includes(q)) {
        items.push({ agent: a.name, model: m, installed: a.installed });
      }
    }
    if (!q || (a.name + "/default").toLowerCase().includes(q)) {
      items.push({ agent: a.name, model: "", installed: a.installed });
    }
  }
  return \`
  <div class="pop \${state.openPop?.flipUp ? "flip-up" : ""}" onclick="event.stopPropagation()">
    <input id="pop-q" class="inp" placeholder="\${t("searchPlaceholder")}" value="\${esc(state.q)}"
      oninput="state.q=this.value;render();setTimeout(()=>{const e=document.getElementById('pop-q');if(e){e.focus();e.setSelectionRange(e.value.length,e.value.length);}},0)" />
    <div class="pop-list">
      \${items.map(it => {
        const sel = it.agent === r.agent && it.model === r.model;
        return \`
        <button class="pop-item \${sel ? "sel" : ""}" onclick="pick('\${esc(tier)}',\${idx},'\${esc(it.agent)}','\${esc(it.model)}')">
          <span class="mono" style="display:flex;align-items:center;gap:6px;font-size:11.5px;">
            <i class="dot \${it.installed ? "" : "missing"}" style="\${sel ? "background:currentColor;" : ""}"></i>
            \${esc(it.agent)}<span style="opacity:.4;">/</span>\${esc(it.model || "default")}
          </span>
        </button>\`;
      }).join("")}
      \${items.length === 0 ? '<div style="padding:10px;text-align:center;color:var(--muted);font-size:11.5px;">' + t("noMatch") + '</div>' : ""}
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:5px;padding:0 2px;">
      <button class="btn ghost" style="height:20px;font-size:10.5px;padding:0 4px;" onclick="state.openPop=null;state.configSub='clis';render()">\${t("manageClis")}</button>
      <button class="btn ghost" style="height:20px;font-size:10.5px;padding:0 4px;" onclick="state.showAllAgents=!state.showAllAgents;render()">\${state.showAllAgents ? t("enabledOnly") : t("showAll")}</button>
    </div>
    <div class="pop-custom">
      <input id="ca" class="inp" value="\${esc(r.agent)}" placeholder="agent" />
      <input id="cm" class="inp" value="\${esc(r.model)}" placeholder="model" />
      <button class="btn primary" style="height:28px;" onclick="setCustom('\${esc(tier)}',\${idx})">Set</button>
    </div>
  </div>\`;
}

function renderClisSubView() {
  const agents = state.serverState?.agents || [];
  const installed = agents.filter(a => a.installed);
  const missing = agents.filter(a => !a.installed);

  return \`
  <div class="cli-list">
    \${installed.map(a => {
      const selCount = (a.selectedModels || []).length;
      const totalCount = (a.models || []).length;
      const countText = selCount > 0 ? selCount + " selected / " + totalCount : totalCount + " models";
      return \`
      <div class="cli-card">
        <div class="cli-head">
          <div class="cli-head-left">
            <button class="sw \${a.enabled ? "on" : ""}" role="switch" aria-checked="\${a.enabled}" aria-label="Toggle \${esc(a.name)}" onclick="toggleAgentEnabled('\${esc(a.name)}')"></button>
            <span class="cli-name">\${esc(a.name)}</span>
            <span class="cli-kind">\${esc(a.kind)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="cli-meta">\${countText}</span>
            <button class="btn" style="height:24px;font-size:11px;padding:0 9px;" onclick="syncAgentModels('\${esc(a.name)}')">\${state.probing[a.name] ? t("syncing") : t("sync")}</button>
          </div>
        </div>
        \${a.enabled ? (() => {
          const selSet = new Set(a.selectedModels || []);
          const selectedList = (a.selectedModels || []).filter(m => a.models.includes(m));
          const unselectedList = a.models.filter(m => !selSet.has(m));
          const renderChip = (m, isOn) => {
            const eff = a.effortsByModel?.[m];
            const titleAttr = eff && eff.length > 0 ? ' title="efforts: ' + esc(eff.join(", ")) + '"' : '';
            return '<button class="m-chip ' + (isOn ? "on" : "") + '"' + titleAttr + ' onclick="toggleModelSelected(\\'' + esc(a.name) + '\\', \\'' + esc(m) + '\\')">' + esc(m) + '</button>';
          };
          return \`
          <div class="cli-body">
            \${totalCount > 0 ? (selCount > 0 ? \`
              <div class="cli-group-lbl">
                <span>\${t("selected")} (\${selectedList.length})</span>
                <button class="btn ghost" style="height:20px;font-size:11px;padding:0 4px;" onclick="clearModelSelection('\${esc(a.name)}')">\${t("clear")}</button>
              </div>
              <div class="cli-chips">\${selectedList.map(m => renderChip(m, true)).join("")}</div>
              \${unselectedList.length > 0 ? \`
                <div class="cli-group-sep">
                  <div class="cli-group-lbl"><span>\${t("available")} (\${unselectedList.length})</span></div>
                  <div class="cli-chips">\${unselectedList.map(m => renderChip(m, false)).join("")}</div>
                </div>
              \` : ""}
            \` : \`
              <div class="cli-group-lbl"><span>\${t("allShown")}</span></div>
              <div class="cli-chips">\${a.models.map(m => renderChip(m, false)).join("")}</div>
            \`) : '<div class="mono" style="font-size:11px;color:var(--muted);">' + t("noCached") + '</div>'}
            <div class="cli-add-row">
              <input id="add-m-\${esc(a.name)}" class="inp" style="height:26px;font-size:11.5px;" placeholder="\${t("addCustomModel")}" onkeydown="if(event.key==='Enter'){addCustomModel('\${esc(a.name)}')}" />
              <button class="btn" style="height:26px;font-size:11.5px;" onclick="addCustomModel('\${esc(a.name)}')">\${t("add")}</button>
            </div>
          </div>\`;
        })() : ""}
      </div>\`;
    }).join("")}

    \${missing.length > 0 ? \`
      <details style="margin-top:4px;padding:0 4px;">
        <summary class="mono" style="font-size:11px;color:var(--muted);cursor:pointer;">\${t("uninstalled")} (\${missing.length})</summary>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px;">
          \${missing.map(a => '<span class="cli-kind">' + esc(a.name) + '</span>').join("")}
        </div>
      </details>
    \` : ""}
  </div>\`;
}

function renderConfigTab() {
  if (!state.draft) return '<div class="empty">Loading config…</div>';
  const enabledCount = (state.serverState?.agents || []).filter(a => a.installed && a.enabled).length;
  const subBar = \`
  <div class="config-sub-bar">
    <div class="seg">
      <button class="\${state.configSub === "routing" ? "active" : ""}" onclick="state.configSub='routing';state.openPop=null;render()">\${t("routing")}</button>
      <button class="\${state.configSub === "clis" ? "active" : ""}" onclick="state.configSub='clis';state.openPop=null;render()">\${t("clis")} (\${enabledCount})</button>
    </div>
  </div>\`;

  if (state.configSub === "clis") {
    return \`<div id="config-scroll" class="config-wrap"><div class="config-inner wide">\${subBar}\${renderClisSubView()}</div></div>\`;
  }

  const tiers = Object.entries(state.draft.tiers);
  return \`
  <div id="config-scroll" class="config-wrap">
    <div class="config-inner">
    \${subBar}
    <div class="config-sheet">
      \${tiers.map(([tier, routes]) => \`
        <div class="tier-sec">
          <div class="tier-bar">
            <div class="tier-bar-left">
              <span class="tier-name">\${esc(tier)}</span>
              <input class="tier-note-inp" value="\${esc(state.draft.tier_notes?.[tier] || "")}" placeholder="\${t("taskTagPlaceholder")}"
                oninput="state.draft.tier_notes=state.draft.tier_notes||{};state.draft.tier_notes['\${esc(tier)}']=this.value;if(!state.dirty){state.dirty=true;const btn=document.querySelector('.head-right .btn');if(btn){btn.classList.add('primary');btn.textContent=t('save');}}" />
            </div>
            <button class="btn ghost" style="height:22px;padding:0 6px;font-size:12px;" onclick="addRoute('\${esc(tier)}')">+</button>
          </div>
          \${routes.map((r, i) => {
            const open = state.openPop && state.openPop.tier === tier && state.openPop.idx === i;
            return \`
            <div class="route-row">
              <div class="route-left">
                <span class="idx">\${i + 1}</span>
                <button class="pill \${open ? "open" : ""}" onclick="openPop('\${esc(tier)}',\${i},event)">
                  <i class="dot \${isInstalled(r.agent) ? "" : "missing"}"></i>
                  <span>\${esc(r.agent)}</span>
                  <span style="opacity:.35;">/</span>
                  <span class="mono" style="font-size:11.5px;">\${esc(r.model || "default")}</span>
                </button>
                <button class="pill chip \${r.effort ? "on" : ""}" title="\${!r.effort && (r.agent === "antigravity" || r.agent === "agy") && !/orchestrator/i.test(r.model || "") ? "Default: medium (click to change)" : "Click to cycle effort"}" onclick="cycleEffort('\${esc(tier)}',\${i},event)">
                  \${r.effort ? esc(r.effort) : ((r.agent === "antigravity" || r.agent === "agy") && !/orchestrator/i.test(r.model || "") ? t("mediumDefault") : "+effort")}
                </button>
                <button class="pill chip \${r.options ? "on" : ""}" onclick="toggleOpt('\${esc(tier)}',\${i},event)">
                  \${r.options ? "?" + esc(r.options) : "+fast"}
                </button>
              </div>
              <div class="row-acts">
                <button class="ic" aria-label="Move up" onclick="move('\${esc(tier)}',\${i},-1)">↑</button>
                <button class="ic" aria-label="Move down" onclick="move('\${esc(tier)}',\${i},1)">↓</button>
                <button class="ic del" aria-label="Remove route" onclick="delRoute('\${esc(tier)}',\${i})">×</button>
              </div>
              \${open ? renderPop(tier, i, r) : ""}
            </div>\`;
          }).join("")}
        </div>
      \`).join("")}

      <div class="foot">
        <div class="foot-left">
          <span class="step">
            <span style="color:var(--muted);">\${t("parallel")}</span>
            <button aria-label="Decrease parallel" onclick="state.draft.parallel=Math.max(1,state.draft.parallel-1);state.dirty=true;render()">−</button>
            <span class="mono" style="min-width:16px;text-align:center;">\${state.draft.parallel}</span>
            <button aria-label="Increase parallel" onclick="state.draft.parallel=Math.min(16,state.draft.parallel+1);state.dirty=true;render()">+</button>
          </span>
          <button class="btn ghost mono" style="height:22px;padding:0 6px;font-size:11.5px;" title="Cycle timeout" onclick="cycleTimeout()">\${state.draft.default_timeout}s</button>
        </div>
        <div style="display:flex;gap:4px;">
          <button class="btn ghost" style="height:22px;padding:0 6px;font-size:11.5px;" onclick="addTier()">\${t("addTier")}</button>
          <button class="btn ghost mono" style="height:22px;padding:0 6px;font-size:11.5px;" onclick="state.showYaml=!state.showYaml;render()">YAML</button>
        </div>
      </div>
    </div>

    \${state.showYaml ? '<pre class="yaml-box">' + esc(yamlText()) + '</pre>' : ""}
    </div>
  </div>\`;
}

function renderNativeFooter() {
  if (!NATIVE || MODE !== "popover") return "";
  return \`
  <footer class="native-foot">
    <button class="btn ghost" style="height:22px;font-size:11px;padding:0 6px;" onclick="toggleMute()">
      \${state.muted ? "Notify: Muted" : "Notify: On"}
    </button>
    <button class="btn ghost" style="height:22px;font-size:11px;padding:0 6px;" onclick="quitApp()">Quit</button>
  </footer>\`;
}

function renderStatsTab() {
  const data = state.statsData;
  if (!data) return '<div class="empty">Loading stats…</div>';
  const s = data.summary || {};
  const daily = data.daily || [];
  const routes = data.routes || [];
  const tiers = data.tiers || [];
  const projects = data.projects || [];

  const maxDay = Math.max(1, ...daily.map(d => d.total));
  const chartW = 720;
  const chartH = 104;
  const slotW = daily.length > 0 ? chartW / daily.length : chartW;
  const barW = Math.max(8, Math.min(34, slotW * 0.54));
  const activeDay = state.hoverDay ? daily.find(d => d.date === state.hoverDay) : null;
  const daySummaryText = activeDay
    ? activeDay.date + " · " + activeDay.total + " jobs (" + activeDay.done + " done" + (activeDay.failed + activeDay.killed > 0 ? ", " + (activeDay.failed + activeDay.killed) + " stop" : "") + ")"
    : (daily.length > 0 ? daily[0].date.slice(5) + " – " + daily[daily.length - 1].date.slice(5) : "No data");

  const labelStep = daily.length > 14 ? Math.ceil(daily.length / 8) : 1;

  const barsSvg = daily.map((d, i) => {
    const cx = i * slotW + slotW / 2;
    const x = cx - barW / 2;
    const totalH = (d.total / maxDay) * (chartH - 12);
    const doneH = (d.done / maxDay) * (chartH - 12);
    const badCount = d.failed + d.killed;
    const badH = (badCount / maxDay) * (chartH - 12);
    const yDone = chartH - doneH;
    const yBad = chartH - doneH - badH;
    const showLbl = i % labelStep === 0 || i === daily.length - 1;
    const op = state.hoverDay && state.hoverDay !== d.date ? "0.42" : "1";
    return \`
      <g class="chart-bar-hit" onmouseenter="state.hoverDay='\${d.date}';const el=document.getElementById('stats-day-meta');if(el)el.textContent='\${d.date} · \${d.total} jobs (\${d.done} done\${badCount > 0 ? ", " + badCount + " stop" : ""})';" onmouseleave="state.hoverDay=null;">
        <rect class="chart-bar-bg" x="\${x.toFixed(1)}" y="12" width="\${barW.toFixed(1)}" height="\${chartH - 12}" rx="3" opacity="0.55" />
        \${doneH > 0 ? '<rect class="chart-bar-done" x="' + x.toFixed(1) + '" y="' + yDone.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, doneH).toFixed(1) + '" rx="3" opacity="' + op + '" />' : ""}
        \${badH > 0 ? '<rect class="chart-bar-fail" x="' + x.toFixed(1) + '" y="' + yBad.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, badH).toFixed(1) + '" rx="3" />' : ""}
        \${showLbl ? '<text class="chart-lbl" x="' + cx.toFixed(1) + '" y="' + (chartH + 16) + '">' + d.date.slice(5) + '</text>' : ""}
      </g>\`;
  }).join("");

  return \`
  <div id="stats-scroll" class="stats-wrap">
    <div class="stats-inner">
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">\${t("totalJobs")}</div>
        <div class="kpi-val">\${s.total}</div>
        <div class="kpi-sub">\${s.readOnly} \${t("read")} · \${s.write} \${t("write")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">\${t("successRate")}</div>
        <div class="kpi-val">\${s.successRate}%</div>
        <div class="kpi-sub">\${s.done} \${t("done")} · \${s.failed + s.killed} \${t("stop")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">\${t("asyncTime")}</div>
        <div class="kpi-val">\${fmtSec(s.totalDurationSec)}</div>
        <div class="kpi-sub">\${t("med")} \${fmtSec(s.medianDurationSec)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">\${t("fallbacks")}</div>
        <div class="kpi-val">\${s.fallbackCount}</div>
        <div class="kpi-sub">\${t("max")} \${fmtSec(s.maxDurationSec)}</div>
      </div>
    </div>

    <div class="stats-card">
      <div class="stats-card-head">
        <span class="stats-card-title">\${t("dailyActivity")}</span>
        <span id="stats-day-meta" class="mono" style="font-size:11px;color:var(--muted);">\${esc(daySummaryText)}</span>
      </div>
      <div class="stats-chart-box">
        \${daily.length === 0
          ? '<div class="empty" style="padding:20px;"><div class="empty-title">' + t("noActivity") + '</div></div>'
          : '<svg class="chart-svg" viewBox="0 0 ' + chartW + ' ' + (chartH + 22) + '" preserveAspectRatio="none">' + barsSvg + '</svg>'}
      </div>
    </div>

    <div class="stats-card">
      <div class="stats-card-head">
        <span class="stats-card-title">\${t("routeHealth")}</span>
        <span class="mono" style="font-size:11px;color:var(--muted);">\${routes.length} \${t("routesCount")}</span>
      </div>
      \${routes.length === 0
        ? '<div class="empty" style="padding:20px;"><div class="empty-title">' + t("noAttempts") + '</div></div>'
        : \`<table class="stats-table">
            <thead>
              <tr>
                <th>\${t("route")}</th>
                <th class="num">\${t("calls")}</th>
                <th class="num">\${t("success")}</th>
                <th class="num">\${t("avgTime")}</th>
              </tr>
            </thead>
            <tbody>
              \${routes.map(r => \`
                <tr>
                  <td><span class="route-name">\${esc(r.route)}</span></td>
                  <td class="num">\${r.total}</td>
                  <td class="num">
                    <span class="rate-cell">
                      <span class="bar-track"><span class="bar-fill \${r.fail > 0 ? "bad" : ""}" style="display:block;width:\${r.successRate}%;"></span></span>
                      <span style="min-width:42px;color:\${r.fail > 0 ? "var(--danger)" : "var(--ink)"};">\${r.successRate}%</span>
                    </span>
                  </td>
                  <td class="num">\${fmtSec(r.avgDurationSec)}</td>
                </tr>
              \`).join("")}
            </tbody>
          </table>\`}
    </div>

    <div class="stats-split">
      <div class="stats-card">
        <div class="stats-card-head">
          <span class="stats-card-title">\${t("tiers")}</span>
        </div>
        <div class="dist-list">
          \${tiers.length === 0
            ? '<span class="mono" style="font-size:11px;color:var(--muted);">—</span>'
            : tiers.map(t => \`
              <div class="dist-row">
                <span class="dist-label">\${esc(t.tier)}</span>
                <span class="bar-track" style="width:78px;"><span class="bar-fill ink" style="display:block;width:\${t.share}%;"></span></span>
                <span class="dist-val">\${t.total} · \${fmtSec(t.avgDurationSec)}</span>
              </div>
            \`).join("")}
        </div>
      </div>

      <div class="stats-card">
        <div class="stats-card-head">
          <span class="stats-card-title">\${t("projects")}</span>
        </div>
        <div class="dist-list">
          \${projects.length === 0
            ? '<span class="mono" style="font-size:11px;color:var(--muted);">—</span>'
            : projects.map(p => \`
              <div class="dist-row">
                <span class="dist-label" title="\${esc(p.name)}">\${esc(p.name)}</span>
                <span class="bar-track" style="width:78px;"><span class="bar-fill ink" style="display:block;width:\${p.share}%;"></span></span>
                <span class="dist-val">\${p.total} (\${p.share}%)</span>
              </div>
            \`).join("")}
        </div>
      </div>
    </div>
    </div>
  </div>\`;
}

function render() {
  if (state.loading) return;
  const scrollIds = ["jobs-list-scroll", "log-pane-body", "inline-log-pre", "config-scroll", "stats-scroll"];
  const snaps = {};
  for (const id of scrollIds) {
    const el = document.getElementById(id);
    if (el) {
      snaps[id] = {
        scrollTop: el.scrollTop,
        atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 28,
      };
    }
  }

  const content = state.tab === "config"
    ? renderConfigTab()
    : state.tab === "stats"
      ? renderStatsTab()
      : (MODE === "window" ? renderJobsWindow() : renderJobsPopover());
  document.getElementById("root").innerHTML = renderHeader() + content + renderNativeFooter();

  for (const id of scrollIds) {
    const snap = snaps[id];
    const el = document.getElementById(id);
    if (!snap || !el) continue;
    if (
      id === "log-pane-body" &&
      snap.atBottom &&
      (state.jobLog?.status === "running" || state.jobLog?.status === "queued")
    ) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTop = snap.scrollTop;
    }
  }
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.openPop) { state.openPop = null; render(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && state.tab === "config") {
    e.preventDefault();
    saveConfig();
  }
});
document.addEventListener("click", () => {
  if (state.openPop) { state.openPop = null; render(); }
});

(async function init() {
  await Promise.all([fetchConfig(), fetchJobs(false)]);
  state.loading = false;
  render();
  updatePolling();
})();
</script>
</body>
</html>`;
}
