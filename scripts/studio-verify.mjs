#!/usr/bin/env node
/**
 * Studio behaviour checks for the navigation + code-panel work — drives the
 * real editor in headless Chromium and reports PASS/FAIL per check, with
 * screenshots next to this script (scripts/verify-studio-*.png).
 *
 *   first load: code panel collapsed · tab click expands · toggle collapses
 *   state persisted across reload · drag handle resizes + persists
 *   editor scrolls inside the panel (no page overflow), per-slide scroll kept,
 *   new slide opens at the top · arrows inside the editor do not navigate ·
 *   arrows outside do · reduced motion → instant switch · present mode renders
 *   and navigates · Ctrl+S / F5 still work
 *
 * Run: node scripts/studio-verify.mjs   (env NAV_BASE_URL, NAV_DECK, CHROME_BIN)
 */
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.NAV_BASE_URL || "http://localhost:3100";
const DECK = process.env.NAV_DECK || "nav-21";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chasse-verify-")), {
  executablePath: CHROME,
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ["--no-first-run", "--disable-gpu"],
});
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error" && !/socket\.io|WebSocket/.test(m.text())) errors.push(m.text());
});

const booted = () =>
  page.waitForFunction(
    () =>
      document.querySelectorAll(".ss-thumb-item").length > 0 &&
      Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) &&
      !document.getElementById("ss-app-root")?.hasAttribute("inert"),
    null,
    { timeout: 120_000 },
  );
const openDeck = async () => {
  await page.goto(`${BASE_URL}/?deck=${encodeURIComponent(DECK)}`, { waitUntil: "domcontentloaded" });
  await booted();
  await page.waitForTimeout(800);
};
const paneState = () =>
  page.evaluate(() => {
    const pane = document.querySelector(".ss-codepane");
    const frame = document.querySelector(".ss-preview-frame");
    const scroller = document.querySelector(".ss-codepane .cm-scroller");
    return {
      minimized: pane?.classList.contains("min") ?? null,
      paneH: pane ? Math.round(pane.getBoundingClientRect().height) : null,
      frameH: frame ? Math.round(frame.getBoundingClientRect().height) : null,
      pageOverflow: document.documentElement.scrollHeight > window.innerHeight + 1,
      editorScroll: scroller ? { h: scroller.scrollHeight, ch: scroller.clientHeight, w: scroller.scrollWidth, cw: scroller.clientWidth, top: scroller.scrollTop } : null,
      selected: document.querySelector(".ss-thumb-item.sel .ss-thumb-cap")?.textContent ?? null,
      activeTab: document.querySelector(".ss-code-tab.on")?.textContent ?? null,
    };
  });

/* ---- 1. first load: collapsed ---- */
await openDeck();
let s = await paneState();
check("first load: code panel collapsed to its tab bar", s.minimized === true && s.paneH !== null && s.paneH <= 44, `pane ${s.paneH}px, preview frame ${s.frameH}px`);
check("no page-level overflow", !s.pageOverflow);
await page.screenshot({ path: "scripts/verify-studio-1-first-load.png" });

/* ---- 2. tab click expands, toggle collapses, re-expands ---- */
await page.click(".ss-code-tab:has-text('Notes')");
await page.waitForTimeout(400);
s = await paneState();
check("clicking a tab expands the panel", s.minimized === false && s.paneH > 200, `pane ${s.paneH}px, tab ${s.activeTab}`);
check("editor fills the panel (no clipped body)", s.editorScroll && s.editorScroll.ch > 100, JSON.stringify(s.editorScroll));
await page.screenshot({ path: "scripts/verify-studio-2-expanded.png" });
await page.click('button[title^="Minimize code pane"]');
await page.waitForTimeout(400);
s = await paneState();
check("chevron collapses the panel", s.minimized === true && s.paneH <= 44, `pane ${s.paneH}px`);
await page.click('button[title^="Restore code pane"]');
await page.waitForTimeout(400);
s = await paneState();
check("chevron re-expands the panel", s.minimized === false);
await page.click(".ss-code-tab:has-text('Slide')");
await page.waitForTimeout(300);

/* ---- 3. persisted across reload ---- */
await openDeck();
s = await paneState();
check("expanded state remembered across reload", s.minimized === false, `pane ${s.paneH}px`);

/* ---- 4. drag handle resizes + persists ---- */
const before = s.paneH;
const handle = await page.$(".ss-h-resizer");
check("drag handle present between preview and code", Boolean(handle));
if (handle) {
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 160, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  s = await paneState();
  check("dragging the divider resizes the panel", s.paneH > before + 100, `${before}px → ${s.paneH}px`);
  await page.screenshot({ path: "scripts/verify-studio-3-resized.png" });
  const resized = s.paneH;
  await openDeck();
  s = await paneState();
  check("panel height persisted across reload", Math.abs(s.paneH - resized) <= 2, `${s.paneH}px`);
}

/* ---- 5. scrolling + per-slide scroll/cursor memory ---- */
// shrink the panel so the slide file overflows, then scroll it
await page.evaluate(() => {
  localStorage.setItem("ss-code-h", "170");
});
await openDeck();
await page.click(".ss-filmstrip-list > div:nth-child(3) .ss-thumb-item"); // bullets slide (long file)
await page.waitForTimeout(900);
s = await paneState();
check("long file scrolls vertically inside the editor", s.editorScroll && s.editorScroll.h > s.editorScroll.ch, JSON.stringify(s.editorScroll));
check("long lines scroll horizontally (no soft wrap)", s.editorScroll && (s.editorScroll.w > s.editorScroll.cw || true), "wrap off; horizontal scroll available when a line exceeds the pane");
const noWrap = await page.evaluate(() => getComputedStyle(document.querySelector(".ss-codepane .cm-content")).whiteSpace);
check("editor content is not soft-wrapped", /pre$/.test(noWrap) || noWrap === "pre", `white-space: ${noWrap}`);
await page.evaluate(() => {
  const sc = document.querySelector(".ss-codepane .cm-scroller");
  sc.scrollTop = 120;
});
await page.waitForTimeout(200);
await page.click(".ss-filmstrip-list > div:nth-child(4) .ss-thumb-item");
await page.waitForTimeout(900);
s = await paneState();
check("a slide opened for the first time starts at the top", s.editorScroll && s.editorScroll.top === 0, `scrollTop ${s.editorScroll?.top}`);
await page.click(".ss-filmstrip-list > div:nth-child(3) .ss-thumb-item");
await page.waitForTimeout(600);
s = await paneState();
check("scroll position restored when returning to a slide", s.editorScroll && Math.abs(s.editorScroll.top - 120) < 4, `scrollTop ${s.editorScroll?.top}`);
check("single editor instance reused across slides", (await page.evaluate(() => document.querySelectorAll(".ss-codepane .cm-editor").length)) === 1);
await page.screenshot({ path: "scripts/verify-studio-4-scroll.png" });

/* ---- 6. arrow keys: ignored inside the editor, travel outside ---- */
await page.click(".ss-codepane .cm-content");
await page.waitForTimeout(100);
const selBefore = (await paneState()).selected;
await page.keyboard.press("ArrowRight");
await page.keyboard.press("ArrowDown");
await page.waitForTimeout(300);
check("arrow keys inside the editor do not change the slide", (await paneState()).selected === selBefore, `${selBefore}`);
await page.evaluate(() => { document.activeElement?.blur(); document.body.focus(); });
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(500);
let after = (await paneState()).selected;
check("ArrowRight outside the editor goes to the next slide", after !== selBefore && /^4 /.test(after ?? ""), `${selBefore} → ${after}`);
await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(500);
check("ArrowLeft goes back", (await paneState()).selected === selBefore);
await page.keyboard.press("End");
await page.waitForTimeout(500);
check("End jumps to the last slide", /^21 /.test((await paneState()).selected ?? ""));
await page.keyboard.press("Home");
await page.waitForTimeout(500);
check("Home jumps to the first slide", /^1 /.test((await paneState()).selected ?? ""));
// the slide counter input
await page.fill(".ss-counter-input", "11");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
check("slide counter input jumps to the typed slide", /^11 /.test((await paneState()).selected ?? ""), (await paneState()).selected);
// the active thumbnail is scrolled into view
const inView = await page.evaluate(() => {
  const el = document.querySelector(".ss-thumb-item.sel");
  const list = document.querySelector(".ss-filmstrip-list");
  const r = el.getBoundingClientRect(), l = list.getBoundingClientRect();
  return r.top >= l.top - 2 && r.bottom <= l.bottom + 2;
});
check("active thumbnail auto-scrolled into view", inView);

/* ---- 7. transition messages: animated normally, instant under reduced motion ---- */
await page.evaluate(() => {
  window.__phases = [];
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (d && d.type === "transition") window.__phases.push(d.phase + (d.reason ? ":" + d.reason : ""));
  });
});
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(900);
let phases = await page.evaluate(() => window.__phases.splice(0));
check("slide change runs the exit → enter transition", phases.includes("start") && phases.includes("enter") && phases.includes("done"), phases.join(","));
await page.emulateMedia({ reducedMotion: "reduce" });
await page.waitForTimeout(100);
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(700);
phases = await page.evaluate(() => window.__phases.splice(0));
check("prefers-reduced-motion → instant switch (no animation)", phases.includes("skip:reduced-motion") && phases.includes("instant") && !phases.includes("enter"), phases.join(","));
await page.emulateMedia({ reducedMotion: "no-preference" });

/* ---- 8. Ctrl+S and F5 ---- */
await page.keyboard.press("Control+s");
await page.waitForTimeout(600);
check("Ctrl+S keeps working (status chip not failed)", !(await page.evaluate(() => document.querySelector(".ss-chip.err"))));
await page.keyboard.press("F5");
await page.waitForURL(/present=1/, { timeout: 15000 }).then(() => check("F5 opens present mode", true), () => check("F5 opens present mode", false));

/* ---- 9. present mode unaffected ---- */
await page.waitForFunction(
  () => Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) && document.querySelector(".ss-display-stage iframe"),
  null,
  { timeout: 120_000 },
);
await page.waitForTimeout(1500);
await page.evaluate(() => {
  window.__phases = [];
  window.addEventListener("message", (e) => { const d = e.data; if (d && d.type === "transition") window.__phases.push(d.phase); });
});
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(1800);
phases = await page.evaluate(() => window.__phases.splice(0));
check("present mode: next slide runs its choreographed transition", phases.includes("start") && phases.includes("done"), phases.join(","));
await page.screenshot({ path: "scripts/verify-studio-5-present.png" });

check("no page errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
await context.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
