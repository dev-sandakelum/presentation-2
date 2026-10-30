import type { AiKind } from "./types";

/**
 * Lint for AI-written deck files — the rules the prompt states, checked.
 * A finding is treated like a compile error: the orchestrator asks the
 * model to repair. Pure functions, no imports with side effects (tested
 * under `node --experimental-strip-types`).
 */

/** bare module specifiers a slide / layer may import (mirrors compile.ts) */
export const ALLOWED_IMPORTS = new Set(["react", "react/jsx-runtime", "react-dom/client", "stagesmith", "lucide-react"]);

const MAX_CHARS = 20_000;

/**
 * Models wrap code in ``` fences and sometimes add a sentence before it.
 * Take the first fenced block when there is one, else the whole text.
 */
export function stripFences(text: string): string {
  const t = text.replace(/\r\n/g, "\n").trim();
  const fence = t.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```/);
  if (fence) return fence[1].trim() + "\n";
  // an unterminated fence (max_tokens cut) — keep what follows the opener
  const open = t.match(/```[a-zA-Z0-9_-]*\n([\s\S]*)$/);
  if (open) return open[1].trim() + "\n";
  return t + "\n";
}

/** hex colours outside theme.css — `#fff`, `#ffb454`, `#ffb45480` (not in comments) */
const HEX_COLOUR = /(^|[^&\w])(#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))\b/;
const RGB_COLOUR = /\brgba?\(\s*\d/;
const EXTERNAL_URL = /\bhttps?:\/\//;

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function lintCode(kind: AiKind, code: string): string[] {
  const issues: string[] = [];
  if (!code.trim()) return ["The file is empty."];
  if (code.length > MAX_CHARS) issues.push(`The file is too long (${code.length} characters, max ${MAX_CHARS}).`);
  if (/^\s*```/m.test(code)) issues.push("Markdown code fences must not appear in the file.");

  if (kind === "theme") {
    if (!/:root\s*\{/.test(code)) issues.push("theme.css must define the variables on :root { … }.");
    if (!/\[data-theme="light"\]\s*\{/.test(code)) issues.push('theme.css must also define [data-theme="light"] { … }.');
    for (const v of ["--acc", "--ink", "--mut", "--line", "--bg", "--fd", "--fb", "--fm"]) {
      if (!code.includes(`${v}:`)) issues.push(`theme.css must define ${v}.`);
    }
    if (/<\s*script/i.test(code)) issues.push("theme.css must not contain script tags.");
    const urls = code.match(/url\(['"]?(https?:\/\/[^'")]+)/g) ?? [];
    for (const u of urls) {
      if (!/fonts\.googleapis\.com/.test(u)) issues.push(`Only fonts.googleapis.com may be imported: ${u}`);
    }
    return issues;
  }

  const body = stripComments(code);
  if (!/export\s+default\s+(async\s+)?function\b/.test(body) && !/export\s+default\s+/.test(body)) {
    issues.push("The file must have a default export (export default function …).");
  }
  const importRe = /import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(body))) {
    const spec = m[1];
    // deck-local files ("@/lib/kit", "./x") resolve inside the deck — the
    // compiler accepts them, so an edit must be allowed to keep them
    const deckLocal = spec.startsWith("@/") || spec.startsWith("./") || spec.startsWith("../");
    if (!ALLOWED_IMPORTS.has(spec) && !deckLocal) {
      issues.push(`Import "${spec}" is not allowed. Only react, stagesmith and lucide-react may be imported.`);
    }
  }
  if (/\brequire\s*\(/.test(body)) issues.push("require() is not allowed.");
  if (EXTERNAL_URL.test(body)) issues.push("External URLs are not allowed. Images must come from the deck assets via <Img name=\"assets/…\" />.");
  const hex = body.match(HEX_COLOUR);
  if (hex) issues.push(`Hard-coded colour ${hex[2]} — use theme variables (var(--ink), var(--acc), …) instead.`);
  const rgb = body.match(RGB_COLOUR);
  if (rgb) issues.push("Hard-coded rgb()/rgba() colour — use theme variables (var(--card), var(--line), …) instead.");
  if (/<img\s/i.test(body) && !/<Img\s/.test(body)) issues.push("Use <Img name=\"assets/…\" /> from stagesmith instead of a raw <img>.");
  if (kind === "overlay" && !/pointerEvents\s*:\s*["']none["']/.test(body) && !/from\s+["']stagesmith["']/.test(body)) {
    issues.push('An overlay must not block the slide: set pointerEvents: "none" on its root or use the stagesmith chrome components.');
  }
  return issues;
}
