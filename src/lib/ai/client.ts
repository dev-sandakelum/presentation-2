import { api, compileCheck as compileWithDeck } from "@/lib/stagesmith/client";
import type { DeckJson } from "@/lib/stagesmith/types";
import { MAX_TOKENS, estimateTokens } from "./prompt";
import type { AiFail, AiKind, AiLimits, AiOk, AiUsage, DeckBrief, OutlineOk, OutlineRequest } from "./types";

/**
 * Browser-side AI orchestration (AI_FEATURE_PLAN.md §3, §6): the loop lives
 * in the client. One task = snapshot → model call (rate-limited, 429-aware)
 * → lint → compile check → up to two repair calls → the final code. The
 * caller writes the code through the editor buffer, so autosave, undo and
 * the three deck stores all behave exactly as for a typed edit.
 */

/* ------------------------------------------------------------------ */
/* bring-your-own-key                                                  */
/* ------------------------------------------------------------------ */

export const AI_KEY_STORAGE = "ss-ai-groq-key";

export function getAiKey(): string {
  try {
    return window.localStorage.getItem(AI_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function setAiKey(key: string): void {
  try {
    const k = key.trim();
    if (k) window.localStorage.setItem(AI_KEY_STORAGE, k);
    else window.localStorage.removeItem(AI_KEY_STORAGE);
  } catch {
    /* storage blocked — the key only lives for this page */
  }
}

/* ------------------------------------------------------------------ */
/* deck brief                                                          */
/* ------------------------------------------------------------------ */

export function buildBrief(deck: DeckJson | null, themeCss: string, style?: string): DeckBrief {
  const vars = Array.from(new Set(themeCss.match(/--[a-zA-Z0-9-]+(?=\s*:)/g) ?? [])).slice(0, 60);
  return {
    title: deck?.title ?? "Untitled deck",
    mode: deck?.settings.defaultMode ?? "dark",
    slides: (deck?.slides ?? []).map((s) => ({ id: s.id, label: s.label })),
    themeVars: vars,
    style: style?.trim() || undefined,
  };
}

/* ------------------------------------------------------------------ */
/* free-tier token budget (plan §6)                                    */
/* ------------------------------------------------------------------ */

/**
 * A client-side token bucket sized from the provider's own headers (tokens
 * per minute, remaining, reset) with local accounting of what this tab
 * spent in the last minute — the server's numbers win when they are fresh.
 */
export class TokenBudget {
  limit = 8000;
  private remaining: number | null = null;
  private resetAt = 0;
  private spent: Array<{ at: number; n: number }> = [];

  observe(l: AiLimits | undefined): void {
    if (!l) return;
    if (l.limitTokens && l.limitTokens > 0) this.limit = l.limitTokens;
    if (l.remainingTokens !== undefined) {
      this.remaining = l.remainingTokens;
      this.resetAt = Date.now() + (l.resetTokensMs ?? 60_000);
    }
  }

  record(n: number): void {
    this.spent.push({ at: Date.now(), n });
  }

  /** ms to wait before a call that will use about `est` tokens (0 = go) */
  waitMs(est: number, now = Date.now()): number {
    this.spent = this.spent.filter((s) => now - s.at < 60_000);
    const local = this.limit - this.spent.reduce((a, s) => a + s.n, 0);
    const serverFresh = this.remaining !== null && now < this.resetAt;
    const avail = serverFresh ? Math.min(local, this.remaining as number) : local;
    if (est <= avail) return 0;
    const oldest = this.spent[0]?.at;
    const untilLocal = oldest !== undefined && local < est ? oldest + 60_000 - now : 0;
    const untilServer = serverFresh && (this.remaining as number) < est ? this.resetAt - now : 0;
    return Math.max(250, Math.min(60_000, Math.max(untilLocal, untilServer)));
  }
}

export const budget = new TokenBudget();

/* ------------------------------------------------------------------ */
/* errors                                                              */
/* ------------------------------------------------------------------ */

export class AiTaskError extends Error {
  /** the last code the model produced (the UI may offer "apply anyway") */
  readonly code?: string;
  readonly status?: number;
  /** "day": the provider's daily quota is used up — waiting a minute will not help */
  readonly quota?: "day";
  readonly cancelled: boolean;
  constructor(message: string, opts: { code?: string; status?: number; quota?: "day"; cancelled?: boolean } = {}) {
    super(message);
    this.name = "AiTaskError";
    this.code = opts.code;
    this.status = opts.status;
    this.quota = opts.quota;
    this.cancelled = opts.cancelled === true;
  }
}

/** Groq's 429 body names the limit that was hit: "… tokens per day (TPD) …" */
export function isDailyQuotaError(message: string, retryAfterMs?: number): boolean {
  if (/\b(TPD|RPD)\b|per day|daily/i.test(message)) return true;
  return (retryAfterMs ?? 0) > 10 * 60_000;
}

function cancelledError(): AiTaskError {
  return new AiTaskError("Cancelled.", { cancelled: true });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError());
      return;
    }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(cancelledError());
    }, { once: true });
  });
}

/* ------------------------------------------------------------------ */
/* one HTTP call to an AI route, budgeted and 429-aware                */
/* ------------------------------------------------------------------ */

type StatusFn = (status: string) => void;

async function postAi<T extends { ok: true; usage: AiUsage; limits: AiLimits }>(
  url: string,
  body: Record<string, unknown>,
  est: number,
  status: StatusFn,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    for (;;) {
      const wait = budget.waitMs(est);
      if (!wait) break;
      status(`Waiting ${Math.ceil(wait / 1000)} s for the free-tier token budget…`);
      await sleep(wait, signal);
    }
    const key = getAiKey();
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { "x-ai-key": key } : {}) },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw cancelledError();
      throw new AiTaskError(`Could not reach the server: ${(e as Error).message}`);
    }
    let json: T | AiFail;
    try {
      json = (await res.json()) as T | AiFail;
    } catch {
      throw new AiTaskError(`The AI route answered ${res.status} without a body.`, { status: res.status });
    }
    if (json.ok) {
      budget.observe(json.limits);
      budget.record(json.usage.totalTokens || est);
      return json;
    }
    budget.observe(json.limits);
    if (json.status === 429) {
      if (isDailyQuotaError(json.error, json.retryAfterMs)) {
        throw new AiTaskError(`Daily free-tier limit reached: ${json.error}`, { status: 429, quota: "day" });
      }
      if (attempt < 3) {
        const ms = Math.min(120_000, Math.max(1000, json.retryAfterMs ?? 15_000));
        status(`Rate limited by the provider — retrying in ${Math.ceil(ms / 1000)} s…`);
        await sleep(ms, signal);
        continue;
      }
    }
    throw new AiTaskError(json.error, { status: json.status });
  }
}

const OVERHEAD_TOKENS = 1400; // rules + kit modules + brief + one template, roughly

function callAi(body: Record<string, unknown>, kind: AiKind, status: StatusFn, signal?: AbortSignal): Promise<AiOk> {
  const est = estimateTokens(`${body.instruction ?? ""}${body.current ?? ""}${body.error ?? ""}`) + OVERHEAD_TOKENS + MAX_TOKENS[kind];
  return postAi<AiOk>("/api/ai/generate", body, est, status, signal);
}

/* ------------------------------------------------------------------ */
/* the outline call (plan §5)                                          */
/* ------------------------------------------------------------------ */

export function requestOutline(req: OutlineRequest, opts: { onStatus?: StatusFn; signal?: AbortSignal } = {}): Promise<OutlineOk> {
  const status = opts.onStatus ?? (() => {});
  status("Asking the model for an outline…");
  const est = 700 + estimateTokens(`${req.prompt}${req.source ?? ""}`) + 90 * (req.count ?? 8);
  return postAi<OutlineOk>("/api/ai/outline", { ...req }, est, status, opts.signal);
}

/* ------------------------------------------------------------------ */
/* one task                                                            */
/* ------------------------------------------------------------------ */

export interface AiTaskOptions {
  deckId: string;
  kind: AiKind;
  path: string;
  mode: "generate" | "edit";
  brief: DeckBrief;
  instruction: string;
  /** edit: the current file (required); generate: ignored */
  current?: string;
  /** generate (slide): template key */
  layout?: string;
  /** take a deck snapshot before the first call (default true) */
  snapshot?: boolean;
  /** repair attempts after a lint/compile failure (default 2) */
  maxRepairs?: number;
  onStatus?: StatusFn;
  signal?: AbortSignal;
}

export interface AiTaskResult {
  code: string;
  /** snapshot name, when one was taken */
  snapshot: string | null;
  /** model calls made (1 = first answer was clean) */
  attempts: number;
  usage: AiUsage;
  model: string;
  provider: string;
}

/** stateless compile of the new code laid over the deck's files (deck-local
 *  imports such as "@/lib/kit" resolve; bare ones resolve to the kit) */
async function compileCheck(deckId: string, path: string, code: string): Promise<string | null> {
  try {
    const r = await compileWithDeck(deckId, path, { [path]: code });
    return r.ok ? null : r.error || "Compile failed";
  } catch (e) {
    return `Compile check failed: ${(e as Error).message}`;
  }
}

export async function runAiTask(o: AiTaskOptions): Promise<AiTaskResult> {
  const status = o.onStatus ?? (() => {});
  const maxRepairs = o.maxRepairs ?? 2;
  const usage: AiUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let snapshot: string | null = null;
  if (o.snapshot !== false) {
    status("Taking a snapshot of the deck…");
    try {
      snapshot = await api.snapshot(o.deckId, `ai-${o.kind}`);
    } catch (e) {
      throw new AiTaskError(`Could not take a snapshot first: ${(e as Error).message}`);
    }
  }

  let mode: "generate" | "edit" | "repair" = o.mode;
  let current = o.current;
  let error: string | undefined;
  let attempts = 0;
  let model = "";
  let provider = "";
  for (;;) {
    attempts++;
    status(mode === "repair" ? `Repairing (${attempts - 1}/${maxRepairs})…` : mode === "edit" ? "Asking the model to edit the file…" : "Asking the model to write the file…");
    const r = await callAi(
      { kind: o.kind, mode, path: o.path, brief: o.brief, instruction: o.instruction, current, layout: o.layout, error },
      o.kind,
      status,
      o.signal,
    );
    usage.promptTokens += r.usage.promptTokens;
    usage.completionTokens += r.usage.completionTokens;
    usage.totalTokens += r.usage.totalTokens;
    model = r.model;
    provider = r.provider;
    const code = r.code;
    let problem: string | null = r.issues.length ? `Lint:\n- ${r.issues.join("\n- ")}` : null;
    if (!problem && o.kind !== "theme") {
      status("Checking that the code compiles…");
      problem = await compileCheck(o.deckId, o.path, code);
    }
    if (!problem) return { code, snapshot, attempts, usage, model, provider };
    if (attempts - 1 >= maxRepairs) {
      throw new AiTaskError(`The model's answer still has problems after ${maxRepairs} repair attempts:\n${problem}`, { code });
    }
    mode = "repair";
    current = code;
    error = problem;
  }
}
