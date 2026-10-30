import type { AiLimits, AiUsage } from "./types";

/**
 * Provider adapters (plan §7): one interface, `complete()`, per vendor.
 * Groq is the primary (OpenAI-compatible chat completions, free tier).
 * The mock provider keeps the whole pipeline testable without a key.
 *
 * No SDK — a single fetch keeps the dependency list unchanged and the
 * request shape visible. Keys are passed per call and never logged.
 */

export interface CompletionRequest {
  system: string;
  user: string;
  maxTokens: number;
  reasoning?: "low" | "medium" | "high";
  /** JSON schema → structured output (Groq json_schema, strict) */
  json?: { name: string; schema: Record<string, unknown> };
}

export interface CompletionResult {
  text: string;
  usage: AiUsage;
  limits: AiLimits;
  model: string;
}

export class AiProviderError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly limits?: AiLimits;
  constructor(message: string, status: number, opts: { retryAfterMs?: number; limits?: AiLimits } = {}) {
    super(message);
    this.name = "AiProviderError";
    this.status = status;
    this.retryAfterMs = opts.retryAfterMs;
    this.limits = opts.limits;
  }
}

export interface AiProvider {
  readonly name: string;
  /** true when a per-user key is required (BYOK) */
  readonly needsKey: boolean;
  complete(req: CompletionRequest, opts: { apiKey?: string; signal?: AbortSignal }): Promise<CompletionResult>;
}

/* ------------------------------------------------------------------ */
/* header helpers                                                      */
/* ------------------------------------------------------------------ */

/** Groq reset headers: "7.66s", "2m59.56s", "1h2m3.5s", "350ms" → ms */
export function parseDuration(s: string | null | undefined): number | undefined {
  if (!s) return undefined;
  const t = s.trim().toLowerCase();
  if (!t) return undefined;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 1000); // bare seconds
  let ms = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    matched = true;
    const n = Number(m[1]);
    ms += m[2] === "h" ? n * 3_600_000 : m[2] === "m" ? n * 60_000 : m[2] === "s" ? n * 1000 : n;
  }
  return matched ? Math.round(ms) : undefined;
}

function num(s: string | null): number | undefined {
  if (s === null || s === undefined || s === "") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export function limitsFromHeaders(h: { get(name: string): string | null }): AiLimits {
  const out: AiLimits = {
    limitRequests: num(h.get("x-ratelimit-limit-requests")),
    remainingRequests: num(h.get("x-ratelimit-remaining-requests")),
    resetRequestsMs: parseDuration(h.get("x-ratelimit-reset-requests")),
    limitTokens: num(h.get("x-ratelimit-limit-tokens")),
    remainingTokens: num(h.get("x-ratelimit-remaining-tokens")),
    resetTokensMs: parseDuration(h.get("x-ratelimit-reset-tokens")),
  };
  for (const k of Object.keys(out) as Array<keyof AiLimits>) if (out[k] === undefined) delete out[k];
  return out;
}

/* ------------------------------------------------------------------ */
/* Groq                                                                */
/* ------------------------------------------------------------------ */

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";

export function groqProvider(opts: { model?: string; baseUrl?: string } = {}): AiProvider {
  const model = opts.model || GROQ_DEFAULT_MODEL;
  const base = (opts.baseUrl || GROQ_BASE_URL).replace(/\/+$/, "");
  return {
    name: "groq",
    needsKey: true,
    async complete(req, { apiKey, signal }) {
      if (!apiKey) throw new AiProviderError("No Groq API key.", 401);
      const body: Record<string, unknown> = {
        model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        max_completion_tokens: req.maxTokens,
        temperature: 0.5,
        // gpt-oss on Groq: low effort keeps hidden reasoning from eating the
        // minute budget; include_reasoning=false drops it from the response
        reasoning_effort: req.reasoning ?? "low",
        include_reasoning: false,
      };
      if (req.json) {
        body.response_format = { type: "json_schema", json_schema: { name: req.json.name, strict: true, schema: req.json.schema } };
      }
      let res: Response;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: signal ?? AbortSignal.timeout(120_000),
        });
      } catch (e) {
        throw new AiProviderError(`Could not reach Groq: ${(e as Error).message}`, 503);
      }
      const limits = limitsFromHeaders(res.headers);
      if (!res.ok) {
        let message = `Groq error ${res.status}`;
        try {
          const j = (await res.json()) as { error?: { message?: string } };
          if (j?.error?.message) message = j.error.message;
        } catch {
          /* non-JSON error body */
        }
        const retryAfter = parseDuration(res.headers.get("retry-after"));
        const retryAfterMs = res.status === 429 ? retryAfter ?? limits.resetTokensMs ?? limits.resetRequestsMs ?? 15_000 : retryAfter;
        throw new AiProviderError(message, res.status, { retryAfterMs, limits });
      }
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const text = data.choices?.[0]?.message?.content ?? "";
      if (!text.trim()) throw new AiProviderError("Groq returned an empty completion.", 502, { limits });
      return {
        text,
        usage: {
          promptTokens: data.usage?.prompt_tokens ?? 0,
          completionTokens: data.usage?.completion_tokens ?? 0,
          totalTokens: data.usage?.total_tokens ?? 0,
        },
        limits,
        model: data.model || model,
      };
    },
  };
}

/* ------------------------------------------------------------------ */
/* mock — no network, deterministic, exercises the whole pipeline      */
/* ------------------------------------------------------------------ */

const MOCK_SLIDE = `import { Step } from "stagesmith";

export default function Slide() {
  const items = [
    ["First point", "A sentence that supports it."],
    ["Second point", "Another sentence that supports it."],
  ];
  return (
    <div style={{ position: "absolute", inset: 0, padding: "88px 84px", display: "flex", flexDirection: "column" }}>
      <h2 style={{ font: "600 48px/1.1 var(--fd)", letterSpacing: "-.03em", color: "var(--ink)", margin: "0 0 34px" }}>
        __TITLE__
      </h2>
      {items.map(([h, p], i) => (
        <Step at={i} key={h}>
          <div style={{ borderTop: "1px solid var(--line)", padding: "18px 0" }}>
            <h4 style={{ font: "600 20px var(--fd)", color: "var(--ink)", margin: 0 }}>{h}</h4>
            <p style={{ font: "400 16px/1.5 var(--fb)", color: "var(--mut)", margin: "6px 0 0" }}>{p}</p>
          </div>
        </Step>
      ))}
    </div>
  );
}
`;

const MOCK_BG = `import { Glow, GridLines, Vignette } from "stagesmith";

export default function CommonBg() {
  return (
    <>
      <Glow />
      <GridLines size={72} />
      <Vignette strength={0.3} />
    </>
  );
}
`;

const MOCK_OVERLAY = `import { CornerMarks, Footer, Progress } from "stagesmith";

export default function CommonOverlay() {
  return (
    <>
      <CornerMarks inset={20} />
      <Footer text="__TITLE__" />
      <Progress />
    </>
  );
}
`;

/**
 * The mock answers like a well-behaved model: generate → a template filled
 * with the instruction; edit → the current file with a comment line noting
 * the instruction; repair → a known-good file. Set `MOCK_AI_BROKEN=1` to
 * make the first generate answer a broken file (tests the repair loop).
 */
export function mockProvider(opts: { brokenFirst?: boolean; delayMs?: number; tokensPerMinute?: number } = {}): AiProvider {
  let calls = 0;
  const tpm = opts.tokensPerMinute || 8000;
  return {
    name: "mock",
    needsKey: false,
    async complete(req) {
      calls++;
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (req.json) {
        // outline call → a plausible plan of the asked size
        const n = Number(req.user.match(/exactly (\d+) slides/)?.[1] ?? 6);
        const topic = (req.user.match(/Topic \/ brief: ([^\n]+)/)?.[1] ?? "The deck").slice(0, 50);
        const slides = Array.from({ length: n }, (_, i) =>
          i === 0
            ? { title: topic, layout: "title", points: ["A short subtitle"], notes: "Open.", needsVisual: "none" }
            : i === n - 1
              ? { title: "Thank you", layout: "end", points: ["Questions?"], notes: "Close.", needsVisual: "none" }
              : { title: `Point ${i}`, layout: i % 3 === 0 ? "quote" : "bullets", points: [`First thing about ${i}`, "Second thing", "Third thing"], notes: `Explain point ${i}.`, needsVisual: "none" },
        );
        const text = JSON.stringify({ title: topic, slides });
        const promptTokens = Math.ceil((req.system.length + req.user.length) / 4);
        const completionTokens = Math.ceil(text.length / 4);
        return {
          text,
          usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
          limits: { limitTokens: tpm, remainingTokens: Math.max(0, tpm - promptTokens - completionTokens), resetTokensMs: 60_000, limitRequests: 1000, remainingRequests: 999 },
          model: "mock",
        };
      }
      const user = req.user;
      const title = (user.match(/It is about: ([^\n]+)/)?.[1] ?? user.match(/Deck: "([^"]+)"/)?.[1] ?? "Untitled").slice(0, 60);
      const kind = /theme\.css/.test(req.system) ? "theme" : /BACKGROUND layer/.test(req.system) ? "bg" : /OVERLAY layer/.test(req.system) ? "overlay" : "slide";
      let text: string;
      if (/fails:\n/.test(user)) {
        // repair → known-good
        text = kind === "bg" ? MOCK_BG : kind === "overlay" ? MOCK_OVERLAY : kind === "theme" ? mockTheme() : MOCK_SLIDE.replace("__TITLE__", title);
      } else if (/Edit it as instructed/.test(user)) {
        const current = user.match(/\):\n([\s\S]*?)\n\nEdit it as instructed/)?.[1] ?? "";
        const instruction = user.match(/Instruction: ([^\n]+)/)?.[1] ?? "";
        text = kind === "theme" ? `/* AI edit: ${instruction} */\n${current}\n` : `// AI edit: ${instruction}\n${current}\n`;
      } else if (opts.brokenFirst && calls === 1) {
        text = "export default function Slide() {\n  return <div style={{ color: \"#fff\" }}>oops\n}\n";
      } else {
        text = kind === "bg" ? MOCK_BG : kind === "overlay" ? MOCK_OVERLAY.replace("__TITLE__", title) : kind === "theme" ? mockTheme() : MOCK_SLIDE.replace("__TITLE__", title);
      }
      const promptTokens = Math.ceil((req.system.length + req.user.length) / 4);
      const completionTokens = Math.ceil(text.length / 4);
      return {
        text: "```tsx\n" + text + "```",
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
        limits: { limitTokens: tpm, remainingTokens: Math.max(0, tpm - promptTokens - completionTokens), resetTokensMs: 60_000, limitRequests: 1000, remainingRequests: 999 },
        model: "mock",
      };
    },
  };
}

function mockTheme(): string {
  return `:root {
  --acc: #ffb454; --acc2: #ff8fa3; --ink: #f3eff9; --ink2: #efeaf7; --mut: #a59dbb;
  --line: rgba(165, 157, 187, 0.22); --card: rgba(255, 255, 255, 0.05); --card2: rgba(255, 255, 255, 0.015);
  --bg: #100e17; --grid: rgba(255, 255, 255, 0.035); --glow: rgba(255, 180, 84, 0.16); --glow2: rgba(255, 122, 144, 0.1);
  --fd: 'Space Grotesk', sans-serif; --fb: 'Instrument Sans', sans-serif; --fm: 'JetBrains Mono', monospace; --fbrand: 'Fraunces', serif;
}
[data-theme="light"] {
  --acc: #c25a08; --acc2: #b4234a; --ink: #1d1a2c; --ink2: #16132a; --mut: #5f5877;
  --line: rgba(95, 88, 119, 0.25); --card: rgba(255, 255, 255, 0.72); --card2: rgba(255, 255, 255, 0.35);
  --bg: #f6f4fa; --grid: rgba(40, 30, 90, 0.06); --glow: rgba(194, 90, 8, 0.1); --glow2: rgba(200, 50, 79, 0.06);
}
#root { background: var(--bg); color: var(--ink); font-family: var(--fb); }
`;
}

/** AI_PROVIDER=mock|groq (default groq); GROQ_MODEL overrides the model;
 *  MOCK_AI_TPM raises the mock's advertised tokens-per-minute (fast verification runs) */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): AiProvider {
  if ((env.AI_PROVIDER ?? "").toLowerCase() === "mock") {
    return mockProvider({ brokenFirst: env.MOCK_AI_BROKEN === "1", delayMs: Number(env.MOCK_AI_DELAY_MS) || 0, tokensPerMinute: Number(env.MOCK_AI_TPM) || 0 });
  }
  return groqProvider({ model: env.GROQ_MODEL, baseUrl: env.GROQ_BASE_URL });
}
