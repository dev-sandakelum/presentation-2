import { slideSpecText } from "./prompt";
import type { AiRunSlide, AiRunState, AiUsage, OutlineItem } from "./types";

/**
 * The deck loop (AI_FEATURE_PLAN.md §3, §6) — pure orchestration, no
 * imports with side effects: everything that touches the studio (model
 * calls, deck writes, snapshots, saving the resume state) comes in through
 * `DeckRunIo`, so the loop runs in the browser against the real stores and
 * under `node --test` against fakes.
 *
 *   snapshot → [theme] → for each pending slide: add it to the deck (its
 *   title appears in the filmstrip at once) → one slide call (lint +
 *   compile + repairs happen inside runTask) → write the file → persist the
 *   state. A slide that still fails gets a placeholder that shows the error
 *   and the spec; the loop continues. Cancel / daily quota → "paused", and
 *   `runDeck` with the same state resumes at the first pending slide.
 */

export interface DeckRunTask {
  kind: "slide" | "theme";
  path: string;
  instruction: string;
  layout?: string;
  slideId?: string;
}

export interface DeckRunTaskResult {
  code: string;
  attempts: number;
  usage: AiUsage;
  provider: string;
}

/** what io.runTask throws when the user cancelled or the daily quota is gone */
export interface DeckRunStop {
  cancelled?: boolean;
  quota?: "day";
}

export interface DeckRunIo {
  runTask(task: DeckRunTask): Promise<DeckRunTaskResult>;
  snapshot(tag: string): Promise<string>;
  /** add a template slide at the end; resolves to its id */
  addSlide(opts: { template: string; label: string }): Promise<string>;
  deleteSlide(id: string): Promise<void>;
  /** write a file through the editor (buffer → autosave) or the store */
  writeFile(path: string, code: string, slideId?: string): Promise<void>;
  /** persist the resume state in deck.json (null = clear) */
  saveState(state: AiRunState | null): Promise<void>;
}

export interface DeckRunPlan {
  prompt: string;
  style?: string;
  theme: boolean;
  /** slide ids to remove once the first generated slide exists */
  replace: string[];
  outline: OutlineItem[];
  provider?: string;
}

export interface DeckRunProgress {
  /** index into state.outline (-1 = theme / setup) */
  index: number;
  /** done + failed count */
  finished: number;
  total: number;
  status: string;
}

export interface DeckRunOptions {
  deckTitle: string;
  onProgress?: (p: DeckRunProgress) => void;
  onStatus?: (s: string) => void;
  /** optional clock (tests) */
  now?: () => Date;
}

export function newRunState(plan: DeckRunPlan, now: Date = new Date()): AiRunState {
  const stamp = now.toISOString();
  return {
    status: "paused",
    prompt: plan.prompt,
    style: plan.style?.trim() || undefined,
    theme: plan.theme,
    themeDone: false,
    replace: [...plan.replace],
    outline: plan.outline.map((o) => ({ ...o, slideId: null, state: "pending" as const })),
    next: 0,
    provider: plan.provider ?? "groq",
    snapshot: null,
    startedAt: stamp,
    updatedAt: stamp,
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  };
}

export function runSummary(state: AiRunState): { done: number; failed: number; pending: number; total: number } {
  let done = 0;
  let failed = 0;
  let pending = 0;
  for (const s of state.outline) {
    if (s.state === "done") done++;
    else if (s.state === "failed") failed++;
    else pending++;
  }
  return { done, failed, pending, total: state.outline.length };
}

/** a run found in deck.json that can be continued (or has failed slides to retry) */
export function isResumable(state: AiRunState | null | undefined): state is AiRunState {
  if (!state) return false;
  if (state.status === "running" || state.status === "paused") return true;
  return state.status === "done" && runSummary(state).failed > 0;
}

/** rough wall-clock estimate on the free tier: about one slide call per
 *  minute once the first minute's budget is spent (plan §1) */
export function estimateMinutes(slides: number, theme: boolean): number {
  const calls = slides + (theme ? 1 : 0);
  return Math.max(1, Math.ceil(calls * 0.85 + 0.5));
}

/**
 * The placeholder written when a slide still fails after the repairs: it
 * shows the spec and the error in theme colours so the deck stays
 * presentable and the user sees exactly what to fix (plan §6 step 3).
 */
export function placeholderSlide(item: OutlineItem, error: string): string {
  const points = item.points.length ? item.points : ["(no key points)"];
  const err = error.replace(/\s+/g, " ").trim().slice(0, 400);
  return `// AI could not finish this slide — the spec and the error are shown below. Rewrite it with AI or edit by hand.
import { AlertTriangle } from "lucide-react";

export default function Slide() {
  const points = ${JSON.stringify(points)};
  return (
    <div style={{ position: "absolute", inset: 0, padding: "88px 84px", display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ font: "500 12px var(--fm)", letterSpacing: ".24em", textTransform: "uppercase", color: "var(--acc)", display: "flex", alignItems: "center", gap: 8 }}>
        <AlertTriangle size={14} /> AI draft needed
      </div>
      <h2 style={{ font: "600 48px/1.1 var(--fd)", letterSpacing: "-.03em", color: "var(--ink)", margin: 0 }}>{${JSON.stringify(item.title)}}</h2>
      <ul style={{ margin: 0, padding: "0 0 0 22px", font: "400 20px/1.5 var(--fb)", color: "var(--ink2)" }}>
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p style={{ marginTop: "auto", font: "400 13px/1.5 var(--fm)", color: "var(--mut)", borderTop: "1px solid var(--line)", paddingTop: 12 }}>
        {${JSON.stringify(err)}}
      </p>
    </div>
  );
}
`;
}

function addUsage(a: AiUsage, b: AiUsage): void {
  a.promptTokens += b.promptTokens;
  a.completionTokens += b.completionTokens;
  a.totalTokens += b.totalTokens;
}

function stopOf(e: unknown): DeckRunStop | null {
  const err = e as { cancelled?: boolean; quota?: "day"; name?: string } | null;
  if (!err || typeof err !== "object") return null;
  if (err.cancelled || err.name === "AbortError") return { cancelled: true };
  if (err.quota === "day") return { quota: "day" };
  return null;
}

/**
 * Run (or resume) a deck generation. Mutates and returns `state`; every
 * step is persisted through io.saveState so a closed tab loses at most the
 * slide in flight. Never throws for a single slide; throws only when the
 * deck itself cannot be written (snapshot / addSlide / save failures).
 */
export async function runDeck(state: AiRunState, io: DeckRunIo, opts: DeckRunOptions): Promise<AiRunState> {
  const now = opts.now ?? (() => new Date());
  const status = opts.onStatus ?? (() => {});
  const total = state.outline.length;
  const progress = (index: number, text: string) => {
    const s = runSummary(state);
    status(text);
    opts.onProgress?.({ index, finished: s.done + s.failed, total, status: text });
  };
  const persist = async () => {
    state.updatedAt = now().toISOString();
    await io.saveState(state);
  };
  const pause = async (reason: string) => {
    state.status = "paused";
    state.pausedReason = reason;
    await persist();
    progress(state.next, reason === "stopped" ? "Stopped." : "Paused.");
    return state;
  };

  state.status = "running";
  state.pausedReason = undefined;
  if (!state.snapshot) {
    progress(-1, "Taking a snapshot of the deck…");
    state.snapshot = await io.snapshot("ai-deck");
  }
  await persist();

  if (state.theme && !state.themeDone) {
    progress(-1, "Writing theme.css…");
    try {
      const r = await io.runTask({
        kind: "theme",
        path: "theme.css",
        instruction: `${state.prompt}${state.style ? `\nStyle: ${state.style}` : ""}`,
      });
      addUsage(state.usage, r.usage);
      state.provider = r.provider || state.provider;
      await io.writeFile("theme.css", r.code);
      state.themeDone = true;
    } catch (e) {
      const stop = stopOf(e);
      if (stop) return pause(stop.cancelled ? "stopped" : "daily-limit");
      // a theme that fails is not worth stopping the deck for — keep the current one
      state.themeDone = true;
      status(`Theme skipped: ${(e as Error).message}`);
    }
    await persist();
  }

  for (let i = 0; i < total; i++) {
    const item: AiRunSlide = state.outline[i];
    if (item.state === "done") continue;
    state.next = i;
    progress(i, `Slide ${i + 1} of ${total}: ${item.title}`);
    if (!item.slideId) {
      item.slideId = await io.addSlide({ template: item.layout, label: item.title });
      await persist();
    }
    if (state.replace.length) {
      // the first generated slide exists — the starter slides can go
      const ids = state.replace;
      state.replace = [];
      for (const id of ids) {
        if (state.outline.some((o) => o.slideId === id)) continue;
        try {
          await io.deleteSlide(id);
        } catch {
          /* already gone */
        }
      }
      await persist();
    }
    const path = `slides/${item.slideId}.tsx`;
    try {
      const r = await io.runTask({
        kind: "slide",
        path,
        layout: item.layout,
        slideId: item.slideId,
        instruction: slideSpecText(item, i, state.outline, opts.deckTitle),
      });
      addUsage(state.usage, r.usage);
      state.provider = r.provider || state.provider;
      await io.writeFile(path, r.code, item.slideId);
      item.state = "done";
      item.error = undefined;
    } catch (e) {
      const stop = stopOf(e);
      if (stop) return pause(stop.cancelled ? "stopped" : "daily-limit");
      const message = (e as Error).message || "unknown error";
      item.state = "failed";
      item.error = message.slice(0, 1000);
      try {
        await io.writeFile(path, placeholderSlide(item, message), item.slideId);
      } catch {
        /* the template slide stays */
      }
    }
    state.next = i + 1;
    await persist();
  }

  state.status = "done";
  state.next = total;
  await persist();
  const s = runSummary(state);
  progress(total, s.failed ? `Done — ${s.failed} slide${s.failed === 1 ? "" : "s"} need attention.` : "Done.");
  return state;
}
