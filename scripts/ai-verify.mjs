#!/usr/bin/env node
/**
 * AI feature (phase 1) behaviour checks — drives the real editor in headless
 * Chromium against a server started with AI_PROVIDER=mock (MOCK_AI_BROKEN=1
 * makes the first "write new" answer broken so the repair loop is exercised).
 *
 *   edit the open slide from the editor's AI button → buffer updated, saved
 *   to disk, snapshot taken · "Write with AI…" adds a slide and generates it
 *   (first answer broken → repaired → 2 calls) · theme edit through the same
 *   dialog · a filmstrip "Rewrite with AI…" opens the dialog on that slide
 *
 * Run: node scripts/ai-verify.mjs   (env NAV_BASE_URL, NAV_DECK, CHROME_BIN)
 * The deck is MODIFIED — point NAV_DECK at a throwaway copy.
 */
import { chromium } from "playwright-core";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.NAV_BASE_URL || "http://localhost:3100";
const DECK = process.env.NAV_DECK || "ai-verify-tmp";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DECK_DIR = join("decks", DECK);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chasse-ai-verify-")), {
  executablePath: CHROME,
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ["--no-first-run", "--disable-gpu"],
});
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  // the dnd-kit `DndDescribedBy-N` hydration note is a pre-existing dev-mode
  // warning of the filmstrip (StrictMode double render), not an AI error
  if (m.type() === "error" && !/socket\.io|WebSocket|DndDescribedBy/.test(m.text())) errors.push(m.text());
});

const booted = () =>
  page.waitForFunction(
    () =>
      document.querySelectorAll(".ss-thumb-item").length > 0 &&
      Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) &&
      !document.getElementById("ss-app-root")?.hasAttribute("inert"),
    null,
    { timeout: 180_000 },
  );
const openDeck = async () => {
  await page.goto(`${BASE_URL}/?deck=${encodeURIComponent(DECK)}`, { waitUntil: "domcontentloaded" });
  await booted();
  await page.waitForTimeout(800);
};
const editorText = () => page.evaluate(() => document.querySelector(".ss-codepane .cm-content")?.textContent ?? "");
const dialog = () => page.locator("[role=dialog]:has-text('with AI')");
const toastText = async () => (await page.locator("[role=status], [data-radix-toast-viewport] li, .toast, [data-state=open][role=status]").allTextContents()).join(" | ");
const lastToast = () => page.evaluate(() => Array.from(document.querySelectorAll("li[role=status], [data-radix-collection-item]")).map((e) => e.textContent).join(" | "));
const waitSaved = async (path, needle) => {
  for (let i = 0; i < 60; i++) {
    const full = join(DECK_DIR, path);
    if (existsSync(full) && readFileSync(full, "utf8").includes(needle)) return true;
    await page.waitForTimeout(250);
  }
  return false;
};

/* ---- 1. edit the open slide from the editor's AI button ---- */
await openDeck();
await page.click(".ss-code-tab:has-text('Slide')");
await page.waitForTimeout(500);
const selId = await page.evaluate(() => document.querySelector(".ss-thumb-item.sel")?.getAttribute("data-id") ?? null);
const slidePath = await page.evaluate(() => Array.from(document.querySelectorAll(".ss-codepane-head .ss-label")).map((e) => e.textContent).find((t) => /^slides\//.test(t ?? "")) ?? "");
check("a slide file is open in the editor", /^slides\/.+\.tsx$/.test(slidePath), slidePath || `sel=${selId}`);
const beforeText = await editorText();
await page.click('button[title="Edit or rewrite this file with AI"]');
await dialog().waitFor({ state: "visible", timeout: 10_000 });
check("AI dialog opens on the open slide in edit mode", (await dialog().textContent()).includes("Edit slide with AI") && (await dialog().textContent()).includes(slidePath));
await page.fill("#ss-ai-instruction", "make the headline shorter");
await page.click("[role=dialog] button:has-text('Rewrite')");
await dialog().waitFor({ state: "hidden", timeout: 60_000 });
await page.waitForTimeout(400);
const afterText = await editorText();
check("editor buffer replaced with the model's edit", afterText.includes("AI edit: make the headline shorter") && afterText !== beforeText);
check("the rest of the file is kept (edit, not rewrite)", afterText.includes(beforeText.slice(0, 60)));
check("edited slide autosaved to disk", await waitSaved(slidePath, "AI edit: make the headline shorter"), slidePath);
const snaps = await fetch(`${BASE_URL}/api/decks/${encodeURIComponent(DECK)}/snapshots`).then((r) => r.json()).then((j) => j.snapshots ?? j.names ?? j).catch(() => []);
check("a snapshot was taken before the edit", JSON.stringify(snaps).includes("ai-slide"), JSON.stringify(snaps).slice(0, 120) || "none");
await page.screenshot({ path: "scripts/verify-ai-1-edited.png" });

/* ---- 2. "Write with AI…" adds a slide and generates it (broken first answer → repaired) ---- */
const countBefore = await page.locator(".ss-thumb-item").count();
await page.click('button[title="Add slide"]');
await page.click("[role=menuitem]:has-text('Write with AI')");
await dialog().waitFor({ state: "visible", timeout: 10_000 });
check("dialog opens in generate mode for the new slide", (await dialog().textContent()).includes("Generate slide with AI"));
await page.fill("#ss-ai-instruction", "Why now: three reasons");
await page.click("[role=dialog] button:has-text('Bullets')");
await page.click("[role=dialog] button:has-text('Generate')");
await dialog().waitFor({ state: "hidden", timeout: 90_000 });
await page.waitForTimeout(500);
const countAfter = await page.locator(".ss-thumb-item").count();
check("a new slide was added", countAfter === countBefore + 1, `${countBefore} → ${countAfter}`);
// MOCK_AI_BROKEN=1: the first answer is a broken file ("oops", a hex colour,
// a syntax error) → lint/compile fail → the repair answer is the mock's
// known-good slide (its title is the deck title, not the instruction)
const genText = await editorText();
check("generated slide is in the editor (repaired after the broken first answer)", /export default function Slide/.test(genText) && !genText.includes("oops") && !genText.includes("#fff"));
const toast = await lastToast().catch(() => "");
check("toast reports the repair (2 calls)", /2 calls/.test(toast), toast.slice(0, 160));
const newPath = await page.evaluate(() => Array.from(document.querySelectorAll(".ss-codepane-head .ss-label")).map((e) => e.textContent).find((t) => /^slides\//.test(t ?? "")) ?? "");
check("generated slide autosaved to disk", newPath && (await waitSaved(newPath, "export default function Slide")) && !readFileSync(join(DECK_DIR, newPath), "utf8").includes("oops"), newPath);
await page.screenshot({ path: "scripts/verify-ai-2-generated.png" });

/* ---- 3. theme edit through the same dialog ---- */
await page.click(".ss-code-tab:has-text('Theme')");
await page.waitForTimeout(500);
await page.click('button[title="Edit or rewrite this file with AI"]');
await dialog().waitFor({ state: "visible", timeout: 10_000 });
check("dialog targets theme.css from the Theme tab", (await dialog().textContent()).includes("Edit theme with AI") && (await dialog().textContent()).includes("theme.css"));
await page.fill("#ss-ai-instruction", "warmer accent");
await page.click("[role=dialog] button:has-text('Rewrite')");
await dialog().waitFor({ state: "hidden", timeout: 60_000 });
check("theme.css updated and saved", await waitSaved("theme.css", "AI edit: warmer accent"));

/* ---- 4. filmstrip context menu → rewrite that slide ---- */
const firstThumb = page.locator(".ss-thumb-item").first();
await firstThumb.click({ button: "right" });
await page.click("[role=menuitem]:has-text('Rewrite with AI')");
await dialog().waitFor({ state: "visible", timeout: 10_000 });
const ctxText = await dialog().textContent();
check("context menu opens the dialog on that slide", ctxText.includes("Edit slide with AI") && /slides\//.test(ctxText));
await page.keyboard.press("Escape");
await dialog().waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
check("Escape closes the dialog without changes", !(await dialog().isVisible().catch(() => false)));

/* ---- 5. no page errors ---- */
check("no page errors during the run", errors.length === 0, errors.slice(0, 3).join(" | "));

await context.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
