#!/usr/bin/env node
/**
 * QR / phone-remote panel behaviour checks against a mocked desktop bridge
 * (window.cefQuery): running → log drawer → interface switch → Stop → Start →
 * Esc, then the present-mode variant. Needs the dev server on :3111
 * (next dev -p 3111) and Chrome at the default path.
 *
 * Run: node scripts/qr-verify.mjs   (screenshots in scripts/shots/)
 */
import { chromium } from "playwright-core";
const BASE_URL = "http://localhost:3111";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--disable-gpu"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" && !/socket\.io|WebSocket|favicon/.test(m.text())) errors.push(m.text()); });
let status = { status: "running", port: 8765, addresses: [{ address: "192.168.1.42", iface: "wlan0", display: "Wi-Fi" }, { address: "10.0.0.7", iface: "eth0", display: "Ethernet" }], selectedAddress: "192.168.1.42", error: null };
const calls = [];
await page.exposeFunction("__mockCefQuery", async (request) => {
  const req = JSON.parse(request);
  if (req.cmd === "hello") return JSON.stringify({ app: "chasse-desktop", version: "1.8.0", capabilities: ["sync"] });
  if (req.cmd) return JSON.stringify({ code: "UNSUPPORTED", message: req.cmd });
  calls.push(req.action);
  let data = { ok: true };
  switch (req.action) {
    case "getBridgeInfo": data = { trusted: true, version: "1.8.0", platform: "windows", appUrl: BASE_URL }; break;
    case "getServerStatus": data = status; break;
    case "getServerLog": data = { lines: [{ ts: 1, level: "info", text: "listening on 0.0.0.0:8765" }, { ts: 2, level: "error", text: "phone 10.0.0.9 dropped: timeout" }] }; break;
    case "joinRoom": data = { state: { deckId: req.payload?.deckId || "", slideId: null, index: 0, step: 0, steps: 1, order: req.payload?.slides || [], note: null, updatedAt: Date.now() }, token: "k7f2q9x1" }; break;
    case "stopServer": status = { ...status, status: "stopped" }; break;
    case "startServer": status = { ...status, status: "running" }; break;
    case "selectAddress": status = { ...status, selectedAddress: req.payload.address }; data = { selectedAddress: req.payload.address }; break;
  }
  return JSON.stringify({ id: req.id ?? null, ok: true, data });
});
await page.addInitScript(`window.cefQuery = function ({ request, onSuccess, onFailure }) { window.__mockCefQuery(request).then((j) => onSuccess(j), (e) => onFailure(-1, String(e))); };`);
const pass = (n, ok, d = "") => console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? "  — " + d : ""}`);

await page.goto(`${BASE_URL}/?deck=nav-21`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelectorAll(".ss-thumb-item").length > 0 && !document.getElementById("ss-app-root")?.hasAttribute("inert"), null, { timeout: 120000 });
await page.waitForTimeout(600);
await page.getByTitle("Open QR panel").click();
const card = page.locator(".ss-qr-card");
await card.waitFor({ state: "visible" });
await page.waitForTimeout(900);
pass("running: QR shown", await card.locator(".ss-qr-tile img").count() === 1);
pass("running: pill", (await card.locator(".ss-qr-pill").innerText()).trim() === "RUNNING");

await card.locator(".ss-qr-foot-btn").click();
await page.waitForTimeout(250);
pass("log drawer opens with lines", await card.locator(".ss-qr-log-line").count() === 2);
await card.screenshot({ path: "scripts/shots/qr-interact-log.png" });

await card.locator(".ss-qr-iface").nth(1).click();
await page.waitForTimeout(400);
const url = await card.locator(".ss-qr-url-text").innerText();
pass("switch interface → QR url follows", url.startsWith("http://10.0.0.7:8765/"), url);
pass("selectAddress reached the bridge", calls.includes("selectAddress"));

await card.getByRole("button", { name: "Stop" }).click();
await page.waitForTimeout(1200);
pass("stop → empty tile + Start button", (await card.locator(".ss-qr-tile.is-empty").count()) === 1 && (await card.getByRole("button", { name: "Start server" }).count()) === 1);
pass("stop: pill", (await card.locator(".ss-qr-pill").innerText()).trim() === "STOPPED");
await card.screenshot({ path: "scripts/shots/qr-interact-stopped.png" });

await card.getByRole("button", { name: "Start server" }).click();
await page.waitForTimeout(1200);
pass("start → QR back", await card.locator(".ss-qr-tile img").count() === 1);

await page.keyboard.press("Escape");
await page.waitForTimeout(300);
pass("Esc closes the panel", (await page.locator(".ss-qr-card").count()) === 0);

/* present mode (absolute backdrop) */
await page.goto(`${BASE_URL}/?deck=nav-21&present=1`, { waitUntil: "domcontentloaded" }).catch(() => {});
await page.waitForTimeout(2500);
await page.keyboard.press("q");
await page.waitForTimeout(900);
const inPresent = await page.locator(".ss-qr-card").count();
if (inPresent) await page.screenshot({ path: "scripts/shots/qr-present-full.png" });
pass("present mode: panel opens with Q", inPresent === 1, inPresent ? "" : "URL may differ — check PresentView route");
pass("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await browser.close();
