#!/usr/bin/env node
/**
 * Phase 0 spike (AI_FEATURE_PLAN.md §11): drive the real AI route against a
 * running studio server and MEASURE what the free tier actually gives us —
 * tokens in/out per call, time per call, compile success, repair rate, and
 * every 429 with the wait the provider asked for.
 *
 *   GROQ_API_KEY=gsk_… node scripts/ai-spike.mjs [--url http://localhost:3000] [--decks 1] [--slides 5] [--out scripts/ai-spike-report.json]
 *
 * Without a key, start the server with AI_PROVIDER=mock to exercise the
 * plumbing only (the numbers are then meaningless for the plan).
 */
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1] ?? "1"] : [])).filter((x) => x.length));
const URL_BASE = (args.url || process.env.SS_URL || "http://localhost:3000").replace(/\/$/, "");
const DECKS = Number(args.decks || 1);
const SLIDES = Number(args.slides || 5);
const OUT = args.out || "scripts/ai-spike-report.json";
const KEY = process.env.GROQ_API_KEY || "";

const TOPICS = [
  "Launching a code-first presentation studio",
  "Quarterly engineering review for a payments team",
  "Why remote onboarding takes two minutes",
  "A field guide to coral reef restoration",
  "Teaching recursion to first-year students",
];
const LAYOUTS = ["title", "section", "bullets", "code", "quote", "bullets", "section", "bullets", "quote", "end"];

const report = { startedAt: new Date().toISOString(), url: URL_BASE, decks: [], calls: [], waits: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ai(body) {
  for (let attempt = 0; ; attempt++) {
    const t0 = Date.now();
    const res = await fetch(`${URL_BASE}/api/ai/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(KEY ? { "x-ai-key": KEY } : {}) },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    const ms = Date.now() - t0;
    if (json.ok) {
      report.calls.push({ mode: body.mode, path: body.path, ms, usage: json.usage, limits: json.limits, promptEstimate: json.promptEstimate, model: json.model, issues: json.issues.length });
      return json;
    }
    if (json.status === 429 && attempt < 4) {
      const wait = Math.max(1000, json.retryAfterMs ?? 15000);
      report.waits.push({ path: body.path, wait, limits: json.limits, error: json.error });
      console.log(`  429 — waiting ${Math.ceil(wait / 1000)} s (${json.error})`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${json.status} ${json.error}`);
  }
}

async function compile(path, code) {
  const res = await fetch(`${URL_BASE}/api/compile`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: { [path]: code }, entry: path }) });
  const j = await res.json();
  return j.ok ? null : j.error || "compile failed";
}

for (let d = 0; d < DECKS; d++) {
  const title = TOPICS[d % TOPICS.length];
  const slides = Array.from({ length: SLIDES }, (_, i) => ({ id: `s${String(i + 1).padStart(2, "0")}`, label: `${LAYOUTS[i % LAYOUTS.length]} slide ${i + 1}` }));
  const brief = { title, mode: "dark", slides, themeVars: ["--acc", "--acc2", "--ink", "--ink2", "--mut", "--line", "--card", "--card2", "--bg", "--fd", "--fb", "--fm"] };
  const deck = { title, slides: [] };
  console.log(`\nDeck ${d + 1}/${DECKS}: ${title}`);
  for (let i = 0; i < SLIDES; i++) {
    const path = `slides/${slides[i].id}.tsx`;
    const layout = LAYOUTS[i % LAYOUTS.length];
    const t0 = Date.now();
    let mode = "generate";
    let current;
    let error;
    let repairs = 0;
    let ok = false;
    let code = "";
    for (;;) {
      const r = await ai({ kind: "slide", mode, path, brief, layout, instruction: `${layout} slide ${i + 1} of a deck titled "${title}"`, current, error });
      code = r.code;
      let problem = r.issues.length ? `Lint:\n- ${r.issues.join("\n- ")}` : await compile(path, code);
      if (!problem) {
        ok = true;
        break;
      }
      if (repairs >= 2) {
        error = problem;
        break;
      }
      repairs++;
      mode = "repair";
      current = code;
      error = problem;
    }
    const ms = Date.now() - t0;
    deck.slides.push({ path, layout, ok, repairs, ms, error: ok ? undefined : error, chars: code.length });
    console.log(`  ${path} ${layout.padEnd(8)} ${ok ? "ok " : "FAIL"} repairs=${repairs} ${(ms / 1000).toFixed(1)}s`);
  }
  report.decks.push(deck);
}

const calls = report.calls;
const sum = (k) => calls.reduce((a, c) => a + (c.usage?.[k] ?? 0), 0);
report.summary = {
  calls: calls.length,
  promptTokens: sum("promptTokens"),
  completionTokens: sum("completionTokens"),
  totalTokens: sum("totalTokens"),
  avgPromptTokens: calls.length ? Math.round(sum("promptTokens") / calls.length) : 0,
  avgCompletionTokens: calls.length ? Math.round(sum("completionTokens") / calls.length) : 0,
  avgMs: calls.length ? Math.round(calls.reduce((a, c) => a + c.ms, 0) / calls.length) : 0,
  slides: report.decks.flatMap((d) => d.slides).length,
  slidesOk: report.decks.flatMap((d) => d.slides).filter((s) => s.ok).length,
  repairs: report.decks.flatMap((d) => d.slides).reduce((a, s) => a + s.repairs, 0),
  waits429: report.waits.length,
  waitedMs: report.waits.reduce((a, w) => a + w.wait, 0),
  /** did the provider's remaining-tokens drop by more than prompt+completion? then hidden reasoning counts */
  firstTwoCalls: calls.slice(0, 2).map((c) => ({ usage: c.usage, remainingTokens: c.limits?.remainingTokens })),
};
report.finishedAt = new Date().toISOString();
const fs = await import("node:fs");
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log("\nSummary:", report.summary);
console.log(`Report written to ${OUT}`);
