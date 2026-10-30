import test from "node:test";
import assert from "node:assert/strict";
import { lintCode, stripFences } from "../src/lib/ai/lint.ts";
import { KIT_CHROME, KIT_CORE, KIT_FX, MAX_TOKENS, buildPrompt, estimateTokens, pickTemplate, selectKitModules } from "../src/lib/ai/prompt.ts";
import { limitsFromHeaders, mockProvider, parseDuration } from "../src/lib/ai/providers.ts";
import type { AiRequest } from "../src/lib/ai/types.ts";

/* the six studio templates, trimmed — prompt.ts takes them as a parameter */
const TEMPLATES = [
  { key: "title", label: "Title", code: "export default function Slide() { return <h1>Deck title</h1>; }\n" },
  { key: "section", label: "Section", code: "export default function Slide() { return <h2>Section</h2>; }\n" },
  { key: "bullets", label: "Bullets", code: 'import { Step } from "stagesmith";\nexport default function Slide() { return <Step at={1}>x</Step>; }\n' },
  { key: "code", label: "Code", code: "export default function Slide() { return <pre>code</pre>; }\n" },
  { key: "quote", label: "Quote", code: "export default function Slide() { return <blockquote>q</blockquote>; }\n" },
  { key: "end", label: "End", code: "export default function Slide() { return <h1>Thank you</h1>; }\n" },
];

const CLEAN_SLIDE = `import { Step } from "stagesmith";
import { Rocket } from "lucide-react";

export default function Slide() {
  return (
    <div style={{ position: "absolute", inset: 0, padding: "88px 84px", display: "flex", flexDirection: "column" }}>
      <h2 style={{ font: "600 48px/1.1 var(--fd)", color: "var(--ink)" }}>Hello <Rocket size={28} color="var(--acc)" /></h2>
      <Step at={1}><p style={{ color: "var(--mut)", borderTop: "1px solid var(--line)" }}>one</p></Step>
    </div>
  );
}
`;

const brief = { title: "Launch plan", mode: "dark" as const, slides: [{ id: "s01", label: "Title" }, { id: "s02", label: "Why now" }], themeVars: ["--acc", "--ink"] };

/* ---------------- fences ---------------- */

test("stripFences takes the fenced block, tolerates prose and an unterminated fence", () => {
  assert.equal(stripFences("Here you go:\n```tsx\nexport default function Slide() {}\n```\nHope it helps"), "export default function Slide() {}\n");
  assert.equal(stripFences("export default function Slide() {}"), "export default function Slide() {}\n");
  assert.equal(stripFences("```tsx\nexport default function Slide() {}\n"), "export default function Slide() {}\n");
  assert.equal(stripFences("```\r\nx\r\n```"), "x\n");
});

/* ---------------- lint ---------------- */

test("lint accepts a clean slide and flags the rule breaks the prompt forbids", () => {
  assert.deepEqual(lintCode("slide", CLEAN_SLIDE), []);
  assert.match(lintCode("slide", CLEAN_SLIDE.replace("var(--ink)", "#fff"))[0], /Hard-coded colour #fff/);
  assert.match(lintCode("slide", CLEAN_SLIDE.replace("var(--mut)", "rgba(0,0,0,.5)"))[0], /rgb\(\)/);
  assert.match(lintCode("slide", 'import x from "framer-motion";\n' + CLEAN_SLIDE)[0], /"framer-motion" is not allowed/);
  // deck-local imports resolve inside the deck (the compiler accepts them) — an edit may keep them
  assert.deepEqual(lintCode("slide", 'import { Panel } from "@/lib/kit";\nimport { x } from "./helpers";\n' + CLEAN_SLIDE), []);
  assert.match(lintCode("slide", CLEAN_SLIDE.replace("Hello", '<img src="https://x.y/a.png" />'))[0], /External URLs/);
  assert.match(lintCode("slide", "function Slide() { return null; }")[0], /default export/);
  assert.match(lintCode("slide", "")[0], /empty/);
  assert.match(lintCode("slide", "```tsx\n" + CLEAN_SLIDE)[0], /fences/);
  // a hex inside a comment is not a colour in the output
  assert.deepEqual(lintCode("slide", "// brand was #ffb454 once\n" + CLEAN_SLIDE), []);
});

test("lint: overlays must not block the slide; theme.css must define both modes and the core variables", () => {
  const blocking = 'export default function CommonOverlay() { return <div style={{ position: "absolute", inset: 0 }}>x</div>; }\n';
  assert.match(lintCode("overlay", blocking)[0], /must not block/);
  assert.deepEqual(lintCode("overlay", blocking.replace("inset: 0", 'inset: 0, pointerEvents: "none"')), []);
  const theme = `:root { --acc: #ffb454; --ink: #fff; --mut: #aaa; --line: rgba(1,1,1,.2); --bg: #000; --fd: sans-serif; --fb: sans-serif; --fm: monospace; }\n[data-theme="light"] { --acc: #c25a08; --ink: #000; --bg: #fff; }\n#root { background: var(--bg); }\n`;
  assert.deepEqual(lintCode("theme", theme), []);
  assert.match(lintCode("theme", theme.replace('[data-theme="light"]', ".light"))[0], /data-theme="light"/);
  assert.match(lintCode("theme", theme.replace("--fm: monospace;", ""))[0], /must define --fm/);
  assert.match(lintCode("theme", "@import url('https://evil.example/x.css');\n" + theme)[0], /fonts\.googleapis\.com/);
});

/* ---------------- prompt assembly ---------------- */

test("generate: one template (by layout, else by hint), the brief, this slide's position — and no other slides' code", () => {
  const req: AiRequest = { kind: "slide", mode: "generate", path: "slides/s02.tsx", brief, layout: "quote", instruction: "A customer quote" };
  const p = buildPrompt(req, TEMPLATES);
  assert.match(p.user, /"Quote" template/);
  assert.doesNotMatch(p.user, /Thank you/); // the end template is not included
  assert.match(p.user, /2\. Why now ← this one/);
  assert.match(p.user, /Theme variables available: --acc --ink/);
  assert.equal(p.maxTokens, MAX_TOKENS.slide);
  assert.ok(p.system.includes(KIT_CORE) && !p.system.includes(KIT_FX) && !p.system.includes(KIT_CHROME));

  const hinted = pickTemplate(TEMPLATES, undefined, "the agenda: five points for today");
  assert.equal(hinted?.key, "bullets");
  assert.equal(pickTemplate(TEMPLATES, "nope", "closing thank you slide")?.key, "end");
  assert.equal(pickTemplate(TEMPLATES, undefined, "something vague")?.key, "bullets");
});

test("edit: sends the current file and the instruction, no template; repair sends the error", () => {
  const edit: AiRequest = { kind: "slide", mode: "edit", path: "slides/s01.tsx", brief, current: CLEAN_SLIDE, instruction: "Make the headline shorter and add an Aurora background hint" };
  const p = buildPrompt(edit, TEMPLATES);
  assert.match(p.user, /Current slide \(slides\/s01\.tsx\):/);
  assert.ok(p.user.includes(CLEAN_SLIDE.trim()));
  assert.match(p.user, /Instruction: Make the headline shorter/);
  assert.doesNotMatch(p.user, /template/);
  assert.ok(p.system.includes(KIT_FX), "the Aurora mention pulls in the effects module");

  const repair: AiRequest = { kind: "slide", mode: "repair", path: "slides/s01.tsx", brief, current: "bad", error: "Unexpected token at 3:4" };
  const r = buildPrompt(repair, TEMPLATES);
  assert.match(r.user, /fails:\nUnexpected token at 3:4/);
  assert.match(r.user, /smallest change/);
});

test("kit modules by kind: bg gets effects, overlay gets chrome, theme gets nothing", () => {
  assert.deepEqual(selectKitModules("bg", ""), [KIT_CORE, KIT_FX]);
  assert.deepEqual(selectKitModules("overlay", ""), [KIT_CORE, KIT_CHROME]);
  assert.deepEqual(selectKitModules("theme", "anything"), []);
  assert.deepEqual(selectKitModules("slide", "plain bullets"), [KIT_CORE]);
});

test("a typical per-slide prompt stays inside the free-tier input budget (plan §4: ~3K, hard ceiling 4K)", () => {
  const bigBrief = { ...brief, slides: Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, label: `Slide number ${i + 1} about a thing` })) };
  const gen = buildPrompt({ kind: "slide", mode: "generate", path: "slides/s9.tsx", brief: bigBrief, layout: "bullets", instruction: "x".repeat(600) }, TEMPLATES);
  assert.ok(estimateTokens(gen.system + gen.user) < 3000, `generate prompt ≈ ${estimateTokens(gen.system + gen.user)} tokens`);
  const edit = buildPrompt({ kind: "slide", mode: "edit", path: "slides/s9.tsx", brief: bigBrief, current: CLEAN_SLIDE.repeat(4), instruction: "tighten" }, TEMPLATES);
  assert.ok(estimateTokens(edit.system + edit.user) < 4000, `edit prompt ≈ ${estimateTokens(edit.system + edit.user)} tokens`);
});

/* ---------------- provider plumbing ---------------- */

test("parseDuration understands Groq's reset header formats", () => {
  assert.equal(parseDuration("7.66s"), 7660);
  assert.equal(parseDuration("2m59.56s"), 179560);
  assert.equal(parseDuration("1h2m3s"), 3723000);
  assert.equal(parseDuration("350ms"), 350);
  assert.equal(parseDuration("12"), 12000);
  assert.equal(parseDuration(""), undefined);
  assert.equal(parseDuration(null), undefined);
});

test("limitsFromHeaders maps the x-ratelimit-* headers and drops what is missing", () => {
  const h = new Map([
    ["x-ratelimit-limit-tokens", "8000"],
    ["x-ratelimit-remaining-tokens", "1234"],
    ["x-ratelimit-reset-tokens", "45.5s"],
    ["x-ratelimit-remaining-requests", "998"],
  ]);
  assert.deepEqual(limitsFromHeaders({ get: (k) => h.get(k) ?? null }), { remainingRequests: 998, limitTokens: 8000, remainingTokens: 1234, resetTokensMs: 45500 });
});

test("mock provider: generate → clean slide, edit → current file kept, repair → known-good; all pass lint after fence stripping", async () => {
  const mock = mockProvider();
  const gen = await mock.complete(buildPrompt({ kind: "slide", mode: "generate", path: "slides/s02.tsx", brief, instruction: "Why now" }, TEMPLATES), {});
  const genCode = stripFences(gen.text);
  assert.match(genCode, /Why now/);
  assert.deepEqual(lintCode("slide", genCode), []);
  assert.ok(gen.usage.totalTokens > 0 && gen.limits.limitTokens === 8000);

  const edit = await mock.complete(buildPrompt({ kind: "slide", mode: "edit", path: "slides/s01.tsx", brief, current: CLEAN_SLIDE, instruction: "shorter" }, TEMPLATES), {});
  const editCode = stripFences(edit.text);
  assert.ok(editCode.includes(CLEAN_SLIDE.trim()));
  assert.match(editCode, /AI edit: shorter/);
  assert.deepEqual(lintCode("slide", editCode), []);

  const broken = mockProvider({ brokenFirst: true });
  const first = stripFences((await broken.complete(buildPrompt({ kind: "slide", mode: "generate", path: "slides/s02.tsx", brief, instruction: "x" }, TEMPLATES), {})).text);
  assert.ok(lintCode("slide", first).length > 0, "the first answer is deliberately broken");
  const fixed = stripFences((await broken.complete(buildPrompt({ kind: "slide", mode: "repair", path: "slides/s02.tsx", brief, current: first, error: "lint" }, TEMPLATES), {})).text);
  assert.deepEqual(lintCode("slide", fixed), []);

  for (const kind of ["bg", "overlay", "theme"] as const) {
    const r = await mock.complete(buildPrompt({ kind, mode: "generate", path: kind === "theme" ? "theme.css" : `${kind}/common.tsx`, brief, instruction: "x" }, TEMPLATES), {});
    assert.deepEqual(lintCode(kind, stripFences(r.text)), [], kind);
  }
});
