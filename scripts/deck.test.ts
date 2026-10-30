/**
 * Unit tests for src/lib/ai/deck.ts — pure orchestration, fake IO.
 *
 * Run with:
 *   npm run test:ai
 *   — which uses node --experimental-strip-types + ts-loader.mjs so relative
 *   extensionless imports resolve.
 *
 * AI_FEATURE_PLAN.md §3, §6 coverage:
 *   - stop (cancelled)
 *   - resume after stop at next pending slide
 *   - daily limit → pause with "daily-limit" reason
 *   - failed slide → placeholder written, loop continues
 *   - theme call: skipped on failure, deck continues
 *   - done state after all slides finish
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  runDeck,
  newRunState,
  runSummary,
  isResumable,
  placeholderSlide,
  estimateMinutes,
  type DeckRunIo,
  type DeckRunPlan,
  type DeckRunTaskResult,
} from "../src/lib/ai/deck.ts";
import type { AiRunState, OutlineItem } from "../src/lib/ai/types.ts";

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/** one bullet-slide outline item */
function item(title: string, i: number): OutlineItem {
  return {
    title,
    layout: i === 0 ? "title" : i === 99 ? "end" : "bullets",
    points: ["Point A", "Point B"],
    notes: `Speaker note for ${title}`,
    needsVisual: "none",
  };
}

function plan(n: number, opts: Partial<DeckRunPlan> = {}): DeckRunPlan {
  return {
    prompt: "A test deck",
    theme: false,
    replace: [],
    outline: Array.from({ length: n }, (_, i) => item(`Slide ${i + 1}`, i)),
    ...opts,
  };
}

/** happy-path task result */
function okResult(slideId?: string): DeckRunTaskResult {
  return {
    code: `export default function Slide() { return <div>ok</div>; }`,
    attempts: 1,
    usage: { promptTokens: 100, completionTokens: 200, totalTokens: 300 },
    provider: "mock",
  };
}

/** build a fake IO object; override individual methods per test */
function fakeIo(overrides: Partial<DeckRunIo> = {}): { io: DeckRunIo; log: string[] } {
  const log: string[] = [];
  let slideCounter = 0;
  const io: DeckRunIo = {
    runTask: async (task) => {
      log.push(`runTask:${task.kind}:${task.path}`);
      return okResult(task.slideId);
    },
    snapshot: async (tag) => {
      log.push(`snapshot:${tag}`);
      return `snap-${tag}`;
    },
    addSlide: async ({ template, label }) => {
      const id = `s${++slideCounter}`;
      log.push(`addSlide:${id}:${label}`);
      return id;
    },
    deleteSlide: async (id) => {
      log.push(`deleteSlide:${id}`);
    },
    writeFile: async (path, _code, slideId) => {
      log.push(`writeFile:${path}${slideId ? `:${slideId}` : ""}`);
    },
    saveState: async (state) => {
      log.push(`saveState:${state?.status ?? "null"}:next=${state?.next ?? "?"}`);
    },
    ...overrides,
  };
  return { io, log };
}

const OPTS = {
  deckTitle: "Test deck",
  now: () => new Date("2026-01-01T00:00:00Z"),
};

/* ------------------------------------------------------------------ */
/* newRunState                                                         */
/* ------------------------------------------------------------------ */

test("newRunState initialises a paused run with pending slides", () => {
  const p = plan(3);
  const state = newRunState(p);
  assert.equal(state.status, "paused");
  assert.equal(state.outline.length, 3);
  assert.ok(state.outline.every((o) => o.state === "pending" && o.slideId === null));
  assert.equal(state.next, 0);
  assert.equal(state.snapshot, null);
  assert.equal(state.theme, false);
  assert.equal(state.themeDone, false);
});

/* ------------------------------------------------------------------ */
/* happy path: all slides succeed                                      */
/* ------------------------------------------------------------------ */

test("runDeck: happy path — all slides done, usage accumulated", async () => {
  const p = plan(3);
  const state = newRunState(p);
  const { io } = fakeIo();
  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "done");
  assert.equal(result.next, 3);
  assert.ok(result.outline.every((o) => o.state === "done"));
  const s = runSummary(result);
  assert.equal(s.done, 3);
  assert.equal(s.failed, 0);
  assert.equal(s.pending, 0);
  // usage should be 3× the mock result
  assert.equal(result.usage.totalTokens, 900);
  assert.equal(result.provider, "mock");
});

test("runDeck: snapshot is taken on first run and reused on resume", async () => {
  const p = plan(2);
  const state = newRunState(p);
  const { io, log } = fakeIo();
  await runDeck(state, io, OPTS);
  const snaps = log.filter((l) => l.startsWith("snapshot:"));
  assert.equal(snaps.length, 1, "exactly one snapshot taken");
  assert.ok(state.snapshot?.startsWith("snap-"));
});

/* ------------------------------------------------------------------ */
/* stop / resume                                                       */
/* ------------------------------------------------------------------ */

test("runDeck: stop after first slide → paused + pausedReason=stopped", async () => {
  const p = plan(3);
  const state = newRunState(p);
  let calls = 0;
  const { io } = fakeIo({
    runTask: async (task) => {
      calls++;
      if (calls > 1) {
        const e = new Error("Cancelled.");
        (e as unknown as { cancelled: boolean }).cancelled = true;
        throw e;
      }
      return okResult(task.slideId);
    },
  });
  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "paused");
  assert.equal(result.pausedReason, "stopped");
  assert.equal(result.outline[0].state, "done");
  assert.equal(result.outline[1].state, "pending"); // not processed
  assert.equal(result.outline[2].state, "pending");
});

test("runDeck: resume picks up at first pending slide", async () => {
  // manually set slide 0 done, slide 1 pending, slide 2 pending
  const p = plan(3);
  const state = newRunState(p);
  state.status = "paused";
  state.outline[0].state = "done";
  state.outline[0].slideId = "s1";
  state.next = 1;
  state.snapshot = "snap-existing";

  const { io, log } = fakeIo();
  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "done");
  // addSlide should only have been called twice (slides 1 + 2)
  const adds = log.filter((l) => l.startsWith("addSlide:"));
  assert.equal(adds.length, 2, "resume skips slide 0 which is already done");
  // no new snapshot taken (state.snapshot was already set)
  const snaps = log.filter((l) => l.startsWith("snapshot:"));
  assert.equal(snaps.length, 0);
});

/* ------------------------------------------------------------------ */
/* daily limit                                                         */
/* ------------------------------------------------------------------ */

test("runDeck: daily quota error → paused with daily-limit reason", async () => {
  const p = plan(3);
  const state = newRunState(p);
  let calls = 0;
  const { io } = fakeIo({
    runTask: async (task) => {
      calls++;
      if (calls > 1) {
        const e = Object.assign(new Error("Daily limit"), { quota: "day" as const });
        throw e;
      }
      return okResult(task.slideId);
    },
  });

  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "paused");
  assert.equal(result.pausedReason, "daily-limit");
  assert.equal(result.outline[0].state, "done");
  assert.equal(result.outline[1].state, "pending");
});

/* ------------------------------------------------------------------ */
/* failed slide                                                        */
/* ------------------------------------------------------------------ */

test("runDeck: one failing slide → marked failed, loop continues, placeholder written", async () => {
  const p = plan(3);
  const state = newRunState(p);
  let calls = 0;
  const { io, log } = fakeIo({
    runTask: async (task) => {
      calls++;
      if (calls === 2) throw new Error("Lint: Hard-coded colour #fff in slide");
      return okResult(task.slideId);
    },
  });

  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "done");
  const s = runSummary(result);
  assert.equal(s.done, 2);
  assert.equal(s.failed, 1);
  assert.equal(result.outline[1].state, "failed");
  assert.ok(result.outline[1].error?.includes("Lint"));
  // the placeholder write still appears in the log
  assert.ok(log.some((l) => l.includes("writeFile") && l.includes("s2")), "placeholder written for failed slide");
});

test("runDeck: all slides fail → done with failed count = total", async () => {
  const p = plan(2);
  const state = newRunState(p);
  const { io } = fakeIo({
    runTask: async () => { throw new Error("always fails"); },
  });

  const result = await runDeck(state, io, OPTS);
  assert.equal(result.status, "done");
  assert.equal(runSummary(result).failed, 2);
});

/* ------------------------------------------------------------------ */
/* theme                                                               */
/* ------------------------------------------------------------------ */

test("runDeck: theme=true runs a theme task first", async () => {
  const p = plan(2, { theme: true });
  const state = newRunState(p);
  const { io, log } = fakeIo();

  await runDeck(state, io, OPTS);

  const themeTasks = log.filter((l) => l.includes("runTask:theme"));
  assert.equal(themeTasks.length, 1);
  assert.equal(state.themeDone, true);
  // theme result marks the run
  assert.ok(log.indexOf("runTask:theme:theme.css") < log.indexOf("runTask:slide:slides/s1.tsx"), "theme runs before slides");
});

test("runDeck: failed theme is skipped, slides still run", async () => {
  const p = plan(2, { theme: true });
  const state = newRunState(p);
  const { io, log } = fakeIo({
    runTask: async (task) => {
      if (task.kind === "theme") throw new Error("Theme exploded");
      return okResult(task.slideId);
    },
  });

  const result = await runDeck(state, io, OPTS);

  assert.equal(result.status, "done");
  assert.equal(result.themeDone, true, "themeDone set even when skipped");
  assert.equal(runSummary(result).done, 2, "both slides generated");
});

test("runDeck: theme not re-run on resume if already done", async () => {
  const p = plan(1, { theme: true });
  const state = newRunState(p);
  state.status = "paused";
  state.theme = true;
  state.themeDone = true;
  state.snapshot = "snap-pre";
  const { io, log } = fakeIo();

  await runDeck(state, io, OPTS);

  const themeTasks = log.filter((l) => l.includes("runTask:theme"));
  assert.equal(themeTasks.length, 0, "theme not re-run when already done");
});

/* ------------------------------------------------------------------ */
/* starter slides removal (replace list)                              */
/* ------------------------------------------------------------------ */

test("runDeck: starter slides deleted after first generated slide exists", async () => {
  const p = plan(2, { replace: ["starter-1", "starter-2"] });
  const state = newRunState(p);
  const { io, log } = fakeIo();

  await runDeck(state, io, OPTS);

  const deletes = log.filter((l) => l.startsWith("deleteSlide:"));
  assert.equal(deletes.length, 2);
  assert.ok(deletes.some((l) => l.includes("starter-1")));
  assert.ok(deletes.some((l) => l.includes("starter-2")));
  // replace list is cleared in the persisted state
  assert.equal(state.replace.length, 0);
});

/* ------------------------------------------------------------------ */
/* isResumable / runSummary / estimateMinutes                          */
/* ------------------------------------------------------------------ */

test("isResumable: paused and running are resumable; done with no failures is not", () => {
  const mk = (status: AiRunState["status"], failed = 0): AiRunState => ({
    status,
    prompt: "x",
    theme: false,
    themeDone: false,
    replace: [],
    outline: [
      ...Array.from({ length: 3 - failed }, (_, i) => ({ title: `S${i}`, layout: "bullets" as const, points: [], state: "done" as const, slideId: `s${i}` })),
      ...Array.from({ length: failed }, (_, i) => ({ title: `F${i}`, layout: "bullets" as const, points: [], state: "failed" as const, slideId: `f${i}`, error: "err" })),
    ],
    next: 3,
    provider: "mock",
    snapshot: "s",
    startedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  });

  assert.ok(isResumable(mk("paused")));
  assert.ok(isResumable(mk("running")));
  assert.ok(!isResumable(mk("done", 0)));
  assert.ok(isResumable(mk("done", 1)), "done with failed slides is resumable");
  assert.ok(!isResumable(null));
  assert.ok(!isResumable(undefined));
});

test("estimateMinutes: rounds up, at least 1", () => {
  assert.equal(estimateMinutes(10, false), 9);
  assert.equal(estimateMinutes(10, true), 10);
  assert.equal(estimateMinutes(1, false), 2);  // ceil(0.85 + 0.5) = ceil(1.35) = 2
  assert.equal(estimateMinutes(0, false), 1);  // max(1, ceil(0.5)) = 1
});

/* ------------------------------------------------------------------ */
/* placeholderSlide                                                    */
/* ------------------------------------------------------------------ */

test("placeholderSlide: generates valid-looking TSX with the title and error", () => {
  const slide = placeholderSlide(
    { title: "The Big Idea", layout: "bullets", points: ["Point A", "Point B"], notes: undefined, needsVisual: "none" },
    "Lint: model returned unparseable JSON",
  );
  assert.match(slide, /export default function Slide/);
  assert.match(slide, /The Big Idea/);
  assert.match(slide, /model returned unparseable JSON/);
  assert.match(slide, /AlertTriangle/);
  assert.match(slide, /var\(--ink\)/);
  // the placeholder itself must not introduce hard-coded colours
  assert.doesNotMatch(slide.replace(/JSON\.stringify\(.*?\)/gs, ""), /#[0-9a-fA-F]{3,8}\b/);
});
