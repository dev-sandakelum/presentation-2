import { SLIDE_TEMPLATES } from "@/lib/stagesmith/templates";
import { buildOutlinePrompt, buildPrompt, clampOutlineCount, estimateTokens, parseOutline } from "./prompt";
import { lintCode, stripFences } from "./lint";
import { AiProviderError, type AiProvider } from "./providers";
import type { AiKind, AiMode, AiRequest, AiResponse, DeckBrief, OutlineRequest, OutlineResponse } from "./types";

/**
 * One AI call, server side, stateless: validate → prompt → provider → strip
 * fences → lint. The route is a thin wrapper; the browser decides what to
 * do with lint findings / compile errors (repair call, apply anyway…).
 */

const KINDS = new Set<AiKind>(["slide", "bg", "overlay", "theme"]);
const MODES = new Set<AiMode>(["generate", "edit", "repair"]);
const MAX_FIELD = 40_000;

function str(v: unknown, max = MAX_FIELD): string | undefined {
  return typeof v === "string" ? v.slice(0, max) : undefined;
}

export function parseAiRequest(body: unknown): { ok: true; req: AiRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request body." };
  const b = body as Record<string, unknown>;
  const kind = str(b.kind) as AiKind | undefined;
  const mode = str(b.mode) as AiMode | undefined;
  const path = str(b.path, 200);
  if (!kind || !KINDS.has(kind)) return { ok: false, error: "kind must be slide, bg, overlay or theme." };
  if (!mode || !MODES.has(mode)) return { ok: false, error: "mode must be generate, edit or repair." };
  if (!path || path.includes("..") || path.startsWith("/")) return { ok: false, error: "path is required." };
  const rawBrief = (b.brief && typeof b.brief === "object" ? b.brief : {}) as Record<string, unknown>;
  const brief: DeckBrief = {
    title: str(rawBrief.title, 200) ?? "Untitled deck",
    mode: rawBrief.mode === "light" ? "light" : "dark",
    slides: Array.isArray(rawBrief.slides)
      ? rawBrief.slides
          .slice(0, 200)
          .map((s) => (s && typeof s === "object" ? { id: String((s as { id?: unknown }).id ?? ""), label: String((s as { label?: unknown }).label ?? "").slice(0, 120) } : null))
          .filter((s): s is { id: string; label: string } => Boolean(s && s.id))
      : [],
    themeVars: Array.isArray(rawBrief.themeVars) ? rawBrief.themeVars.filter((v): v is string => typeof v === "string" && v.startsWith("--")).slice(0, 60) : [],
    style: str(rawBrief.style, 300),
  };
  const req: AiRequest = {
    kind,
    mode,
    path,
    brief,
    instruction: str(b.instruction, 4000),
    current: str(b.current),
    layout: str(b.layout, 40),
    error: str(b.error, 4000),
  };
  if ((mode === "edit" || mode === "repair") && req.current === undefined) return { ok: false, error: `${mode} needs the current file contents.` };
  if (mode === "repair" && !req.error) return { ok: false, error: "repair needs the error text." };
  return { ok: true, req };
}

export async function handleAiRequest(body: unknown, provider: AiProvider, apiKey: string | undefined, signal?: AbortSignal): Promise<AiResponse> {
  const parsed = parseAiRequest(body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { req } = parsed;
  const prompt = buildPrompt(req, SLIDE_TEMPLATES);
  const promptEstimate = estimateTokens(prompt.system) + estimateTokens(prompt.user);
  try {
    const r = await provider.complete(prompt, { apiKey, signal });
    const code = stripFences(r.text);
    return {
      ok: true,
      code,
      issues: lintCode(req.kind, code),
      usage: r.usage,
      limits: r.limits,
      model: r.model,
      provider: provider.name,
      promptEstimate,
    };
  } catch (e) {
    if (e instanceof AiProviderError) {
      return { ok: false, status: e.status, error: e.message, retryAfterMs: e.retryAfterMs, limits: e.limits };
    }
    return { ok: false, status: 502, error: (e as Error)?.message || "AI request failed." };
  }
}

/* ------------------------------------------------------------------ */
/* phase 2: the outline call                                           */
/* ------------------------------------------------------------------ */

export function parseOutlineRequest(body: unknown): { ok: true; req: OutlineRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request body." };
  const b = body as Record<string, unknown>;
  const prompt = str(b.prompt, 4000)?.trim();
  if (!prompt) return { ok: false, error: "prompt is required — say what the deck is about." };
  return {
    ok: true,
    req: {
      prompt,
      title: str(b.title, 200),
      count: clampOutlineCount(b.count),
      source: str(b.source, 60_000),
      style: str(b.style, 300),
    },
  };
}

/**
 * One outline call: validate → JSON prompt (structured output when the
 * provider supports it) → parse/repair the answer. Stateless like the
 * generate call; the browser keeps the outline and lets the user edit it.
 */
export async function handleOutlineRequest(body: unknown, provider: AiProvider, apiKey: string | undefined, signal?: AbortSignal): Promise<OutlineResponse> {
  const parsed = parseOutlineRequest(body);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { req } = parsed;
  const prompt = buildOutlinePrompt(req);
  try {
    const r = await provider.complete(prompt, { apiKey, signal });
    const { title, outline } = parseOutline(r.text, req.count ?? 8);
    return { ok: true, title: title || req.title || "", outline, usage: r.usage, limits: r.limits, model: r.model, provider: provider.name };
  } catch (e) {
    if (e instanceof AiProviderError) {
      return { ok: false, status: e.status, error: e.message, retryAfterMs: e.retryAfterMs, limits: e.limits };
    }
    return { ok: false, status: 502, error: (e as Error)?.message || "Outline request failed." };
  }
}
