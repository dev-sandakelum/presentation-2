import { parseDeckTsx } from "../src/lib/stagesmith/deck-text.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { sourceIndex } from "../src/lib/stagesmith/compiler/source-index.ts";
import { pollDelay, previewDelay } from "../src/lib/stagesmith/compiler/timing.ts";

test("a 300-slide deck reads only requested files, once per request", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ path: i + ".tsx", size: 48 }));
  const reads: string[] = [];
  const index = sourceIndex(rows, { "7.tsx": "edited" }, async path => {
    reads.push(path);
    return "saved";
  });
  assert.equal(Object.keys(index.files).length, 300);
  assert.equal(await index.load("7.tsx"), "edited");
  assert.deepEqual(await Promise.all([index.load("4.tsx"), index.load("4.tsx")]), ["saved", "saved"]);
  assert.deepEqual(reads, ["4.tsx"]);
});

test("edits never leak into another request, large files and images are excluded", async () => {
  const rows = [{path: "a.tsx", size: 5}, {path: "b.jpg", size: 50}, {path: "c.js", size: 2_000_000}];
  const disk = async () => "saved";
  const first = sourceIndex(rows, {"a.tsx": ""}, disk);
  const second = sourceIndex(rows, {}, disk);
  assert.equal(await first.load("a.tsx"), "");
  assert.equal(await second.load("a.tsx"), "saved");
  assert.throws(() => first.load("b.jpg"));
  assert.throws(() => first.load("c.js"));
  assert.throws(() => first.load("constructor"));
});

test("coalesce normal typing, cap continuous edit delay and back off retries", () => {
  assert.ok(previewDelay(0) > 230);
  assert.equal(previewDelay(2300), 100);
  assert.equal(previewDelay(2600), 0);
  assert.deepEqual([0, 1, 2, 10].map(pollDelay), [1500, 3000, 6000, 24000]);
});

test("browser and server imports keep source text and skip unsafe paths", () => {
  const { files, warnings } = parseDeckTsx("// @file slides/a.tsx\nhello\n// @file ../x\n// @file C:/bad");
  assert.deepEqual(Object.keys(files), ["slides/a.tsx"]);
  assert.equal(files["slides/a.tsx"], "hello");
  assert.equal(warnings.length, 2);
});
