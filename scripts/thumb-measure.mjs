#!/usr/bin/env node
/**
 * Thumbnail pipeline measurement — before/after comparison harness.
 *
 * Opens a deck's dashboard, waits until every filmstrip thumbnail has a
 * picture, and records: wall-clock time to "all thumbnails showing", the
 * number of live <iframe>s, the JS heap of the page, DOM nodes, event
 * listeners and — the number that matters for a Chromium-embedded app —
 * the TOTAL working set of every browser process (renderers included),
 * read from the OS. Then cycles dashboard ↔ library a few times to show
 * whether memory returns to baseline, and opens the Present overview.
 *
 * Run with a dev server up:
 *   node scripts/thumb-measure.mjs                    (defaults below)
 *   E2E_BASE_URL=http://localhost:3101 node scripts/thumb-measure.mjs
 * Env: E2E_BASE_URL, DECK (default perf-large), CYCLES (default 4),
 *      CHROME_BIN, SHOT (screenshot path for the filmstrip)
 */
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3100";
const DECK = process.env.DECK || "perf-large";
const CYCLES = Number(process.env.CYCLES || 4);
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const SHOT = process.env.SHOT || "";
const userDataDir = mkdtempSync(join(tmpdir(), "chasse-measure-"));

/** sum of the private working set of every process of THIS browser (Windows) */
function browserMemoryMB() {
  if (process.platform !== "win32") return -1;
  const needle = userDataDir.replace(/\\/g, "\\\\");
  const ps = `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${needle}*' } | Measure-Object -Property WorkingSetSize -Sum).Sum`;
  const r = spawnSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  const n = Number(String(r.stdout).trim());
  return Number.isFinite(n) ? n / 1048576 : -1;
}

const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath: CHROME,
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ["--no-first-run", "--disable-gpu"],
});
const page = context.pages()[0] ?? (await context.newPage());
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
const consoleErrors = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});

async function metrics() {
  const m = await cdp.send("Performance.getMetrics");
  const g = (n) => m.metrics.find((x) => x.name === n)?.value ?? -1;
  const dom = await page.evaluate(() => ({
    iframes: document.querySelectorAll("iframe").length,
    thumbImgs: Array.from(document.querySelectorAll("img.ss-thumb-img")).filter((i) => i.naturalWidth > 0).length,
    shimmers: document.querySelectorAll(".ss-thumb .ss-shimmer, .ss-card-frame .ss-shimmer, .ss-ov-thumb .ss-shimmer").length,
  }));
  return { heapMB: g("JSHeapUsedSize") / 1048576, nodes: g("Nodes"), listeners: g("JSEventListeners"), ...dom, browserMB: browserMemoryMB() };
}

/** wait until every filmstrip item shows a picture (img) or a live frame
 *  (iframe) and nothing is shimmering any more — bounded */
async function waitThumbs(total, timeoutMs) {
  const t0 = Date.now();
  let last = "";
  while (Date.now() - t0 < timeoutMs) {
    const s = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll(".ss-thumb"));
      const done = items.filter((el) => {
        const img = el.querySelector("img.ss-thumb-img");
        if (img && img.naturalWidth > 0 && !img.style.opacity) return true;
        const fr = el.querySelector("iframe");
        return Boolean(fr) && !el.querySelector(".ss-shimmer");
      }).length;
      return { items: items.length, done };
    });
    last = JSON.stringify(s);
    if (s.items >= total && s.done >= total) return { ms: Date.now() - t0, ...s };
    await page.waitForTimeout(100);
  }
  return { ms: Date.now() - t0, timeout: true, last };
}

/** iframes finish asynchronously — give live frames a settle window */
async function settle(ms) {
  await page.waitForTimeout(ms);
}

const rows = [];
function row(label, extra = {}) {
  return metrics().then((m) => {
    rows.push({ label, ...m, ...extra });
  });
}

// ---- cycle 0: cold open ----
await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
await row("library (cold)");

for (let i = 0; i < CYCLES; i++) {
  const t0 = Date.now();
  await page.goto(`${BASE_URL}/?deck=${DECK}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ss-thumb", { timeout: 30000 });
  const w = await waitThumbs(26, 90000);
  await settle(2500);
  await row(`dashboard #${i}`, { thumbsReadyMs: w.ms, openMs: Date.now() - t0, timeout: w.timeout ? 1 : 0 });
  if (i === 0 && SHOT) await page.locator(".ss-filmstrip").screenshot({ path: SHOT });
  // thumbnails steady state: wait for the capture frame to be disposed
  // (after) / nothing to do (before) and sample again
  await settle(i === 0 ? 50000 : 3000);
  await row(`dashboard #${i} +idle`);
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  await row(`library after #${i}`);
}

// ---- present overview ----
await page.goto(`${BASE_URL}/?deck=${DECK}&present=1`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(8000);
await row("present (stage)");
await page.keyboard.press("o");
await page.waitForTimeout(6000);
await row("present overview");

await context.close();

console.log("\nlabel,heapMB,domNodes,listeners,iframes,thumbImgs,shimmers,browserMB,thumbsReadyMs,openMs");
for (const r of rows) {
  console.log(
    [r.label, r.heapMB.toFixed(1), r.nodes, r.listeners, r.iframes, r.thumbImgs, r.shimmers, r.browserMB.toFixed(0), r.thumbsReadyMs ?? "", r.openMs ?? ""].join(","),
  );
}
if (consoleErrors.length) {
  console.log(`\nconsole errors (${consoleErrors.length}):`);
  for (const e of consoleErrors.slice(0, 12)) console.log("  " + e.slice(0, 200));
}
