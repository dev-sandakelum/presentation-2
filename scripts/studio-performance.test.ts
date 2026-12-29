import { parseDeckTsx } from "../src/lib/stagesmith/deck-text.ts";
import test from "node:test";
import { bundleSlide, disposeCompilers } from "../studio/engine/compiler.mjs";
import { watchFolder } from "../studio/engine/watcher.mjs";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { sourceIndex } from "../src/lib/stagesmith/compiler/source-index.mjs";
import { pollDelay, previewDelay } from "../src/lib/stagesmith/compiler/timing.mjs";

test("incremental builds isolate concurrent edits and recover from syntax errors", async t => {
  t.after(disposeCompilers);
  const compile = (text: string) => bundleSlide("slide.tsx", {
    resolve: () => ({path: "slide.tsx", namespace: "ss-virtual"}),
    load: () => ({contents: text, loader: "tsx"}),
  }, "test").then(result => result.outputFiles[0].text);
  await assert.rejects(compile("export default ("));
  const results = await Promise.all(["first", "second"].map(value => compile('export default "' + value + '"')));
  assert.match(results[0], /first/);
  assert.match(results[1], /second/);
  assert.match(await compile('export default "third"'), /third/);
});

test("folder events reach remaining subscribers after one tab closes", {timeout: 5000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "studio-watch-"));
  const file = join(dir, "slide.tsx");
  let count = 0;
  const close = watchFolder(dir, () => count++);
  const event = Promise.withResolvers<string>();
  const stop = watchFolder(dir, event.resolve);
  t.after(async () => {
    stop();
    await unlink(file);
    await rmdir(dir);
  });
  close();
  await writeFile(file, "export default 1");
  assert.equal(await event.promise, "change");
  assert.equal(count, 0);
});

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
