import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const ROOT = resolve(import.meta.dirname, "..");
const WEB = join(ROOT, "dist/web");
const OUT = "/opt/cursor/artifacts";
const PORT = Number(process.env.CAPTURE_PORT || 4179);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

const SHOTS = [
  { file: "crew-axi-jobs-dark.png", path: "/?mode=window&demo=1&theme=dark&tab=jobs&lang=en" },
  { file: "crew-axi-jobs-light.png", path: "/?mode=window&demo=1&theme=light&tab=jobs&lang=en" },
  { file: "crew-axi-stats-dark.png", path: "/?mode=window&demo=1&theme=dark&tab=stats&lang=en" },
  { file: "crew-axi-config-dark.png", path: "/?mode=window&demo=1&theme=dark&tab=config&lang=en" },
];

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

async function waitReady(page, file) {
  await page.waitForSelector(".shell", { timeout: 15000 });
  if (file.includes("jobs")) {
    await page.waitForSelector(".jobs-split", { timeout: 10000 });
    await page.waitForSelector(".job-row.sel", { timeout: 10000 });
    const outputTab = page.getByRole("tab", { name: /output/i }).or(page.getByRole("button", { name: /output/i }));
    if (await outputTab.count()) await outputTab.first().click();
    await page.waitForFunction(
      () => Boolean(document.querySelector("svg") || document.querySelector(".mermaid") || document.querySelector("[data-streamdown]")),
      { timeout: 8000 },
    ).catch(() => {});
  }
  if (file.includes("stats")) {
    await page.waitForSelector(".stats-wrap, .stats-split", { timeout: 10000 });
  }
  if (file.includes("config")) {
    await page.waitForSelector(".config-wrap, .tier-row, .cfg-card", { timeout: 10000 });
  }
  await page.waitForTimeout(1400);
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-dev-shm-usage", "--font-render-hinting=none"],
  });
  try {
    for (const shot of SHOTS) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
        colorScheme: shot.file.includes("light") ? "light" : "dark",
      });
      await page.goto(`http://127.0.0.1:${PORT}${shot.path}`, { waitUntil: "networkidle" });
      await waitReady(page, shot.file);
      const dest = join(OUT, shot.file);
      await page.screenshot({ path: dest, type: "png" });
      const box = await page.locator(".shell").boundingBox();
      console.log(`wrote ${dest} shell=${JSON.stringify(box)}`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
