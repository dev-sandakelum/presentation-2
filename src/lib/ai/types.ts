/**
 * AI generation — shared types (server routes, browser orchestrator, tests).
 *
 * Design (AI_FEATURE_PLAN.md): the server is STATELESS. A request carries
 * everything the model needs (deck brief, the current file for edits, the
 * error for repairs); the response is text. The browser writes results
 * through the normal store layer (server folder / browser storage / desktop
 * fs bridge), so the hosted read-only deployment works unchanged.
 */

/** what is being generated or edited */
export type AiKind = "slide" | "bg" | "overlay" | "theme";

/**
 * generate — a fresh file from a spec (slide: layout + what it is about)
 * edit     — modify the current file as instructed, keep the rest
 * repair   — the current file fails to compile/lint: return a fixed one
 */
export type AiMode = "generate" | "edit" | "repair";

/** a compact description of the deck — titles only, never other slides' code */
export interface DeckBrief {
  title: string;
  mode: "dark" | "light";
  /** slide labels in order (the model sees where this slide sits) */
  slides: Array<{ id: string; label: string }>;
  /** theme variable names found in theme.css (e.g. "--acc") */
  themeVars: string[];
  /** optional one-line style note from the user ("minimal, warm, lots of air") */
  style?: string;
}

export interface AiRequest {
  kind: AiKind;
  mode: AiMode;
  /** deck-relative path of the target file, e.g. "slides/s03.tsx" */
  path: string;
  brief: DeckBrief;
  /** generate: what the slide/layer/theme should be; edit: what to change */
  instruction?: string;
  /** edit / repair: the current file contents */
  current?: string;
  /** generate (slide): template key the layout should follow */
  layout?: string;
  /** repair: the compile / lint error text */
  error?: string;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** rate-limit facts from the provider's response headers (Groq style) */
export interface AiLimits {
  limitRequests?: number;
  remainingRequests?: number;
  /** ms until the request limit resets */
  resetRequestsMs?: number;
  limitTokens?: number;
  remainingTokens?: number;
  /** ms until the token limit resets */
  resetTokensMs?: number;
}

export interface AiOk {
  ok: true;
  code: string;
  /** lint findings on the returned code (empty = clean) */
  issues: string[];
  usage: AiUsage;
  limits: AiLimits;
  model: string;
  provider: string;
  /** our own estimate of the prompt size, for the client-side budget */
  promptEstimate: number;
}

export interface AiFail {
  ok: false;
  error: string;
  /** HTTP status to surface (401 no key, 429 rate limited, 502 provider…) */
  status: number;
  /** when rate limited: how long to wait before retrying */
  retryAfterMs?: number;
  limits?: AiLimits;
}

export type AiResponse = AiOk | AiFail;
