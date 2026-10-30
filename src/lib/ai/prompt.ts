import { OUTLINE_LAYOUTS, type AiKind, type AiRequest, type OutlineItem, type OutlineLayout, type OutlineRequest } from "./types";

/** maximum completion size per kind — keeps one call inside a minute budget */
export const MAX_TOKENS: Record<AiKind, number> = {
  slide: 3500,
  bg: 2000,
  overlay: 2000,
  theme: 2500,
};

/** rough token estimate (4 chars per token) for budgeting, never for billing */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Prompt assembly (plan §4): small, assembled per call, never other slides'
 * code. Each prompt is core rules + only the kit modules the file could use
 * + ONE template (closest layout) + the deck brief + this file's spec.
 *
 * The kit reference is written by hand from src/vendor-src/stagesmith.tsx —
 * keep it in sync when the kit changes. Templates are passed in so this
 * module stays free of runtime imports (unit-tested with node --test).
 */

export interface PromptTemplate {
  key: string;
  label: string;
  code: string;
}

export interface BuiltPrompt {
  system: string;
  user: string;
  maxTokens: number;
}

/* ------------------------------------------------------------------ */
/* kit reference modules                                               */
/* ------------------------------------------------------------------ */

export const KIT_CORE = `stagesmith (import { … } from "stagesmith"):
- <Step at={n}>…</Step>: children appear from build step n (n ≥ 1). Use for progressive reveals of lists.
- useStep(total?): current step (0 = base slide). useMode(): "dark" | "light". useStatic(): true in thumbnails — freeze animations.
- <Img name="assets/photo.png" alt="" style={{…}} />: an image from the deck's assets/ folder. asset("assets/x.png") gives its URL. Never import image files, never use external image URLs, never invent asset names that the brief does not list.
- useSlideInfo(): { index, total }.
Icons: import { Rocket, Check } from "lucide-react"; <Rocket size={28} color="var(--acc)" />.`;

export const KIT_FX = `Background effect layers (each fills the stage; stack several inside a fragment):
- <Glow colors={["var(--glow)", "var(--glow2)"]} opacity={1} />: warm dual glow, top + bottom edge.
- <GridLines size={64} color="var(--grid)" opacity={1} />
- <Vignette strength={0.3} />
- <Spotlight x={50} y={12} radius={60} strength={0.16} />
- <Aurora colors={["var(--acc)", "var(--acc2)", "var(--glow)"]} opacity={0.55} speed={26} />: slow animated blurred blobs.
- <FilmNoise opacity={0.05} />
- <CursorGlow radius={300} color="var(--glow)" />
- <NeuralNet nodes={42} color="var(--mut)" line="var(--line)" speed={0.35} linkDist={170} />: animated node network on a canvas.`;

export const KIT_CHROME = `Overlay chrome (absolute, never blocks the slide):
- <CornerMarks inset={20} size={15} color="var(--mut)" />
- <BrandFrame inset={18} color="var(--line)" strokeWidth={1} />
- <Footer text="Brand" />: italic brand name left, slide counter right.
- <Progress color="var(--acc)" />: thin progress bar along the bottom.
- <SlideNumber format="{n} / {total}" />
- <Common />: renders the deck's common overlay from inside a per-slide override.`;

export const THEME_VARS = [
  "--acc", "--acc2", "--ink", "--ink2", "--mut", "--line", "--card", "--card2", "--bg", "--grid", "--glow", "--glow2",
  "--fd", "--fb", "--fm", "--fbrand",
];

/* ------------------------------------------------------------------ */
/* core rules per kind                                                 */
/* ------------------------------------------------------------------ */

const OUTPUT_RULE = `Output ONLY the complete file contents. No prose before or after, no markdown fences.`;

const COLOUR_RULE = `Colours and fonts ONLY through theme variables: var(--ink) primary text, var(--ink2), var(--mut) muted text, var(--acc) accent, var(--acc2) second accent, var(--line) hairlines, var(--card) / var(--card2) card fills, var(--bg). Fonts: var(--fd) display, var(--fb) body, var(--fm) mono, var(--fbrand) italic serif. Never write hex, rgb() or named colours.`;

const SLIDE_RULES = `You write ONE slide for Chassé, a code-first presentation tool. A slide is a React component file (TSX) rendered on a 1280×720 stage.
Rules:
1. ${OUTPUT_RULE}
2. \`export default function Slide()\` returns JSX. The root is normally <div style={{ position: "absolute", inset: 0, padding: "88px 84px", display: "flex", flexDirection: "column" }}>.
3. Imports ONLY from "react", "stagesmith" and "lucide-react". No other packages, no CSS files, no external URLs. When editing, keep any deck-local import ("@/…", "./…") the file already has; never add new ones.
4. ${COLOUR_RULE}
5. Inline styles only. House style for type: font: "600 48px/1.1 var(--fd)" (weight size/line-height family), letterSpacing "-.03em" on headlines, uppercase 11–12px var(--fm) kick lines with letterSpacing ".24em".
6. Keep it short and large: headline 48–96px, body 18–24px, at most ~60 words. Nothing may overflow the stage; no scrolling.
7. Lists reveal progressively with <Step at={n}>.
8. Valid TSX that esbuild compiles. Use plain JavaScript expressions; no TypeScript-only syntax that esbuild rejects.`;

const LAYER_RULES: Record<"bg" | "overlay", string> = {
  bg: `You write the BACKGROUND layer of a Chassé deck: a React component file (TSX) rendered behind every slide on a 1280×720 stage.
Rules:
1. ${OUTPUT_RULE}
2. \`export default function CommonBg()\` returns a fragment of full-stage effect layers from stagesmith, optionally plus your own absolutely positioned divs (position: "absolute", inset: 0, pointerEvents: "none").
3. Imports ONLY from "react" and "stagesmith". No external URLs, no images.
4. ${COLOUR_RULE} Gradients are fine when built from theme variables.
5. Subtle: the slide text must stay readable in both dark and light mode (useMode() if the two need to differ). Under 60 lines.`,
  overlay: `You write the OVERLAY layer of a Chassé deck: a React component file (TSX) rendered on top of every slide on a 1280×720 stage (chrome: frame, footer, counters).
Rules:
1. ${OUTPUT_RULE}
2. \`export default function CommonOverlay()\` returns a fragment of stagesmith chrome components and/or absolutely positioned elements with pointerEvents: "none".
3. Imports ONLY from "react" and "stagesmith". No external URLs, no images.
4. ${COLOUR_RULE}
5. Quiet and small (11–15px labels); it must never cover the slide's content area (keep to the edges). Under 60 lines.`,
};

const THEME_RULES = `You write theme.css for a Chassé deck: CSS custom properties that every slide uses.
Rules:
1. ${OUTPUT_RULE}
2. Define ALL of these on :root (dark) AND override them on [data-theme="light"]: ${THEME_VARS.join(", ")}.
3. Hex / rgba colours ARE allowed here (this is the only place). Keep text readable: --ink on --bg must be high contrast in both modes; --mut still readable; --line and --card are translucent rgba.
4. Fonts: one @import url('https://fonts.googleapis.com/css2?…&display=swap') line at the top is allowed; keep fallbacks (sans-serif, monospace, serif).
5. End with: #root { background: var(--bg); color: var(--ink); font-family: var(--fb); }
6. No other selectors, no scripts.`;

/* ------------------------------------------------------------------ */
/* assembly                                                            */
/* ------------------------------------------------------------------ */

const FX_NAMES = ["Glow", "GridLines", "Vignette", "Spotlight", "Aurora", "FilmNoise", "CursorGlow", "NeuralNet"];
const CHROME_NAMES = ["CornerMarks", "BrandFrame", "Footer", "Progress", "SlideNumber", "Common"];

function mentionsAny(text: string, names: string[]): boolean {
  const t = text.toLowerCase();
  return names.some((n) => t.includes(n.toLowerCase()));
}

/** which kit modules a call needs — by simple rules, never by another model call */
export function selectKitModules(kind: AiKind, hints: string): string[] {
  if (kind === "theme") return [];
  if (kind === "bg") return [KIT_CORE, KIT_FX];
  if (kind === "overlay") return [KIT_CORE, KIT_CHROME];
  const mods = [KIT_CORE];
  if (mentionsAny(hints, [...FX_NAMES, "background", "glow", "grid", "aurora", "animated"])) mods.push(KIT_FX);
  if (mentionsAny(hints, [...CHROME_NAMES, "overlay", "footer", "frame"])) mods.push(KIT_CHROME);
  return mods;
}

/** the closest template for a layout key / free-text hint */
export function pickTemplate(templates: PromptTemplate[], layout: string | undefined, hint: string): PromptTemplate | undefined {
  if (!templates.length) return undefined;
  const key = (layout ?? "").toLowerCase().trim();
  const byKey = templates.find((t) => t.key === key);
  if (byKey) return byKey;
  const h = `${key} ${hint}`.toLowerCase();
  const guesses: Array<[RegExp, string]> = [
    [/\b(title|cover|opening|intro)\b/, "title"],
    [/\b(thank|closing|end|questions|q&a)\b/, "end"],
    [/\b(quote|testimonial|saying)\b/, "quote"],
    [/\b(code|snippet|terminal|api|function)\b/, "code"],
    [/\b(section|chapter|divider|part)\b/, "section"],
    [/\b(bullets?|list|points|steps|agenda|features|benefits|comparison|table|stats?|numbers)\b/, "bullets"],
  ];
  for (const [re, k] of guesses) {
    if (re.test(h)) {
      const t = templates.find((x) => x.key === k);
      if (t) return t;
    }
  }
  return templates.find((t) => t.key === "bullets") ?? templates[0];
}

export function briefText(req: AiRequest): string {
  const b = req.brief;
  const pos = b.slides.findIndex((s) => req.path.endsWith(`/${s.id}.tsx`));
  const lines = [
    `Deck: "${b.title}" (default mode: ${b.mode}).`,
    b.style ? `Style: ${b.style}` : "",
    b.slides.length
      ? `Slides (titles only): ${b.slides
          .slice(0, 30)
          .map((s, i) => `${i + 1}. ${s.label}${i === pos ? " ← this one" : ""}`)
          .join(" | ")}${b.slides.length > 30 ? " | …" : ""}`
      : "",
    b.themeVars.length ? `Theme variables available: ${b.themeVars.join(" ")}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

export function buildPrompt(req: AiRequest, templates: PromptTemplate[]): BuiltPrompt {
  const hints = `${req.instruction ?? ""} ${req.current ?? ""} ${req.layout ?? ""}`;
  const rules =
    req.kind === "slide" ? SLIDE_RULES : req.kind === "theme" ? THEME_RULES : LAYER_RULES[req.kind];
  const system = [rules, ...selectKitModules(req.kind, hints)].join("\n\n");

  const parts: string[] = [briefText(req)];
  const label = req.kind === "slide" ? "slide" : req.kind === "theme" ? "theme.css" : `${req.kind} layer`;

  if (req.mode === "generate") {
    if (req.kind === "slide") {
      const t = pickTemplate(templates, req.layout, req.instruction ?? "");
      if (t) parts.push(`Layout to follow — the "${t.label}" template (adapt it, keep its structure and spacing):\n${t.code.trim()}`);
    }
    parts.push(`Write the ${label} (${req.path}).\nIt is about: ${req.instruction?.trim() || "(use the deck title and the slide's title)"}`);
  } else if (req.mode === "edit") {
    parts.push(
      `Current ${label} (${req.path}):\n${(req.current ?? "").trim()}`,
      `Edit it as instructed. Keep everything the instruction does not ask to change (structure, text, styling). Return the complete updated file.\nInstruction: ${req.instruction?.trim() || "(improve it)"}`,
    );
  } else {
    parts.push(
      `This ${label} (${req.path}) fails:\n${(req.error ?? "unknown error").trim()}`,
      `File:\n${(req.current ?? "").trim()}`,
      `Fix the problem with the smallest change and return the complete corrected file.`,
    );
  }

  return { system, user: parts.join("\n\n"), maxTokens: MAX_TOKENS[req.kind] };
}

/* ------------------------------------------------------------------ */
/* phase 2: the outline call (plan §5) — one small JSON call           */
/* ------------------------------------------------------------------ */

export const OUTLINE_MIN = 3;
export const OUTLINE_MAX = 30;
export const OUTLINE_DEFAULT = 8;
/** pasted source text is cut here (≈ 2K tokens) so the call stays small */
export const OUTLINE_SOURCE_CHARS = 8000;

/** Groq strict json_schema: every property required, no extras */
export const OUTLINE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    title: { type: "string" },
    slides: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          layout: { type: "string", enum: [...OUTLINE_LAYOUTS] },
          points: { type: "array", items: { type: "string" } },
          notes: { type: "string" },
          needsVisual: { type: "string", enum: ["none", "svg", "code-bg"] },
        },
        required: ["title", "layout", "points", "notes", "needsVisual"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "slides"],
  additionalProperties: false,
};

const OUTLINE_RULES = `You plan a slide deck for Chassé, a code-first presentation tool. Answer with JSON only — an object { "title": string, "slides": [ … ] } and nothing else.
Each slide: { "title": string (≤ 8 words), "layout": one of title | section | bullets | code | quote | end, "points": string[] (0–4 key points, each ≤ 12 words — the slide text, not a script), "notes": one speaker sentence, "needsVisual": "none" | "svg" | "code-bg" }.
Layouts: "title" opens the deck (first slide, points = one subtitle line), "section" is a divider (one big line, points empty), "bullets" is the default for content (3–4 points), "code" shows one short code snippet (points = the lines to show), "quote" is one quotation (points = [quote, attribution]), "end" closes (last slide, points = one call to action).
Rules: exactly the number of slides asked for; first slide layout "title", last slide layout "end"; one idea per slide; concrete, specific points, no filler; stay inside the source material when one is given and never invent facts beyond it.`;

export function clampOutlineCount(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.round(n) : OUTLINE_DEFAULT;
  return Math.max(OUTLINE_MIN, Math.min(OUTLINE_MAX, v));
}

export function buildOutlinePrompt(req: OutlineRequest): BuiltPrompt & { json: { name: string; schema: Record<string, unknown> } } {
  const count = clampOutlineCount(req.count);
  const source = (req.source ?? "").trim().slice(0, OUTLINE_SOURCE_CHARS);
  const parts = [
    `Plan a deck of exactly ${count} slides.`,
    `Topic / brief: ${req.prompt.trim()}`,
    req.title ? `Current deck title: "${req.title}" (keep it unless the brief calls for a better one).` : "",
    req.style ? `Style: ${req.style.trim()}` : "",
    source ? `Source material (use it, do not go beyond it):\n${source}` : "",
  ].filter(Boolean);
  return {
    system: OUTLINE_RULES,
    user: parts.join("\n\n"),
    maxTokens: Math.min(6000, 700 + count * 90),
    json: { name: "deck_outline", schema: OUTLINE_SCHEMA },
  };
}

/**
 * Validate the model's JSON (or repair a near-miss): layouts coerced to the
 * six keys, points trimmed and capped, first/last layout forced, count
 * trimmed to what was asked. Throws when there is no usable list at all.
 */
export function parseOutline(text: string, wanted: number): { title: string; outline: OutlineItem[] } {
  const t = text.replace(/\r\n/g, "\n").trim();
  const body = t.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```/)?.[1] ?? t;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The outline answer is not JSON.");
  let data: unknown;
  try {
    data = JSON.parse(body.slice(start, end + 1));
  } catch {
    throw new Error("The outline answer is not valid JSON.");
  }
  const obj = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const rawSlides = Array.isArray(obj.slides) ? obj.slides : Array.isArray(obj.outline) ? obj.outline : Array.isArray(data) ? (data as unknown[]) : [];
  const items: OutlineItem[] = [];
  for (const raw of rawSlides) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const title = String(r.title ?? r.label ?? "").trim().slice(0, 120);
    if (!title) continue;
    const layoutRaw = String(r.layout ?? "bullets").toLowerCase().trim();
    const layout: OutlineLayout = (OUTLINE_LAYOUTS as readonly string[]).includes(layoutRaw)
      ? (layoutRaw as OutlineLayout)
      : /title|cover/.test(layoutRaw) ? "title" : /end|clos|thank/.test(layoutRaw) ? "end" : /quote/.test(layoutRaw) ? "quote" : /code/.test(layoutRaw) ? "code" : /section|divider/.test(layoutRaw) ? "section" : "bullets";
    const pointsRaw = Array.isArray(r.points) ? r.points : typeof r.points === "string" ? [r.points] : [];
    const points = pointsRaw.map((p) => String(p ?? "").trim().slice(0, 160)).filter(Boolean).slice(0, 4);
    const notes = typeof r.notes === "string" ? r.notes.trim().slice(0, 300) : undefined;
    const nv = String(r.needsVisual ?? "none");
    items.push({ title, layout, points, notes: notes || undefined, needsVisual: nv === "svg" || nv === "code-bg" ? nv : "none" });
  }
  if (!items.length) throw new Error("The outline has no slides.");
  const outline = items.slice(0, Math.max(OUTLINE_MIN, wanted));
  if (outline.length > 1) {
    outline[0].layout = "title";
    outline[outline.length - 1].layout = "end";
  }
  const title = String(obj.title ?? "").trim().slice(0, 120);
  return { title, outline };
}

/** the single-slide instruction the deck loop sends for one outline entry */
export function slideSpecText(item: OutlineItem, index: number, outline: ReadonlyArray<Pick<OutlineItem, "title">>, deckTitle: string): string {
  const lines = [
    `Slide ${index + 1} of ${outline.length} in the deck "${deckTitle}".`,
    `Title: ${item.title}`,
    item.points.length ? `Key points (the slide's text, keep them short):\n${item.points.map((p) => `- ${p}`).join("\n")}` : "",
    item.notes ? `Speaker note (context only, do not print it): ${item.notes}` : "",
    `Deck outline: ${outline.map((s, i) => `${i + 1}. ${s.title}`).join(" | ")}`,
  ].filter(Boolean);
  return lines.join("\n");
}
