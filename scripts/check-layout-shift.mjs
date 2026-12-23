import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";

async function loadChromium() {
  try {
    return (await import("playwright")).chromium;
  } catch {
    return (await import("playwright-core")).chromium;
  }
}

const ROOT = resolve(import.meta.dirname, "..");
const WEB = join(ROOT, "dist/web");
const PORT = Number(process.env.CAPTURE_PORT || 4180);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
    let filePath = join(WEB, url.pathname === "/" ? "index.html" : url.pathname);
    if (!filePath.startsWith(WEB)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(filePath);
      res.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(body);
    } catch {
      if (!extname(url.pathname)) {
        const body = await readFile(join(WEB, "index.html"));
        res.writeHead(200, { "content-type": MIME[".html"] });
        res.end(body);
        return;
      }
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolvePromise) => {
    server.listen(PORT, "127.0.0.1", () => resolvePromise(server));
  });
}

function boxes() {
  const rect = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, clientWidth: el.clientWidth };
  };
  return {
    head: rect(".head"),
    nav: rect(".head .seg-track"),
    detailHead: rect(".log-detail-head"),
    detailTabs: rect(".log-detail-head .seg-track"),
    detailBody: rect(".log-pane-body"),
    statsWrap: rect(".stats-wrap"),
    configToolbar: rect(".config-toolbar"),
    configWrap: rect(".config-wrap"),
  };
}

function assertDeltaX(label, a, b) {
  if (!a || !b) throw new Error(`${label}: missing box`);
  const dx = Math.abs(a.x - b.x);
  if (dx > 0.5) throw new Error(`${label}: deltaX=${dx.toFixed(2)} (expected 0)`);
}

function assertSameClientWidth(label, a, b) {
  if (!a || !b) throw new Error(`${label}: missing box`);
  const dw = Math.abs(a.clientWidth - b.clientWidth);
  if (dw > 0.5) throw new Error(`${label} clientWidth: delta=${dw.toFixed(2)} (expected 0)`);
}

async function main() {
  if (!existsSync(join(WEB, "index.html"))) {
    throw new Error("dist/web/index.html missing — run npm run build first");
  }
  const server = await startServer();
  const chromium = await loadChromium();
  const browser = await chromium.launch({
    executablePath: existsSync(CHROME) ? CHROME : undefined,
    channel: existsSync(CHROME) ? undefined : "chrome",
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => {
    document.documentElement.style.scrollbarGutter = "stable";
  });
  await page.goto(`http://127.0.0.1:${PORT}/?mode=window&demo=1&theme=light&tab=jobs&lang=zh`, {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".jobs-split");
  await page.waitForSelector(".log-detail-head");

  await page.addStyleTag({
    content: `
      .log-pane-body, .sheet-scroll-body, .stats-wrap, .config-wrap {
        scrollbar-width: auto;
      }
      .log-pane-body::-webkit-scrollbar,
      .sheet-scroll-body::-webkit-scrollbar,
      .stats-wrap::-webkit-scrollbar,
      .config-wrap::-webkit-scrollbar {
        width: 15px;
      }
    `,
  });

  const clickTab = async (name) => {
    const tab = page.getByRole("tab", { name }).first();
    await tab.click();
    await page.waitForTimeout(80);
  };

  await clickTab("输出");
  const short = await page.evaluate(boxes);

  await page.evaluate(() => {
    const body = document.querySelector(".log-pane-body");
    if (!body) throw new Error("missing log-pane-body");
    const filler = document.createElement("div");
    filler.id = "layout-shift-filler";
    filler.style.height = "4000px";
    filler.style.background = "transparent";
    body.append(filler);
  });
  await page.waitForTimeout(80);
  const tall = await page.evaluate(boxes);

  assertDeltaX("jobs detail head (short→tall)", short.detailHead, tall.detailHead);
  assertDeltaX("jobs detail tabs (short→tall)", short.detailTabs, tall.detailTabs);
  assertDeltaX("app header (short→tall)", short.head, tall.head);
  assertSameClientWidth("jobs detail body (short→tall)", short.detailBody, tall.detailBody);

  await clickTab("轨迹");
  const afterTrace = await page.evaluate(boxes);
  assertDeltaX("jobs detail head (output→trace)", tall.detailHead, afterTrace.detailHead);
  assertDeltaX("jobs detail tabs (output→trace)", tall.detailTabs, afterTrace.detailTabs);
  assertSameClientWidth("jobs detail body (output→trace)", tall.detailBody, afterTrace.detailBody);

  await clickTab("统计");
  await page.waitForSelector(".stats-wrap");
  const stats = await page.evaluate(boxes);
  assertDeltaX("app header (jobs→stats)", short.head, stats.head);
  assertDeltaX("app nav tabs (jobs→stats)", short.nav, stats.nav);

  await clickTab("配置");
  await page.waitForSelector(".config-toolbar");
  const config = await page.evaluate(boxes);
  assertDeltaX("app header (stats→config)", stats.head, config.head);
  assertDeltaX("app nav tabs (stats→config)", stats.nav, config.nav);

  await browser.close();
  await new Promise((resolveClose, rejectClose) => {
    server.close((err) => (err ? rejectClose(err) : resolveClose()));
  });
  console.log("layout-shift: deltaX === 0 on headers, tabs, and detail body clientWidth");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
