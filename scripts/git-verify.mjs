#!/usr/bin/env node
/**
 * End-to-end checks for the toolbar git button (decks/git-demo must be a git
 * repository whose `origin` is a local bare repository — see the setup in
 * worklog "git-button-1"). Drives the real editor in headless Chromium:
 *
 *   button hidden for a deck that is not in a repo / is git-ignored
 *   button shown for the repo deck, popover shows branch/remote/changes
 *   Commit & push → the bare remote receives "chasse: update <date time>"
 *   nothing to publish → action disabled
 *   no remote → clear NO_REMOTE outcome (committed locally)
 *   remote ahead → clear REJECTED outcome, nothing lost
 *
 * Run: node scripts/git-verify.mjs   (env NAV_BASE_URL, GIT_REMOTE, CHROME_BIN)
 */
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE_URL = process.env.NAV_BASE_URL || "http://localhost:3100";
const CHROME = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DECK_DIR = join(process.cwd(), "decks", "git-demo");
const REMOTE = process.env.GIT_REMOTE || execFileSync("git", ["remote", "get-url", "origin"], { cwd: DECK_DIR, encoding: "utf8" }).trim();
const git = (args, cwd = DECK_DIR) => execFileSync("git", ["-c", "user.name=verify", "-c", "user.email=verify@example.com", ...args], { cwd, encoding: "utf8" }).trim();

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chasse-git-")), {
  executablePath: CHROME,
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ["--no-first-run", "--disable-gpu"],
});
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

const booted = () =>
  page.waitForFunction(
    () =>
      document.querySelectorAll(".ss-thumb-item").length > 0 &&
      Array.from(document.querySelectorAll(".ss-splash")).every((el) => getComputedStyle(el).display === "none" || el.classList.contains("ss-splash--leaving")) &&
      !document.getElementById("ss-app-root")?.hasAttribute("inert"),
    null,
    { timeout: 180_000 },
  );
const openDeck = async (id) => {
  await page.goto(`${BASE_URL}/?deck=${id}`, { waitUntil: "domcontentloaded" });
  await booted();
  await page.waitForTimeout(1500);
};
const gitBtn = () => page.$(".ss-git-btn");
const openPopover = async () => {
  if (!(await page.$(".ss-git-pop"))) {
    await page.click(".ss-git-btn");
    await page.waitForSelector(".ss-git-pop", { timeout: 10_000 });
  }
  // the popover re-reads the status when it opens — wait until that finished
  await page.waitForTimeout(150);
  await page.waitForFunction(() => { const p = document.querySelector(".ss-git-pop"); return p && !p.hasAttribute("data-checking"); }, null, { timeout: 20_000 });
  await page.waitForTimeout(150);
};
const closePopover = async () => {
  if (!(await page.$(".ss-git-pop"))) return;
  await closePopover();
  await page.waitForFunction(() => !document.querySelector(".ss-git-pop"), null, { timeout: 3000 }).catch(async () => {
    await page.mouse.click(700, 60);
    await page.waitForFunction(() => !document.querySelector(".ss-git-pop"), null, { timeout: 3000 }).catch(() => {});
  });
  await page.waitForTimeout(150);
};
const popText = () => page.evaluate(() => document.querySelector(".ss-git-pop")?.innerText ?? "");
const publishAndWait = async () => {
  await page.click(".ss-git-pop .ss-btn-acc");
  await page.waitForFunction(() => document.querySelector(".ss-git-pop .ss-git-result"), null, { timeout: 120_000 });
  await page.waitForTimeout(400);
  return popText();
};

/* ---- hidden for non-repo decks ---- */
await openDeck("nav-21");
check("button hidden for a deck outside a repo (git-ignored folder)", !(await gitBtn()));

/* ---- shown for the repo deck ---- */
await openDeck("git-demo");
await page.waitForSelector(".ss-git-btn", { timeout: 20_000 }).catch(() => {});
check("button shown for the repo deck", Boolean(await gitBtn()), await page.evaluate(() => document.querySelector(".ss-git-btn")?.textContent?.trim()));
await openPopover();
let text = await popText();
check("popover shows the branch", /master|main/.test(text));
check("popover shows the remote", /git-demo-remote/.test(text));
check("clean tree → action disabled", await page.evaluate(() => document.querySelector(".ss-git-pop .ss-btn-acc")?.disabled === true));
await page.screenshot({ path: "scripts/verify-git-1-clean.png" });
await closePopover();

/* ---- a change → listed → commit & push lands on the remote ---- */
appendFileSync(join(DECK_DIR, "notes", "s01.md"), `\nEdited by git-verify ${new Date().toISOString()}\n`);
writeFileSync(join(DECK_DIR, "notes", "new-note.md"), "# new\n");
await page.waitForTimeout(500);
await openPopover();
text = await popText();
check("changed files listed with status letters", /notes\/s01\.md/.test(text) && /notes\/new-note\.md/.test(text) && /2 changed files/.test(text), text.split("\n").slice(0, 8).join(" | "));
check("button badge shows pending count", (await page.evaluate(() => document.querySelector(".ss-git-badge")?.textContent)) === "2");
await page.screenshot({ path: "scripts/verify-git-2-changes.png" });
const beforeSha = git(["--git-dir", REMOTE, "rev-parse", "HEAD"], process.cwd());
text = await publishAndWait();
const remoteSubject = git(["--git-dir", REMOTE, "log", "-1", "--format=%s"], process.cwd());
const remoteSha = git(["--git-dir", REMOTE, "rev-parse", "HEAD"], process.cwd());
check("Commit & push → success message", /Pushed/.test(text), text.split("\n").find((l) => /Pushed/.test(l)));
check("remote received a new commit", remoteSha !== beforeSha, remoteSha.slice(0, 7));
check("commit message is chasse: update <date time>", /^chasse: update \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(remoteSubject), remoteSubject);
check("working tree clean afterwards", git(["status", "--porcelain"]) === "");
await page.screenshot({ path: "scripts/verify-git-3-pushed.png" });
await closePopover();

/* ---- no remote → committed locally, explained ---- */
git(["remote", "remove", "origin"]);
appendFileSync(join(DECK_DIR, "notes", "s02.md"), `\nno-remote edit ${Date.now()}\n`);
await page.waitForTimeout(300);
await openPopover();
text = await popText();
check("no remote → warning in the popover", /No remote configured/.test(text));
text = await publishAndWait();
check("no remote → committed locally with a next step", /Committed locally as [0-9a-f]+/.test(text) && /git remote add origin/.test(text), text.split("\n").find((l) => /Committed locally/.test(l)));
await page.screenshot({ path: "scripts/verify-git-4-no-remote.png" });
await closePopover();
git(["remote", "add", "origin", REMOTE]);
git(["fetch", "-q", "origin"]);
git(["branch", "-q", "--set-upstream-to=origin/" + git(["branch", "--show-current"])]);

/* ---- remote ahead → rejected, explained, nothing lost ---- */
const clone = mkdtempSync(join(tmpdir(), "chasse-git-clone-"));
git(["clone", "-q", REMOTE, clone], process.cwd());
writeFileSync(join(clone, "notes", "remote-edit.md"), "# from elsewhere\n");
git(["add", "-A"], clone);
git(["commit", "-q", "-m", "remote edit"], clone);
git(["push", "-q"], clone);
appendFileSync(join(DECK_DIR, "notes", "s03.md"), `\nlocal edit ${Date.now()}\n`);
await page.waitForTimeout(300);
await openPopover();
text = await publishAndWait();
check("remote ahead → push rejected with a pull hint", /Pull \(or rebase\)/.test(text) && /Committed locally/.test(text), text.split("\n").find((l) => /Pull/.test(l)));
check("local commit kept after the rejected push", git(["status", "--porcelain"]) === "" && /chasse: update/.test(git(["log", "-1", "--format=%s"])));
await page.screenshot({ path: "scripts/verify-git-5-rejected.png" });
await closePopover();
// reconcile so the fixture stays usable
git(["pull", "-q", "--rebase"]);
git(["push", "-q"]);

/* ---- toolbar otherwise intact ---- */
check("Present / QR / Export buttons still present", await page.evaluate(() => ["Present", "QR", "Export"].every((t) => Array.from(document.querySelectorAll(".ss-topbar .ss-btn")).some((b) => b.textContent?.includes(t)))));
check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
await context.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
