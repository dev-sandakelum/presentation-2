#!/usr/bin/env node
/**
 * Builds the 21-slide navigation benchmark deck used by scripts/nav-measure.mjs.
 *
 * Realistic studio shape: six slide templates cycled, every slide importing a
 * shared helper (`@/lib/kit`) so dependency-aware compile caching is actually
 * exercised, three slides with image assets, a code background + overlay.
 *
 * Usage: node scripts/make-nav-deck.mjs [deckId]   (default: nav-21)
 */
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const deckId = process.argv[2] || "nav-21";
const root = join(process.cwd(), "decks", deckId);
const SLIDES = 21;

/* small but real PNGs (800×450) — uncompressed deflate, no dependency */
function makePng(index, W = 800, H = 450) {
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = W * 3 + 1;
  const raw = Buffer.alloc(row * H);
  const base = (index * 61) % 256;
  for (let y = 0; y < H; y++) {
    const o = y * row;
    raw[o] = 0;
    for (let x = 0; x < W; x++) {
      const p = o + 1 + x * 3;
      raw[p] = (base + ((x * y) >> 9)) & 255;
      raw[p + 1] = (base + 90 + (x >> 2)) & 255;
      raw[p + 2] = (base + 160 + (y >> 2)) & 255;
    }
  }
  const blocks = [];
  let off = 0;
  while (off < raw.length) {
    const size = Math.min(65535, raw.length - off);
    const last = off + size >= raw.length ? 1 : 0;
    const header = Buffer.alloc(5);
    header[0] = last;
    header.writeUInt16LE(size, 1);
    header.writeUInt16LE(size ^ 0xffff, 3);
    blocks.push(header, raw.subarray(off, off + size));
    off += size;
  }
  let a = 1, b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((b << 16) | a) >>> 0);
  const idat = Buffer.concat([Buffer.from([0x78, 0x01]), ...blocks, adler]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const KIT = `import type { ReactNode } from "react";

/** shared slide chrome — imported by every slide so the compile cache has a real dependency */
export function Panel({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div style={{ position: "absolute", inset: 0, padding: "88px 84px", display: "flex", flexDirection: "column" }}>
      <p style={{ font: "500 11px var(--fm)", letterSpacing: ".24em", textTransform: "uppercase", color: "var(--mut)", margin: 0 }}>{eyebrow}</p>
      <h2 style={{ font: "600 52px/1.08 var(--fd)", letterSpacing: "-.035em", color: "var(--ink)", margin: "18px 0 28px" }}>{title}</h2>
      {children}
    </div>
  );
}

export const LOREM = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.";
`;

const templates = {
  title: (i) => `import { Panel } from "@/lib/kit";

export default function Slide() {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 22 }}>
      <p style={{ font: "500 12px var(--fm)", letterSpacing: ".24em", textTransform: "uppercase", color: "var(--mut)" }}>Benchmark · slide ${i}</p>
      <h1 style={{ font: "600 92px/1 var(--fd)", letterSpacing: "-.045em", color: "var(--ink)", margin: 0 }}>Navigation ${i}</h1>
      <p style={{ font: "400 24px/1.5 var(--fb)", color: "var(--mut)" }}>A subtitle that says what this deck is about.</p>
    </div>
  );
}
`,
  bullets: (i) => `import { Step } from "stagesmith";
import { Panel, LOREM } from "@/lib/kit";

export default function Slide() {
  const items = [
    ["First point", LOREM],
    ["Second point", "Another sentence that supports it."],
    ["Third point", "A final supporting sentence."],
  ];
  return (
    <Panel eyebrow="Slide ${i}" title="Three points, revealed in steps">
      <div style={{ display: "flex", flexDirection: "column" }}>
        {items.map(([h, p], k) => (
          <Step at={k} key={h}>
            <div style={{ borderTop: "1px solid var(--line)", padding: "18px 0", display: "flex", gap: 26 }}>
              <span style={{ font: "500 13px var(--fm)", color: "var(--mut)", paddingTop: 8 }}>0{k + 1}</span>
              <div>
                <h4 style={{ font: "600 20px var(--fd)", color: "var(--ink)", margin: 0 }}>{h}</h4>
                <p style={{ font: "400 16px/1.5 var(--fb)", color: "var(--mut)", margin: "6px 0 0" }}>{p}</p>
              </div>
            </div>
          </Step>
        ))}
      </div>
    </Panel>
  );
}
`,
  code: (i) => `import { Panel } from "@/lib/kit";

export default function Slide() {
  const snippet = [
    "export function hello() {",
    "  return <div>world ${i}</div>",
    "}",
  ].join("\\n");
  return (
    <Panel eyebrow="Slide ${i}" title="A code slide">
      <div style={{ border: "1px solid var(--line)", borderRadius: 14, background: "var(--card)", overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 18px", borderBottom: "1px solid var(--line)", font: "500 11px var(--fm)", letterSpacing: ".16em", textTransform: "uppercase", color: "var(--mut)" }}>
          <span>example.tsx</span><span>tsx</span>
        </div>
        <pre style={{ margin: 0, padding: "18px 20px", font: "400 16px/1.7 var(--fm)", color: "var(--ink2)" }}>{snippet}</pre>
      </div>
    </Panel>
  );
}
`,
  quote: (i) => `import { Panel } from "@/lib/kit";

export default function Slide() {
  return (
    <div style={{ position: "absolute", inset: 0, padding: "110px 96px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
      <blockquote style={{ font: "500 32px/1.45 var(--fd)", color: "var(--ink)", borderLeft: "4px solid var(--acc)", paddingLeft: 30, margin: 0, maxWidth: "54ch" }}>
        "Quote number ${i}, worth building a slide around."
      </blockquote>
      <p style={{ font: "500 12px var(--fm)", letterSpacing: ".18em", textTransform: "uppercase", color: "var(--mut)", margin: "26px 0 0" }}>Attribution</p>
    </div>
  );
}
`,
  image: (i) => `import { Img } from "stagesmith";
import { Panel } from "@/lib/kit";

export default function Slide() {
  return (
    <Panel eyebrow="Slide ${i}" title="A picture slide">
      <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 28, alignItems: "center" }}>
        <p style={{ font: "400 20px/1.6 var(--fb)", color: "var(--mut)", margin: 0 }}>Images are decoded before the slide is shown, so the picture never pops in late.</p>
        <Img name="assets/photo-${(i % 3) + 1}.png" alt="" style={{ width: "100%", borderRadius: 14, border: "1px solid var(--line)" }} />
      </div>
    </Panel>
  );
}
`,
  section: (i) => `import { Panel, LOREM } from "@/lib/kit";

export default function Slide() {
  return (
    <Panel eyebrow="Section ${String(i).padStart(2, "0")}" title="A section heading">
      <p style={{ font: "400 22px/1.55 var(--fb)", color: "var(--mut)", margin: 0, maxWidth: "56ch" }}>{LOREM}</p>
    </Panel>
  );
}
`,
};
const ORDER = ["title", "section", "bullets", "code", "image", "quote"];

rmSync(root, { recursive: true, force: true });
for (const d of ["slides", "notes", "assets", "bg", "overlay", "lib"]) mkdirSync(join(root, d), { recursive: true });

const slides = [];
for (let i = 1; i <= SLIDES; i++) {
  const id = `s${String(i).padStart(2, "0")}`;
  const kind = i === 1 ? "title" : i === SLIDES ? "quote" : ORDER[i % ORDER.length];
  slides.push({ id, label: `${i} · ${kind}` });
  writeFileSync(join(root, "slides", `${id}.tsx`), templates[kind](i));
  writeFileSync(join(root, "notes", `${id}.md`), `# Notes ${i}\n\nSpeaker notes for slide ${i}.\n`);
}
for (let k = 1; k <= 3; k++) writeFileSync(join(root, "assets", `photo-${k}.png`), makePng(k));
writeFileSync(join(root, "lib", "kit.tsx"), KIT);
writeFileSync(
  join(root, "bg", "common.tsx"),
  `import { Glow, GridLines, Vignette } from "stagesmith";

export default function CommonBg() {
  return (
    <>
      <Glow />
      <GridLines />
      <Vignette strength={0.32} />
    </>
  );
}
`,
);
writeFileSync(
  join(root, "overlay", "common.tsx"),
  `import { CornerMarks, Footer, Progress } from "stagesmith";

export default function CommonOverlay() {
  return (
    <>
      <CornerMarks inset={20} />
      <Footer text="Chassé" />
      <Progress />
    </>
  );
}
`,
);
// the default studio theme minus the Google-fonts @import — keeps the
// benchmark independent of font CDN latency
writeFileSync(
  join(root, "theme.css"),
  `:root {
  --acc: #ffb454; --acc2: #ff8fa3; --ink: #f3eff9; --ink2: #efeaf7; --mut: #a59dbb;
  --line: rgba(165, 157, 187, 0.22); --card: rgba(255, 255, 255, 0.05); --card2: rgba(255, 255, 255, 0.015);
  --bg: #100e17; --grid: rgba(255, 255, 255, 0.035); --glow: rgba(255, 180, 84, 0.16); --glow2: rgba(255, 122, 144, 0.1);
  --fd: 'Space Grotesk', -apple-system, 'Segoe UI', sans-serif; --fb: 'Instrument Sans', -apple-system, 'Segoe UI', sans-serif;
  --fm: 'JetBrains Mono', ui-monospace, 'SF Mono', Consolas, monospace; --fbrand: 'Fraunces', Georgia, serif;
}
[data-theme="light"] {
  --acc: #c25a08; --acc2: #b4234a; --ink: #1d1a2c; --ink2: #16132a; --mut: #5f5877;
  --line: rgba(95, 88, 119, 0.25); --card: rgba(255, 255, 255, 0.72); --card2: rgba(255, 255, 255, 0.35);
  --bg: #f6f4fa; --grid: rgba(40, 30, 90, 0.06); --glow: rgba(194, 90, 8, 0.1); --glow2: rgba(200, 50, 79, 0.06);
}
#root { background: var(--bg); color: var(--ink); font-family: var(--fb); }
`,
);

const deck = {
  format: "smdeck",
  format_version: 1,
  id: deckId,
  title: "Navigation benchmark (21 slides)",
  created: new Date().toISOString(),
  modified: new Date().toISOString(),
  settings: { size: [1280, 720], defaultMode: "dark", transitionMs: 260, bgCrossfadeMs: 450 },
  bg: { type: "code", path: "bg/common.tsx" },
  overlay: { type: "code", path: "overlay/common.tsx" },
  slides,
};
writeFileSync(join(root, "deck.json"), JSON.stringify(deck, null, 2) + "\n");
console.log(`deck '${deckId}' created: ${SLIDES} slides (shared lib/kit.tsx dep, 3 image slides, code bg + overlay)`);
