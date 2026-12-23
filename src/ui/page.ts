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
    --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Geist", system-ui, sans-serif;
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

  /* Config Sheet (centered in window mode) */
  .config-wrap {
    width: 100%;
    max-width: 520px;
    margin: 0 auto;
    flex: 1;
    overflow-y: auto;
    padding-bottom: 16px;
  }
  body.mode-window .config-wrap {
    margin: 12px auto 0;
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
  }
  .tier-name {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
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

const state = {
  tab: "jobs", // "jobs" | "config"
  loading: true,
  saving: false,
  dirty: false,
  showYaml: false,
  showAllAgents: false,
  openPop: null,
  q: "",
  muted: false,
  // Config state (global only)
  serverState: null,
  draft: null,
  // Jobs state
  daemonState: "running",
  counts: { running: 0, queued: 0, done: 0, failed: 0, killed: 0 },
  jobs: [],
  selectedJobId: null,
  jobLog: null, // { id, status, tier, mode, used_route, duration, prompt, attempts, output }
  loadingLog: false,
};

let pollTimer = null;
let lastJobsSig = "";
let lastLogSig = "";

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
  return {
    scope: "global",
    group: state.draft.group,
    parallel: state.draft.parallel,
    default_timeout: state.draft.default_timeout,
    tiers,
    agents: state.draft.agents,
  };
}

function yamlText() {
  const p = configPayload();
  const lines = ["group: " + p.group, "parallel: " + p.parallel, "default_timeout: " + p.default_timeout, "tiers:"];
  for (const [t, rs] of Object.entries(p.tiers)) {
    lines.push("  " + t + ":");
    for (const r of rs) lines.push("    - " + r);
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
    agents: { ...(data.config.agents || {}) },
  };
  state.dirty = false;
}

async function fetchConfig() {
  const res = await fetch("/api/state");
  if (res.ok) hydrateConfig(await res.json());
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
  lastLogSig = "";
  await fetchJobLog(id, true, false);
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
    toast("Saved" + (data.pueueSynced ? " · pueue synced" : ""));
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
  const cur = state.draft.tiers[tier][idx].effort || "";
  state.draft.tiers[tier][idx].effort = EFFORTS[(EFFORTS.indexOf(cur) + 1) % EFFORTS.length];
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
          Jobs\${running > 0 ? '<span class="seg-badge">' + running + '</span>' : ""}
        </button>
        <button role="tab" aria-selected="\${state.tab === "config"}" class="\${state.tab === "config" ? "active" : ""}" onclick="switchTab('config')">
          Config
        </button>
      </div>
    </div>
    <div class="head-right">
      \${state.tab === "config"
        ? '<button class="btn ' + (state.dirty ? "primary" : "") + '" onclick="saveConfig()">' + (state.saving ? "Saving…" : (state.dirty ? "Save" : "Saved")) + '</button>'
        : '<button class="btn ghost" style="font-size:11.5px;" onclick="fetchJobs(true).then(render)" title="Refresh">↻</button>'}
      \${MODE === "popover"
        ? '<button class="btn icon" onclick="openWindow()" title="Open Window" aria-label="Open Window">⤢</button>'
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
        <pre id="inline-log-pre" class="log-pre">\${esc(outputText)}</pre>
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
  const out = log
    ? (log.output && log.output.trim() ? log.output : (active ? "(Waiting for output…)" : "(Empty output)"))
    : (state.loadingLog ? "Loading log…" : "Select a job to inspect output.");

  return \`
  <div class="jobs-split">
    <div class="jobs-pane">
      <div class="pane-head">
        <span class="pane-title">Queue (\${state.jobs.length})</span>
        <span class="mono" style="font-size:10.5px;color:var(--muted);">
          \${state.counts.running}r · \${state.counts.queued}q
        </span>
      </div>
      \${state.daemonState === "unreachable"
        ? '<div class="warn-bar"><span>pueued down</span></div>'
        : ""}
      <div id="jobs-list-scroll" class="sheet-scroll-body">
        \${state.jobs.length === 0
          ? '<div class="empty"><div class="empty-title">No jobs</div></div>'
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
            <div style="display:flex;gap:6px;">
              <button class="btn" style="height:25px;font-size:11.5px;" onclick="copyText(state.jobLog?.output || '', 'Log copied')">Copy log</button>
              \${active ? '<button class="btn danger" style="height:25px;font-size:11.5px;" onclick="cancelJob(\\'' + esc(selJob.id) + '\\', event)">Cancel</button>' : ""}
            </div>
          </div>
          <div class="log-detail-prompt">\${esc(selJob.prompt)}</div>
          <div class="meta-pills">
            \${selJob.used_route ? '<span>route: ' + esc(selJob.used_route) + '</span>' : ""}
            <span>mode: \${esc(selJob.mode)}</span>
            \${selJob.attempts > 1 ? '<span>attempts: ' + selJob.attempts + '</span>' : ""}
          </div>
        </div>
        <pre id="log-pane-body" class="log-pane-body">\${esc(out)}</pre>
      \` : '<div class="empty" style="margin:auto;"><div class="empty-title">No job selected</div><div class="empty-cmd">crew-axi spawn --tier low "…"</div></div>'}
    </div>
  </div>\`;
}

function renderPop(tier, idx, r) {
  const agents = (state.serverState?.agents || []).filter(a => state.showAllAgents || a.installed);
  const q = state.q.trim().toLowerCase();
  const items = [];
  for (const a of agents) {
    for (const m of a.models) {
      if (!q || (a.name + "/" + m).toLowerCase().includes(q)) items.push({ agent: a.name, model: m, installed: a.installed });
    }
    if (!q || (a.name + "/default").toLowerCase().includes(q)) items.push({ agent: a.name, model: "", installed: a.installed });
  }
  return \`
  <div class="pop \${state.openPop?.flipUp ? "flip-up" : ""}" onclick="event.stopPropagation()">
    <input id="pop-q" class="inp" placeholder="Search agent or model…" value="\${esc(state.q)}"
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
    </div>
    <div class="pop-custom">
      <input id="ca" class="inp" value="\${esc(r.agent)}" placeholder="agent" />
      <input id="cm" class="inp" value="\${esc(r.model)}" placeholder="model" />
      <button class="btn primary" style="height:28px;" onclick="setCustom('\${esc(tier)}',\${idx})">Set</button>
    </div>
  </div>\`;
}

function renderConfigTab() {
  if (!state.draft) return '<div class="empty">Loading config…</div>';
  const tiers = Object.entries(state.draft.tiers);
  return \`
  <div id="config-scroll" class="config-wrap">
    <div class="config-sheet">
      \${tiers.map(([tier, routes]) => \`
        <div class="tier-sec">
          <div class="tier-bar">
            <span class="tier-name">\${esc(tier)}</span>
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
                <button class="pill chip \${r.effort ? "on" : ""}" onclick="cycleEffort('\${esc(tier)}',\${i},event)">
                  \${r.effort ? esc(r.effort) : "+effort"}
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
            <span style="color:var(--muted);">parallel</span>
            <button aria-label="Decrease parallel" onclick="state.draft.parallel=Math.max(1,state.draft.parallel-1);state.dirty=true;render()">−</button>
            <span class="mono" style="min-width:16px;text-align:center;">\${state.draft.parallel}</span>
            <button aria-label="Increase parallel" onclick="state.draft.parallel=Math.min(16,state.draft.parallel+1);state.dirty=true;render()">+</button>
          </span>
          <button class="btn ghost mono" style="height:22px;padding:0 6px;font-size:11.5px;" title="Cycle timeout" onclick="cycleTimeout()">\${state.draft.default_timeout}s</button>
        </div>
        <div style="display:flex;gap:4px;">
          <button class="btn ghost" style="height:22px;padding:0 6px;font-size:11.5px;" onclick="addTier()">+ Tier</button>
          <button class="btn ghost mono" style="height:22px;padding:0 6px;font-size:11.5px;" onclick="state.showYaml=!state.showYaml;render()">YAML</button>
        </div>
      </div>
    </div>

    \${state.showYaml ? '<pre class="yaml-box">' + esc(yamlText()) + '</pre>' : ""}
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

function render() {
  if (state.loading) return;
  const scrollIds = ["jobs-list-scroll", "log-pane-body", "inline-log-pre", "config-scroll"];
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
