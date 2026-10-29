#!/usr/bin/env node
/**
 * Studio slide-navigation benchmark — measures the REAL editor in a real
 * Chromium against a running server.
 *
 * "Shown" = the moment the preview runtime reports the target slide is on
 * stage: the first `rendered` / `transition:instant` / `transition:enter`
 * message from the PREVIEW iframe after the input. Both the old (instant
 * swap) and the new (animated) code paths emit one of these the moment the
 * new content is in the DOM, so before/after numbers are comparable.
 *
 * Scenarios (21-slide deck):
 *   sequential   click thumbnail 2 … 21, wait for each to show
 *   jump         1 → 21 → 1 → 11 (distant thumbnails)
 *   rapid-click  21 thumbnail clicks 50 ms apart — time from the LAST click
 *                to the final slide shown, plus intermediate renders
 *   arrows       20 × ArrowRight 40 ms apart — same measure (the old code
 *                has no arrow navigation; reported as unsupported)
 * Per scenario: /api/compile requests, long tasks (>50 ms) on the page.
 *
 * Run:   node scripts/nav-measure.mjs [label]
 * Env:   NAV_BASE_URL (default http://localhost:3100), NAV_DECK (default nav-21),
 *        CHROME_BIN, NAV_OUT (json path), NAV_LATENCY_MS (emulated RTT, default 0),
 *        NAV_SETTLE_MS (pause after each shown slide, default 900)
 */
import { chromium } from "playwright-core";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.NAV_BASE_URL || "http://localhost:3100";
const DECK = process.env.NAV_DECK || "nav-21";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const LABEL = process.argv[2] || "run";
const OUT = process.env.NAV_OUT || `scripts/nav-measure-${LABEL}.json`;
const SLIDES = 21;
const SHOW_TIMEOUT = 20_000;
const SETTLE_MS = Number(process.env.NAV_SETTLE_MS || 900);
/** emulated round-trip latency (ms) — 0 = none. Hosted deployments and the
 *  desktop bridge add real latency to every /api/compile request, which is
 *  where the old per-switch recompile storm turned into seconds. */
const LATENCY_MS = Number(process.env.NAV_LATENCY_MS || 0);

const userDataDir = mkdtempSync(join(tmpdir(), "chasse-nav-"));
const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath: CHROME,
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ["--no-first-run", "--disable-gpu"],
});
const page = context.pages()[0] ?? (await context.newPage());
if (LATENCY_MS > 0) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: LATENCY_MS, downloadThroughput: 50 * 1024 * 1024, uploadThroughput: 50 * 1024 * 1024 });
}

let compileRequests = 0;
page.on("request", (r) => {
  if (r.url().includes("/api/compile")) compileRequests++;
});
const consoleErrors = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});

await page.goto(`${BASE_URL}/?deck=${encodeURIComponent(DECK)}`, { waitUntil: "domcontentloaded" });
// editor boot: veil gone + 21 thumbnails + the app root interactive again
await page.waitForFunction(
  (n) =>
    document.querySelectorAll(".ss-thumb-item").length >= n &&
    Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) &&
    !document.getElementById("ss-app-root")?.hasAttribute("inert"),
  SLIDES,
  { timeout: 120_000 },
);
// let thumbnails + diagnostics warm so the numbers are about navigation
await page.waitForFunction(
  (n) => Array.from(document.querySelectorAll("img.ss-thumb-img")).filter((i) => i.naturalWidth > 0).length >= n,
  SLIDES,
  { timeout: 120_000 },
).catch(() => console.warn("thumbnails did not all appear in time — continuing"));
await page.waitForTimeout(4000);

// instrumentation in the page: preview-frame messages + long tasks
await page.evaluate(() => {
  const w = window;
  w.__nav = { msgs: [], long: [] };
  w.__navPreviewFrame = () => {
    const f = document.querySelector(".ss-preview-frame iframe");
    if (!f) return null;
    try { return new URL(f.src, location.href).searchParams.get("f"); } catch { return null; }
  };
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "rendered" || d.type === "transition") {
      w.__nav.msgs.push({ t: performance.now(), type: d.type, phase: d.phase, frameId: d.frameId });
    }
  });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__nav.long.push({ t: e.startTime, d: e.duration });
    }).observe({ type: "longtask", buffered: false });
  } catch {}
});

/** click thumbnail i (1-based) from inside the page, returning the click timestamp */
async function clickThumb(i) {
  return page.evaluate((idx) => {
    const items = document.querySelectorAll(".ss-filmstrip-list .ss-thumb-item");
    const el = items[idx - 1];
    if (!el) throw new Error(`no thumb ${idx}`);
    el.scrollIntoView({ block: "nearest" });
    const t0 = performance.now();
    el.click();
    return t0;
  }, i);
}

/** wait until the preview shows a new slide after t0 → ms, or null on timeout */
async function waitShown(t0, timeout = SHOW_TIMEOUT) {
  try {
    const shown = await page.waitForFunction(
      (t) => {
        const w = window;
        const fid = w.__navPreviewFrame();
        const m = w.__nav.msgs.find(
          (x) => x.t > t && x.frameId === fid && (x.type === "rendered" || (x.type === "transition" && (x.phase === "instant" || x.phase === "enter"))),
        );
        return m ? m.t : null;
      },
      t0,
      { timeout, polling: 8 },
    );
    const t = await shown.jsonValue();
    return Math.round(t - t0);
  } catch {
    return null;
  }
}

async function longTasksSince(t0) {
  return page.evaluate((t) => {
    const l = window.__nav.long.filter((x) => x.t >= t);
    return { count: l.length, totalMs: Math.round(l.reduce((s, x) => s + x.d, 0)), maxMs: Math.round(Math.max(0, ...l.map((x) => x.d))) };
  }, t0);
}

async function rendersSince(t0) {
  return page.evaluate((t) => {
    const w = window;
    const fid = w.__navPreviewFrame();
    return w.__nav.msgs.filter((x) => x.t > t && x.frameId === fid && x.type === "rendered").length;
  }, t0);
}

const stats = (arr) => {
  const v = arr.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!v.length) return { n: 0 };
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
  return { n: v.length, min: v[0], median: q(0.5), p95: q(0.95), max: v[v.length - 1], timeouts: arr.length - v.length };
};

const report = { label: LABEL, deck: DECK, baseUrl: BASE_URL, latencyMs: LATENCY_MS, settleMs: SETTLE_MS, scenarios: {} };

/* ---- sequential ---- */
{
  compileRequests = 0;
  const start = await page.evaluate(() => performance.now());
  const times = [];
  await clickThumb(1);
  await page.waitForTimeout(SETTLE_MS);
  for (let i = 2; i <= SLIDES; i++) {
    const t0 = await clickThumb(i);
    times.push(await waitShown(t0));
    await page.waitForTimeout(SETTLE_MS);
  }
  report.scenarios.sequential = { ...stats(times), times, compileRequests, longTasks: await longTasksSince(start) };
  console.log("sequential", JSON.stringify(report.scenarios.sequential));
}

/* ---- distant jumps ---- */
{
  compileRequests = 0;
  const start = await page.evaluate(() => performance.now());
  const times = [];
  for (const i of [1, 21, 1, 11]) {
    const t0 = await clickThumb(i);
    times.push(await waitShown(t0));
    await page.waitForTimeout(SETTLE_MS);
  }
  report.scenarios.jump = { ...stats(times), times, compileRequests, longTasks: await longTasksSince(start) };
  console.log("jump", JSON.stringify(report.scenarios.jump));
}

/* ---- rapid clicks (fast travel) ---- */
{
  await clickThumb(1);
  await page.waitForTimeout(SETTLE_MS);
  compileRequests = 0;
  const start = await page.evaluate(() => performance.now());
  const tLast = await page.evaluate(
    (n) =>
      new Promise((res) => {
        const items = document.querySelectorAll(".ss-filmstrip-list .ss-thumb-item");
        let i = 1;
        const tick = () => {
          i++;
          items[i - 1].click();
          if (i >= n) return res(performance.now());
          setTimeout(tick, 50);
        };
        setTimeout(tick, 50);
      }),
    SLIDES,
  );
  const shown = await waitShown(tLast);
  await page.waitForTimeout(1500);
  const intermediate = await rendersSince(start);
  const onTarget = await page.evaluate(() => document.querySelector(".ss-filmstrip-list .ss-thumb-item.sel")?.textContent?.trim());
  report.scenarios.rapidClick = { lastClickToShownMs: shown, rendersDuringTravel: intermediate, compileRequests, selected: onTarget, longTasks: await longTasksSince(start) };
  console.log("rapid-click", JSON.stringify(report.scenarios.rapidClick));
}

/* ---- arrow keys (fast travel) ---- */
{
  await clickThumb(1);
  await page.waitForTimeout(SETTLE_MS);
  // keyboard focus on the page body, not inside the editor
  await page.evaluate(() => { (document.activeElement)?.blur?.(); document.body.focus(); });
  compileRequests = 0;
  const start = await page.evaluate(() => performance.now());
  for (let i = 0; i < SLIDES - 1; i++) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(40);
  }
  const tLast = await page.evaluate(() => performance.now());
  const firstCaption = await page.evaluate(() => document.querySelectorAll(".ss-filmstrip-list .ss-thumb-item")[0]?.textContent?.trim());
  const moved = await page.waitForFunction((cap) => document.querySelector(".ss-filmstrip-list .ss-thumb-item.sel")?.textContent?.trim() !== cap, firstCaption, { timeout: 2000 }).then(() => true, () => false);
  const shown = moved ? await waitShown(tLast) : null;
  await page.waitForTimeout(1500);
  const selected = await page.evaluate(() => document.querySelector(".ss-filmstrip-list .ss-thumb-item.sel")?.textContent?.trim());
  report.scenarios.arrows = moved
    ? { lastKeyToShownMs: shown, rendersDuringTravel: await rendersSince(start), compileRequests, selected, longTasks: await longTasksSince(start) }
    : { unsupported: true, note: "arrow keys do not change the slide in this build", selected };
  console.log("arrows", JSON.stringify(report.scenarios.arrows));
}

report.consoleErrors = consoleErrors.slice(0, 20);
writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(`\nwritten ${OUT}`);
await context.close();
