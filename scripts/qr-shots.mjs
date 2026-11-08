#!/usr/bin/env node
/**
 * Screenshots of the QR / server panel in every shape it can take:
 *   browser mode (real sync state of this dev server), and the desktop-app
 *   shapes via a mocked window.cefQuery (stopped · starting · running ·
 *   error · untrusted · two interfaces), each in dark and light theme.
 *
 * Run: node scripts/qr-shots.mjs   (env NAV_BASE_URL default :3111, NAV_DECK nav-21, CHROME_BIN)
 * Output: scripts/shots/qr-<shape>-<theme>.png
 */
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.NAV_BASE_URL || "http://localhost:3111";
const DECK = process.env.NAV_DECK || "nav-21";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--disable-gpu"] });

const booted = (page) =>
  page.waitForFunction(
    () =>
      document.querySelectorAll(".ss-thumb-item").length > 0 &&
      Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) &&
      !document.getElementById("ss-app-root")?.hasAttribute("inert"),
    null,
    { timeout: 120_000 },
  );

async function shoot(page, name) {
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-ss-theme", t), theme);
    await page.waitForTimeout(250);
    const card = page.locator(".ss-qr-card");
    await card.screenshot({ path: `scripts/shots/qr-${name}-${theme}.png` });
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-ss-theme", "dark"));
  const box = await page.locator(".ss-qr-card").boundingBox();
  console.log(`shot ${name}: card ${Math.round(box.width)}x${Math.round(box.height)}`);
}

async function openPanel(page) {
  await page.goto(`${BASE_URL}/?deck=${encodeURIComponent(DECK)}`, { waitUntil: "domcontentloaded" });
  await booted(page);
  await page.waitForTimeout(600);
  await page.getByTitle("Open QR panel").click();
  await page.locator(".ss-qr-card").waitFor({ state: "visible" });
  await page.waitForTimeout(900);
}

/* ---------- browser mode (whatever this dev server's sync state is) ---------- */
if (!ONLY || ONLY.includes("browser")) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await openPanel(page);
  await shoot(page, "browser");
  await page.screenshot({ path: "scripts/shots/qr-browser-full.png" });
  await ctx.close();
}

/* ---------- desktop shapes (mock bridge) ---------- */
const ADDR_ONE = [{ address: "192.168.1.42", iface: "wlan0", display: "Wi-Fi" }];
const ADDR_TWO = [
  { address: "192.168.1.42", iface: "wlan0", display: "Wi-Fi" },
  { address: "192.168.56.1", iface: "vboxnet0", display: "VirtualBox Host-Only", virtual: true },
];
const LOGS = [
  { ts: 1, level: "info", text: "server listening on 0.0.0.0:8765" },
  { ts: 2, level: "info", text: "deck session nav-21 opened (token e2e…)" },
  { ts: 3, level: "warn", text: "interface vboxnet0 looks virtual — deprioritised" },
];
const shapes = [
  { name: "desktop-stopped", trusted: true, status: { status: "stopped", port: 8765, addresses: ADDR_ONE, selectedAddress: "192.168.1.42", error: null } },
  { name: "desktop-starting", trusted: true, status: { status: "starting", port: 8765, addresses: ADDR_ONE, selectedAddress: "192.168.1.42", error: null } },
  { name: "desktop-running", trusted: true, status: { status: "running", port: 8765, addresses: ADDR_TWO, selectedAddress: "192.168.1.42", error: null }, logs: LOGS, remotes: 2 },
  { name: "desktop-error", trusted: true, status: { status: "error", port: 8765, addresses: ADDR_ONE, selectedAddress: "192.168.1.42", error: "bind 0.0.0.0:8765: address already in use (EADDRINUSE)" } },
  { name: "desktop-untrusted", trusted: false, status: null },
];
for (const shape of shapes) {
  if (ONLY && !ONLY.includes(shape.name)) continue;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const running = shape.status?.status === "running";
  await page.exposeFunction("__mockCefQuery", async (request) => {
    const req = JSON.parse(request);
    if (req.cmd === "hello") return JSON.stringify({ app: "chasse-desktop", version: "1.8.0", capabilities: ["sync"] });
    if (req.cmd) return JSON.stringify({ code: "UNSUPPORTED", message: `mock: ${req.cmd}` });
    let data;
    switch (req.action) {
      case "getBridgeInfo": data = { trusted: shape.trusted, version: "1.8.0", platform: "windows", appUrl: "http://localhost:3000" }; break;
      case "getServerStatus": data = shape.status; break;
      case "getServerLog": data = { lines: shape.logs ?? [] }; break;
      case "joinRoom": data = {
        state: { deckId: req.payload?.deckId || "", slideId: null, index: 0, step: 0, steps: 1, order: req.payload?.slides || [], note: null, updatedAt: Date.now() },
        token: running ? "k7f2q9x1" : null, remotes: shape.remotes ?? 0,
      }; break;
      default: data = { ok: true };
    }
    return JSON.stringify({ id: req.id ?? null, ok: true, data });
  });
  await page.addInitScript(`
    window.cefQuery = function ({ request, onSuccess, onFailure }) {
      window.__mockCefQuery(request).then((json) => onSuccess(json), (e) => onFailure(-1, String(e)));
    };
  `);
  await openPanel(page);
  if (shape.remotes) {
    await page.evaluate((n) => window.__chasseDesktop?._handleEvent(JSON.stringify({ type: "sync-presence", deckId: "nav-21", remotes: n })), shape.remotes);
    await page.waitForTimeout(200);
  }
  await shoot(page, shape.name);
  if (shape.name === "desktop-running") await page.screenshot({ path: "scripts/shots/qr-desktop-running-full.png" });
  await ctx.close();
}
await browser.close();
