"use client";

import type { DeckJson, DeckBundle, DeckSummary, FileRow, Source, ThemeMode } from "./types";
import type { AiRunState } from "@/lib/ai/types";
import * as local from "./browser-store";
import * as desktop from "./desktop-store";
import * as transfer from "./transfer";
import { maybeRequestWriteAccess } from "./permission";
import { fetchJsonViaWorker } from "./fetch-worker";
import { mapPool, firstPoolError } from "./parallel";
import type { DesktopGitPublishResult, DesktopGitStatus } from "./desktop-fs";

export type { DeckBundle };

/**
 * Typed data layer for the whole studio.
 *
 * Decks live in ONE of THREE stores and every call below dispatches on it:
 *   - "desktop" — the Chassé Studio desktop app's chosen folder, owned and
 *                 permissioned by the Java side through the fs bridge (the
 *                 "fs" capability). Wins over the others whenever it is
 *                 active, replacing the browser's File System Access API
 *                 (whose permission expires every restart inside JCEF).
 *   - "server"  — the app's decks/ folder (only possible when the server's
 *                 file system is writable, i.e. local runs)
 *   - "browser" — THIS browser's IndexedDB (hosted/read-only deployments and
 *                 device-folder projects). No database, no backend storage.
 */

async function j<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(body as { error?: string; message?: string } | null)?.error || (body as { message?: string } | null)?.message || "request failed"}`);
  }
  if (body === null || typeof body !== "object") {
    throw new Error("Malformed response from server");
  }
  return body as T;
}

/**
 * The compile POST runs in the JSON worker: fetch bookkeeping AND JSON.parse
 * of (potentially hundreds of KB of) compiled module code stay off the main
 * thread so the loading screen keeps animating while Present mode prepares.
 * Throw semantics mirror {@link j} exactly — transport failures throw so the
 * transient-retry ladder still sees them.
 */
async function compilePost<T>(payload: unknown): Promise<T> {
  const res = await fetchJsonViaWorker<T>("/api/compile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 0) {
    throw new Error(res.error || "request failed");
  }
  if (!res.ok) {
    const body = res.body as { error?: string; message?: string } | null;
    throw new Error(`HTTP ${res.status}: ${body?.error || body?.message || "request failed"}`);
  }
  if (res.body === null || typeof res.body !== "object") {
    throw new Error("Malformed response from server");
  }
  return res.body;
}

/* ------------------------------------------------------------------ */
/* object-URL hygiene (export blobs must not leak)                      */
/* ------------------------------------------------------------------ */

const EXPORT_URL_TTL_MS = 10 * 60 * 1000; // 10 min — survives even a slow native Save-as
const exportUrls = new Set<string>();
let unloadHookInstalled = false;

/**
 * Every object URL created for an export is eventually revoked: after 10
 * minutes at the latest (a native Save-as dialog can stay open for minutes),
 * and immediately when the page hides (an export URL is never needed again
 * after the click that consumed it).
 */
function scheduleObjectUrlRevoke(url: string): void {
  exportUrls.add(url);
  setTimeout(() => {
    exportUrls.delete(url);
    URL.revokeObjectURL(url);
  }, EXPORT_URL_TTL_MS);
  if (!unloadHookInstalled && typeof window !== "undefined") {
    unloadHookInstalled = true;
    const flush = () => {
      for (const u of [...exportUrls]) URL.revokeObjectURL(u);
      exportUrls.clear();
    };
    window.addEventListener("pagehide", flush);
  }
}

/* ------------------------------------------------------------------ */
/* capabilities                                                        */
/* ------------------------------------------------------------------ */

export interface Capabilities {
  /** can the server store decks in its own decks/ folder? (local runs: yes) */
  fsWritable: boolean;
}

let capsPromise: Promise<Capabilities> | null = null;

export function getCapabilities(): Promise<Capabilities> {
  if (!capsPromise) {
    capsPromise = fetch("/api/capabilities", { cache: "no-store" })
      .then((r) => j<Capabilities>(r))
      .catch(() => ({ fsWritable: false })); // unreachable server → browser store
  }
  return capsPromise;
}

/** where NEW decks go when the caller doesn't specify */
export async function defaultStore(): Promise<DeckStore> {
  // the desktop app owns the decks folder whenever the fs capability is
  // active — new decks belong there, not in a browser that can't keep access
  if (await desktop.isDesktopFsActive()) return "desktop";
  const caps = await getCapabilities();
  return caps.fsWritable ? "server" : "browser";
}

/** where does THIS deck live? desktop (when active) > browser > server */
async function deckStoreOf(deckId: string): Promise<DeckStore> {
  if (await desktop.isDesktopFsActive()) {
    if (await desktop.hasDeck(deckId)) return "desktop";
  }
  return (await local.hasDeck(deckId)) ? "browser" : "server";
}

/** THE one asset-URL builder for route-served decks — every path segment is
 *  percent-encoded, so file names with spaces, brackets, #, % and non-English
 *  letters all work ("Minimal Blue and Pastel Ribbon Background.png" →
 *  "Minimal%20Blue%20and%20Pastel%20Ribbon%20Background.png"). */
export function assetRouteUrl(deckId: string, path: string): string {
  return `/api/assets/${encodeURIComponent(deckId)}/${path
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/")}`;
}

/* ------------------------------------------------------------------ */
/* module resolution (StageFrame)                                      */
/* ------------------------------------------------------------------ */

/** deck asset URL map for the runtime config (browser + desktop decks) */
export async function getAssetMap(deckId: string, version: string | number): Promise<Record<string, string> | null> {
  const store = await deckStoreOf(deckId);
  if (store === "desktop") return desktop.getAssetMap(deckId, version);
  if (store === "browser") return local.getAssetMap(deckId, version);
  return null;
}

/** Base path for runtime asset() lookups. Desktop uses JCEF interception. */
export async function getAssetBaseUrl(deckId: string): Promise<string> {
  const store = await deckStoreOf(deckId);
  if (store === "desktop") return desktop.getAssetBaseUrl(deckId);
  return `/api/assets/${encodeURIComponent(deckId)}`;
}

/** Shared store-aware resolver used by the stage, thumbnails, and Present. */
export async function resolveAssetUrl(deckId: string, path: string, runtimeMap?: Record<string, string> | null): Promise<string> {
  const mapped = runtimeMap?.[path];
  if (mapped) return mapped;
  const store = await deckStoreOf(deckId);
  if (store === "browser") {
    const dataUrl = await local.getAssetDataUrl(deckId, path);
    if (dataUrl) return dataUrl;
    throw new Error(`Asset not found: ${path}`);
  }
  if (store === "desktop") {
    const url = await desktop.getAssetUrl(deckId, path);
    if (url) return url;
    throw new Error(`Asset not found: ${path}`);
  }
  return assetRouteUrl(deckId, path);
}

/** Short, user-readable explanation after an img request fails. */
export async function assetLoadFailureReason(url: string): Promise<string> {
  try {
    const response = await fetch(url, { method: "HEAD", cache: "no-store" });
    const code = response.headers.get("X-Chasse-Error-Code");
    if (code === "NOT_FOUND" || response.status === 404) return "File not found";
    if (code === "FORBIDDEN" || response.status === 403) return "Access denied";
    if (code === "BAD_REQUEST" || response.status === 416) return "Invalid asset path or range";
    if (code === "TOO_LARGE") return "Image is too large; update the desktop app";
    return `Image request failed (HTTP ${response.status})`;
  } catch {
    return "The browser blocked the image request";
  }
}

/** classify a module-load failure as TRANSIENT (network hiccup, request
 *  aborted mid-flight — Chromium reports fetch aborts as
 *  "signal is aborted without reason" inside embedded webviews) — such
 *  failures say nothing about the code and must be retried, never shown as
 *  "Compile error". */
export function isTransientLoadError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /aborted|aborterror|failed to fetch|networkerror|timeout|timed out|temporarily|ERR_NETWORK|ERR_ABORTED|ERR_CONNECTION|ERR_INTERNET|load cancelled/i.test(message);
}

export interface ModuleInfo {
  /** compile URL (server decks) */
  url: string | null;
  /** inline compiled ESM (browser decks) */
  code: string | null;
  /** version key — output hash */
  ver: string;
  steps: number;
  error: string | null;
  /** deck files that took part in the bundle (entry first) */
  deps?: string[];
}

/* ------------------------------------------------------------------ */
/* compiled-module cache — content-addressed, one entry per module      */
/* ------------------------------------------------------------------ */
/**
 * An entry is VALID while every file of its dependency closure still has
 * the stamp it was compiled with:
 *   - a file open in the editor        → `o:<hash of the live buffer>`
 *   - a file known from the deck rows  → `d:<size:mtime>`
 *   - anything else                    → `v:<deck signature>`
 * So typing in slide 7 recompiles slide 7 and nothing else, saving the deck
 * recompiles nothing whose content did not move, and an edit to a shared
 * helper recompiles exactly the slides that import it. (The old cache keyed
 * every module by deck signature + a hash of ALL live buffers and evicted
 * the whole deck on every change — a slide switch that merely loaded the
 * slide's file into the editor recompiled slide, background, overlay and
 * every thumbnail.)
 *
 * The cache is BOUNDED (LRU): a compiled slide is tens to hundreds of KB of
 * ESM text.
 */
interface ModuleEntry {
  info: ModuleInfo;
  /** dependency path → stamp at compile time */
  stamps: Record<string, string>;
}
const moduleCache = new Map<string, ModuleEntry>();
const MODULE_CACHE_MAX_ENTRIES = 240;
const MODULE_CACHE_MAX_CHARS = 48 * 1024 * 1024; // ≈96 MB of UTF-16 at most
let moduleCacheChars = 0;

function moduleKey(deckId: string, path: string): string {
  return `${deckId}:${path}`;
}

function moduleCacheDelete(key: string): void {
  const old = moduleCache.get(key);
  if (!old) return;
  moduleCache.delete(key);
  moduleCacheChars -= old.info.code?.length ?? 0;
}

function moduleCacheSet(key: string, entry: ModuleEntry): void {
  moduleCacheDelete(key);
  moduleCache.set(key, entry);
  moduleCacheChars += entry.info.code?.length ?? 0;
  for (const k of moduleCache.keys()) {
    if (moduleCache.size <= MODULE_CACHE_MAX_ENTRIES && moduleCacheChars <= MODULE_CACHE_MAX_CHARS) break;
    if (k === key) continue;
    moduleCacheDelete(k);
  }
}

/** diagnostics (memory measurements) */
export function moduleCacheStats(): { entries: number; chars: number } {
  return { entries: moduleCache.size, chars: moduleCacheChars };
}

/** fnv1a — cheap, non-cryptographic, enough for change detection */
function fnv(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + "." + text.length.toString(36);
}

/** on-disk identity of every deck file (`size:mtime`), registered by the
 *  editor from the bundle's file rows — lets a module stay cached across
 *  deck-signature changes that did not touch its files */
const deckFileStamps = new Map<string, Record<string, string>>();
export function setDeckFileStamps(deckId: string, rows: ReadonlyArray<{ path: string; size: number; mtime: number }>): void {
  const map: Record<string, string> = {};
  for (const r of rows) map[r.path] = `${r.size}:${r.mtime}`;
  deckFileStamps.set(deckId, map);
}

/** live editor buffers (path → text) per deck — compiled INSTEAD of the
 *  saved file, so the preview tracks keystrokes before autosave */
const liveCompileOverrides = new Map<string, Record<string, string>>();
/** per overrides object: path → hash (and "*" → hash of the whole set) */
const overrideHashes = new WeakMap<Record<string, string>, Map<string, string>>();

export function setLiveCompileOverrides(deckId: string, files: Record<string, string>): void {
  liveCompileOverrides.set(deckId, { ...files });
}

/** content hash of a buffer as it was READ FROM DISK — while the live buffer
 *  still equals it, the file keeps its disk stamp, so merely opening a slide
 *  in the editor never invalidates anything compiled from the saved file */
const pristineHashes = new Map<string, Record<string, string>>();
export function markBufferPristine(deckId: string, path: string, text: string): void {
  let m = pristineHashes.get(deckId);
  if (!m) {
    m = {};
    pristineHashes.set(deckId, m);
  }
  m[path] = fnv(text);
}

function overrideHashOf(overrides: Record<string, string>, path: string): string | null {
  const text = overrides[path];
  if (text === undefined) return null;
  let m = overrideHashes.get(overrides);
  if (!m) {
    m = new Map();
    overrideHashes.set(overrides, m);
  }
  let h = m.get(path);
  if (h === undefined) {
    h = fnv(text);
    m.set(path, h);
  }
  return h;
}

function overrideSetHash(overrides: Record<string, string>): string {
  let m = overrideHashes.get(overrides);
  if (!m) {
    m = new Map();
    overrideHashes.set(overrides, m);
  }
  let h = m.get("*");
  if (h === undefined) {
    h = fnv(Object.keys(overrides).sort().map((p) => `${p}\0${overrideHashOf(overrides, p)}`).join("\x01"));
    m.set("*", h);
  }
  return h;
}

function stampFor(deckId: string, path: string, version: string | number, overrides: Record<string, string>): string {
  const o = overrideHashOf(overrides, path);
  if (o !== null && pristineHashes.get(deckId)?.[path] !== o) return `o:${o}`;
  const d = deckFileStamps.get(deckId)?.[path];
  if (d !== undefined) return `d:${d}`;
  return `v:${version}`;
}

function entryValid(deckId: string, entry: ModuleEntry, version: string | number, overrides: Record<string, string>): boolean {
  for (const dep in entry.stamps) {
    if (entry.stamps[dep] !== stampFor(deckId, dep, version, overrides)) return false;
  }
  return true;
}

/** the cached module when it is current — synchronous, no work at all */
export function peekModule(deckId: string, path: string, version: string | number): ModuleInfo | null {
  const entry = moduleCache.get(moduleKey(deckId, path));
  if (!entry) return null;
  return entryValid(deckId, entry, version, liveCompileOverrides.get(deckId) ?? {}) ? entry.info : null;
}

/** the live-edit state RELEVANT to one module: stamps of its known
 *  dependency closure (just the entry file until it compiled once). Stable
 *  while nothing the module depends on changes — the filmstrip keys each
 *  thumbnail on it, so a keystroke in slide 7 leaves the other twenty
 *  thumbnails (and their compiles) untouched. */
export function liveSignatureFor(deckId: string, path: string, version: string | number): string {
  const overrides = liveCompileOverrides.get(deckId) ?? {};
  const entry = moduleCache.get(moduleKey(deckId, path));
  const deps = entry ? Object.keys(entry.stamps) : [path];
  return fnv(deps.map((d) => `${d}=${stampFor(deckId, d, version, overrides)}`).join("|"));
}

/** concurrent resolveModule calls for the same request share ONE compile —
 *  the preview, the filmstrip diagnostics and the thumbnail pipeline all
 *  ask for the same modules at the same time */
const inflightModules = new Map<string, Promise<ModuleInfo>>();
type ModulePriority = "selected" | "normal" | "background";
const MODULE_CONCURRENCY = 4;
const PRIORITY_RANK: Record<ModulePriority, number> = { selected: 0, normal: 1, background: 2 };
const moduleQueue: Array<{ key: string; priority: ModulePriority; queuedAt: number; run: () => void; cancel: () => void }> = [];
let activeModuleJobs = 0;
const moduleRequestStates = new Map<string, { status: "queued" | "started" | "finished" | "cancelled"; queuedAt: number; startedAt?: number }>();

/** internal marker so transient transport failures keep their original
 *  message through the retry ladder without turning into generic errors */
class LoadFailure extends Error {}

 
export function getModuleRequestState(deckId: string, path: string, _version?: string | number) {
  const prefix = `${deckId}:${path}:`;
  return [...moduleRequestStates.entries()].filter(([key]) => key.startsWith(prefix)).sort((a, b) => b[1].queuedAt - a[1].queuedAt)[0]?.[1] ?? null;
}

function notifyModuleState(key: string, state: { status: "queued" | "started" | "finished" | "cancelled"; queuedAt: number; startedAt?: number }) {
  moduleRequestStates.set(key, state);
  if (moduleRequestStates.size > 2000) {
    // bounded — settled states are only read by the stall watcher of the
    // slide currently on stage
    for (const [k, v] of moduleRequestStates) {
      if (v.status === "finished" || v.status === "cancelled") moduleRequestStates.delete(k);
      if (moduleRequestStates.size <= 1000) break;
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("stagesmith-module-state", { detail: { key, ...state } }));
}

function sortModuleQueue(): void {
  moduleQueue.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.queuedAt - b.queuedAt);
}

function scheduleModule(key: string, priority: ModulePriority, deckId: string, path: string, work: () => Promise<ModuleInfo>): Promise<ModuleInfo> {
  return new Promise((resolve) => {
    const queuedAt = Date.now();
    notifyModuleState(key, { status: "queued", queuedAt });
    const job = {
      key,
      priority,
      queuedAt,
      cancel: () => {
        notifyModuleState(key, { status: "cancelled", queuedAt });
        console.info("[slide-load] cancelled", { deckId, path, reason: "manual retry replaced queued load" });
        resolve({ url: null, code: null, ver: "cancelled", steps: 1, error: "Load cancelled for retry" });
      },
      run: () => {
        activeModuleJobs++;
        const startedAt = Date.now();
        notifyModuleState(key, { status: "started", queuedAt, startedAt });
        Promise.resolve().then(work).then(resolve, (error) => resolve({ url: null, code: null, ver: "err", steps: 1, error: String(error) })).finally(() => {
          const finishedAt = Date.now();
          notifyModuleState(key, { status: "finished", queuedAt, startedAt });
          activeModuleJobs--;
          console.debug("[slide-load] compiled", { deckId, path, priority: job.priority, queueWaitMs: startedAt - queuedAt, loadMs: finishedAt - startedAt });
          drainModuleQueue();
        });
      },
    };
    moduleQueue.push(job);
    sortModuleQueue();
    drainModuleQueue();
  });
}

function drainModuleQueue(): void {
  while (activeModuleJobs < MODULE_CONCURRENCY && moduleQueue.length) moduleQueue.shift()!.run();
}

/** a queued (not yet started) background job is bumped to the front when a
 *  more urgent caller asks for the same module — the preview's own request
 *  must never wait behind twenty thumbnail compiles */
function promoteQueued(key: string, priority: ModulePriority): void {
  const job = moduleQueue.find((j) => j.key === key);
  if (!job || PRIORITY_RANK[priority] >= PRIORITY_RANK[job.priority]) return;
  job.priority = priority;
  sortModuleQueue();
}

/**
 * One stateless compile of `path` with `overrides` laid over the deck's
 * files and the live editor buffers — store-aware like resolveModule, but
 * uncached and never touching the module cache. Used to check AI-written
 * code before it enters the editor (src/lib/ai/client.ts).
 */
export async function compileCheck(deckId: string, path: string, overrides: Record<string, string>): Promise<{ ok: boolean; error: string | null }> {
  const merged = { ...(liveCompileOverrides.get(deckId) ?? {}), ...overrides };
  const store = await deckStoreOf(deckId);
  let data: { ok: boolean; error?: string };
  if (store === "desktop" || store === "browser") {
    const rec = store === "desktop" ? await desktop.getRecord(deckId) : await local.getRecord(deckId);
    if (!rec) throw new Error("Deck not found");
    data = await compilePost({ files: { ...rec.files, ...merged }, entry: path });
  } else {
    data = await compilePost({ deckId, entry: path, overrides: merged });
  }
  return { ok: data.ok, error: data.ok ? null : data.error || "Compile failed" };
}

/**
 * Resolve a deck layer (slide/bg/overlay) to a loadable module.
 * Server decks → stateless POST /api/compile with the live overrides.
 * Browser/desktop decks → stateless POST /api/compile with the whole file
 * map; the returned bundle is self-contained and is imported by the runtime
 * from a blob URL.
 *
 * Cached per module path, content-addressed (see ModuleEntry above): a hit
 * costs nothing and never touches the network.
 */
export function resolveModule(deckId: string, path: string, version: string | number, priority: ModulePriority = "normal", force = false): Promise<ModuleInfo> {
  const overrides = liveCompileOverrides.get(deckId) ?? {};
  const key = moduleKey(deckId, path);
  const entry = moduleCache.get(key);
  if (entry && !force && entryValid(deckId, entry, version, overrides)) {
    moduleCache.delete(key);
    moduleCache.set(key, entry); // LRU refresh
    return Promise.resolve(entry.info);
  }
  // identical request state → one shared compile. In the studio (file rows
  // registered) the deck signature is not part of the identity: the preview,
  // the filmstrip and the thumbnails may carry different version strings
  // for the very same module
  const requestKey = `${deckId}:${path}:${deckFileStamps.has(deckId) ? "" : version}:${overrideSetHash(overrides)}`;
  const pending = inflightModules.get(requestKey);
  if (pending && !force) {
    promoteQueued(requestKey, priority);
    return pending;
  }
  if (force) {
    moduleCacheDelete(key);
    inflightModules.delete(requestKey);
    const queuedIndex = moduleQueue.findIndex((job) => job.key === requestKey);
    if (queuedIndex >= 0) moduleQueue.splice(queuedIndex, 1)[0].cancel();
  }
  // stamps are taken NOW: an edit that lands while the compile runs must
  // invalidate the result it produces
  const stampNow = (dep: string) => stampFor(deckId, dep, version, overrides);
  const compilePhase = `stagesmith:compile:${deckId}:${path}:${version}`;
  let p!: Promise<ModuleInfo>;
  p = scheduleModule(requestKey, priority, deckId, path, async () => {
    if (typeof performance !== "undefined") performance.mark(`${compilePhase}:start`);
    const runOnce = async (): Promise<ModuleInfo> => {
      try {
        let info: ModuleInfo;
        const store = await deckStoreOf(deckId);
        if (store === "desktop" || store === "browser") {
          const rec = store === "desktop" ? await desktop.getRecord(deckId) : await local.getRecord(deckId);
          if (!rec) throw new Error("Deck not found");
          if (store === "desktop" && rec.files[path] === undefined) {
            // Desktop records stream their noncritical source files after the
            // first slide. Resolve a requested module on demand instead of
            // compiling against an incomplete startup snapshot.
            rec.files[path] = await desktop.readFile(deckId, path);
          }
          const data = await compilePost<{ ok: boolean; js?: string; steps?: number; ver?: string; error?: string; deps?: string[] }>({
            files: { ...rec.files, ...overrides },
            entry: path,
          });
          info = data.ok
            ? { url: null, code: data.js ?? "", ver: data.ver ?? String(data.js?.length ?? 0), steps: data.steps || 1, error: null, deps: data.deps }
            : { url: null, code: null, ver: "err", steps: 1, error: data.error || "Compile failed" };
        } else {
          const data = await compilePost<{ ok: boolean; js?: string; steps?: number; error?: string; ver?: string; deps?: string[] }>({
            deckId,
            entry: path,
            overrides,
          });
          info = data.ok
            ? { url: null, code: data.js ?? "", ver: data.ver ?? "", steps: data.steps || 1, error: null, deps: data.deps }
            : { url: null, code: null, ver: "err", steps: 1, error: data.error || "Compile failed" };
        }
        if (!info.error) {
          const deps = info.deps && info.deps.length ? info.deps : [path];
          const stamps: Record<string, string> = {};
          for (const dep of deps) stamps[dep] = stampNow(dep);
          if (!stamps[path]) stamps[path] = stampNow(path);
          moduleCacheSet(key, { info, stamps });
        }
        return info;
      } catch (e) {
        throw new LoadFailure((e as Error).message || String(e));
      }
    };
    try {
      try {
        return await runOnce();
      } catch (first) {
        const msg = first instanceof LoadFailure ? first.message : String(first);
        if (!(first instanceof LoadFailure) || !isTransientLoadError(msg)) {
          if (first instanceof LoadFailure) return { url: null, code: null, ver: "err", steps: 1, error: first.message };
          throw first;
        }
        // Transient transport failure (aborted fetch, network drop — common in
        // the embedded webview): retry once before anyone sees an error. A
        // healthy compile must never be reported as "Compile error".
        console.warn(`[slide-load] transient failure for ${path} (${msg}) — retrying once`);
        await new Promise((r) => setTimeout(r, 600));
        try {
          return await runOnce();
        } catch (second) {
          const msg2 = second instanceof LoadFailure ? second.message : String(second);
          // still transient → retryable, and honestly labelled as network
          return { url: null, code: null, ver: "err", steps: 1, error: `${msg2} (network — will retry)` };
        }
      }
    } finally {
      if (typeof performance !== "undefined") {
        performance.mark(`${compilePhase}:end`);
        try { performance.measure(compilePhase, `${compilePhase}:start`, `${compilePhase}:end`); } catch { /* mark may be cleared during navigation */ }
      }
    }
  }).finally(() => {
    if (inflightModules.get(requestKey) === p) inflightModules.delete(requestKey);
  });
  inflightModules.set(requestKey, p);
  return p;
}

/* ------------------------------------------------------------------ */
/* view types                                                          */
/* ------------------------------------------------------------------ */

export type DeckBundleView = DeckBundle;

/** /api/fs — directory browser row */
export interface FsBrowse {
  path: string;
  parent: string | null;
  home: string;
  decksRoot: string;
  writable: boolean;
  dirs: string[];
  truncated?: boolean;
}

/** /api/projects — create-project result */
export interface CreateProjectResult {
  deck: DeckJson;
  deckId: string;
  root: string;
  external: boolean;
}

/** /api/network — phone-reachable URL candidates for the QR panel */
export interface NetworkInfo {
  mode: "lan" | "origin";
  origin: string;
  hostname: string;
  port: number;
  urls: Array<{ url: string; ip: string; iface: string }>;
  hint: string;
}

/** DELETE /api/decks/<id> result — "delete" ALWAYS means "remove from the
 *  library": the project folder and its files stay on disk in every store
 *  (the server keeps the folder and hides it, the desktop app tombstones it,
 *  the browser keeps the device folder). */
export interface DeleteDeckResult {
  ok: boolean;
  removed: boolean;
  external: boolean;
  root: string;
  /** kept for API compatibility — never set by the current stores */
  folderCleanupError?: string;
  needsAccess?: never;
  accessState?: never;
}

/** import result row */
export interface ImportReport {
  deckId: string;
  slides: number;
  files: number;
  warnings: string[];
}

export type DeckStore = "server" | "browser" | "desktop";

/* ------------------------------------------------------------------ */
/* the api facade                                                      */
/* ------------------------------------------------------------------ */

export const api = {
  /* ---------------- listing / bundles ---------------- */

  listDecks: async (): Promise<DeckSummary[]> => {
    const [serverDecks, browserDecks, desktopDecks] = await Promise.all([
      fetch("/api/decks", { cache: "no-store" })
        .then((r) => j<{ decks?: DeckSummary[] }>(r))
        .then((b) => (b.decks ?? []).map((d) => ({ ...d, store: "server" as DeckStore })))
        .catch(() => [] as DeckSummary[]),
      local.listDecks().catch(() => [] as DeckSummary[]),
      desktop.listDecks().catch(() => [] as DeckSummary[]),
    ]);
    // newer, writable copies win on id collisions: desktop > browser > server
    const seen = new Set([...desktopDecks.map((d) => d.id), ...browserDecks.map((d) => d.id)]);
    return [...desktopDecks, ...browserDecks, ...serverDecks.filter((d) => !seen.has(d.id))].sort((a, b) =>
      a.modified < b.modified ? 1 : -1,
    );
  },

  getDeck: async (deckId: string): Promise<DeckBundle> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      const b = await desktop.getBundle(deckId);
      if (b) return b;
    } else if (store === "browser") {
      const b = await local.getBundle(deckId);
      if (b) return b;
    }
    const res = await fetch(`/api/decks/${deckId}`);
    return j<DeckBundle>(res);
  },

  /** Re-read a deck after an observed external folder change. */
  refreshDeck: async (deckId: string): Promise<DeckBundle> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      desktop.dropCaches(deckId);
      const b = await desktop.getBundle(deckId);
      if (b) return b;
    } else if (store === "browser") {
      const b = await local.getBundle(deckId);
      if (b) return b;
    }
    const res = await fetch(`/api/decks/${deckId}`, { cache: "no-store" });
    return j<DeckBundle>(res);
  },

  /** where does this deck live? (used by UI chips + routing) */
  storeOf: async (deckId: string): Promise<DeckStore> => {
    return deckStoreOf(deckId);
  },

  /* ---------------- create / delete ---------------- */

  /** duplicate a deck from ANY other store into the desktop store */
  duplicateIntoDesktop: async (sourceId: string, title: string): Promise<{ deck: DeckJson; deckId: string }> => {
    const b = await api.getDeck(sourceId);
    const assetRows = await api.listAssets(sourceId);
    const assetPaths = new Set(assetRows.map((a) => a.path));
    const files: Record<string, string> = {};
    for (const f of b.files) {
      if (assetPaths.has(f.path)) continue;
      try {
        files[f.path] = await api.readFile(sourceId, f.path);
      } catch {
        /* skip unreadable */
      }
    }
    if (!files["deck.json"]) throw new Error("Source deck could not be read");
    const { deck, deckId } = await desktop.createDeck(title, files);
    for (const a of assetRows) {
      try {
        const url = await api.assetUrl(sourceId, a.path);
        const res = await fetch(url);
        if (res.ok) await desktop.putAssetBytes(deckId, a.path, await res.blob());
      } catch {
        /* best effort — a missing asset shouldn't fail the copy */
      }
    }
    return { deck, deckId };
  },

  createDeck: async (
    title: string,
    opts: { duplicateOf?: string; store?: DeckStore } = {},
  ): Promise<DeckJson> => {
    const store = opts.store ?? (await defaultStore());
    if (store === "desktop") {
      if (opts.duplicateOf) {
        const srcStore = await deckStoreOf(opts.duplicateOf);
        if (srcStore === "desktop") {
          return (await desktop.duplicateDeck(opts.duplicateOf, title)).deck;
        }
        return (await api.duplicateIntoDesktop(opts.duplicateOf, title)).deck;
      }
      return (await desktop.createStarterDeck(title)).deck;
    }
    if (store === "browser") {
      if (opts.duplicateOf) {
        if ((await deckStoreOf(opts.duplicateOf)) === "browser") {
          return (await local.duplicateDeck(opts.duplicateOf, title)).deck;
        }
        // duplicate a server deck into the browser store
        const b = await api.getDeck(opts.duplicateOf);
        const files: Record<string, string> = {};
        for (const f of b.files) {
          try {
            files[f.path] = await api.readFile(opts.duplicateOf, f.path);
          } catch {
            /* skip unreadable */
          }
        }
        if (!files["deck.json"]) throw new Error("Source deck could not be read");
        return (await local.createDeck(title, files)).deck;
      }
      return (await local.createStarterDeck(title)).deck;
    }
    const res = await fetch("/api/decks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, duplicateOf: opts.duplicateOf }),
    });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  deleteDeck: async (deckId: string): Promise<DeleteDeckResult> => {
    // "Delete" only ever removes the deck's entry from the library — the
    // project folder and every file in it stay on disk in ALL stores. No
    // permission is needed for that, so there is no needsAccess path anymore.
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      // Java tombstones the folder (catalog removedFolders) — files kept,
      // and it won't be re-adopted by the next folder scan
      const status = await desktop.desktopFsStatus();
      const r = await desktop.removeFromLibrary(deckId);
      return { ok: true, removed: true, external: false, root: r.path || status.path || "the desktop decks folder" };
    }
    if (store === "browser") {
      // removes THIS browser's working copy (IndexedDB records + blobs);
      // a mirrored device folder and its files stay on disk untouched
      let root = "this browser";
      try {
        const rec = await local.getRecord(deckId);
        if (rec?.device) {
          const { deviceFolderName } = await import("./device");
          root = (await deviceFolderName(deckId)) ?? deckId;
        }
      } catch {
        /* keep the generic label */
      }
      await local.deleteDeck(deckId);
      return { ok: true, removed: true, external: false, root };
    }
    const res = await fetch(`/api/decks/${deckId}`, { method: "DELETE" });
    return j<DeleteDeckResult>(res);
  },

  /* ---------------- files ---------------- */

  readFile: async (deckId: string, path: string): Promise<string> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.readFile(deckId, path);
    if (store === "browser") return local.readFile(deckId, path);
    const res = await fetch(`/api/decks/${deckId}/files?path=${encodeURIComponent(path)}`, { cache: "no-store" });
    const body = await j<{ content?: string }>(res);
    if (typeof body.content !== "string") throw new Error("Empty file response");
    return body.content;
  },

  saveFile: async (deckId: string, path: string, content: string): Promise<string> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.saveFile(deckId, path, content);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.saveFile(deckId, path, content);
    }
    const res = await fetch(`/api/decks/${deckId}/files`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content }),
    });
    return (await j<{ signature: string }>(res)).signature;
  },

  /** batch save — the editor's save queue writes all dirty buffers in one
   *  call (one record mutation for browser/desktop decks, sequential atomic
   *  PUTs for server decks). Returns the deck's new signature. */
  saveFiles: async (deckId: string, entries: Array<{ path: string; content: string; allowEmptyOverwrite?: boolean }>): Promise<string> => {
    if (!entries.length) return api.poll(deckId);
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      // diff writes — only the files that actually changed touch the disk
      return desktop.saveFiles(deckId, entries);
    }
    if (store === "browser") {
      // gesture-gated: an explicit save (Ctrl+S / Save button) whose folder
      // permission lapsed shows the permission sheet NOW; autosave without
      // a gesture is a no-op here and simply keeps the folder mirror queued
      maybeRequestWriteAccess(deckId);
      return local.saveFiles(deckId, entries);
    }
    let sig = "";
    // Parallel bounded PUTs — the writes touch DIFFERENT files, so order is
    // irrelevant; one failure fails the save (first error wins). The returned
    // signature is re-read AFTER all writes settle, because concurrent PUTs
    // each report the deck signature as they saw it mid-flight.
    const slots = await mapPool(
      entries,
      async (e) => {
        const res = await fetch(`/api/decks/${deckId}/files`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: e.path, content: e.content, allowEmptyOverwrite: e.allowEmptyOverwrite === true }),
        });
        return (await j<{ signature: string }>(res)).signature;
      },
      { concurrency: 4, label: "save-files" },
    );
    const firstError = firstPoolError(slots);
    if (firstError) throw firstError;
    sig = await api.poll(deckId);
    return sig;
  },

  deleteFile: async (deckId: string, path: string): Promise<void> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.deleteFile(deckId, path);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.deleteFile(deckId, path);
    }
    const res = await fetch(`/api/decks/${deckId}/files?path=${encodeURIComponent(path)}`, { method: "DELETE" });
    await j(res);
  },

  /* ---------------- slides ---------------- */

  addSlide: async (
    deckId: string,
    opts: { template?: string; label?: string; position?: number; code?: string },
  ): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.addSlide(deckId, opts);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.addSlide(deckId, opts);
    }
    const res = await fetch(`/api/decks/${deckId}/slides`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  patchSlide: async (
    deckId: string,
    slideId: string,
    patch: { label?: string; theme?: ThemeMode | null; bg?: Source | null; overlay?: Source | null },
  ): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.patchSlide(deckId, slideId, patch);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.patchSlide(deckId, slideId, patch);
    }
    const res = await fetch(`/api/decks/${deckId}/slides/${slideId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  deleteSlide: async (deckId: string, slideId: string): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.deleteSlide(deckId, slideId);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.deleteSlide(deckId, slideId);
    }
    const res = await fetch(`/api/decks/${deckId}/slides/${slideId}`, { method: "DELETE" });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  duplicateSlide: async (deckId: string, slideId: string): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.duplicateSlide(deckId, slideId);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.duplicateSlide(deckId, slideId);
    }
    const res = await fetch(`/api/decks/${deckId}/slides/${slideId}/duplicate`, { method: "POST" });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  reorder: async (deckId: string, order: string[]): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.reorderSlides(deckId, order);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.reorderSlides(deckId, order);
    }
    const res = await fetch(`/api/decks/${deckId}/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order }),
    });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  patchDeck: async (
    deckId: string,
    patch: { title?: string; bg?: Source; overlay?: Source; settings?: Partial<DeckJson["settings"]>; ai?: AiRunState | null },
  ): Promise<DeckJson> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.patchDeck(deckId, patch);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.patchDeck(deckId, patch);
    }
    const res = await fetch(`/api/decks/${deckId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return (await j<{ deck: DeckJson }>(res)).deck;
  },

  /* ---------------- polling ---------------- */

  poll: async (deckId: string): Promise<string> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.poll(deckId);
    if (store === "browser") {
      const rec = await local.getRecord(deckId);
      return rec ? local.signatureOf(rec) : "";
    }
    const res = await fetch(`/api/decks/${deckId}/poll`, { cache: "no-store" });
    return (await j<{ signature?: string }>(res)).signature ?? "";
  },

  /* ---------------- assets + code files ---------------- */

  /** preview URL for a deck asset — store-aware (Problem 06): browser decks
   *  have no /api/assets route, so their IndexedDB blobs (or device-folder
   *  files) are served as object URLs; desktop decks get virtual asset URLs;
   *  server decks keep the /api/assets route (always
   *  percent-encoded — spaces, # and unicode all work). */
  assetUrl: async (deckId: string, path: string): Promise<string> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      const url = await desktop.getAssetUrl(deckId, path);
      if (url) return url;
      throw new Error(`Asset not found: ${path}`);
    }
    if (store === "browser") {
      const url = await local.getAssetUrl(deckId, path);
      if (url) return url;
    }
    return assetRouteUrl(deckId, path);
  },

  listAssets: async (deckId: string): Promise<FileRow[]> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.listAssets(deckId);
    if (store === "browser") return local.listAssets(deckId);
    const res = await fetch(`/api/decks/${deckId}/assets`, { cache: "no-store" });
    return (await j<{ assets?: FileRow[] }>(res)).assets ?? [];
  },

  uploadAssets: async (deckId: string, files: File[]): Promise<Array<{ path: string; display: string }>> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.uploadAssets(deckId, files);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.uploadAssets(deckId, files);
    }
    const form = new FormData();
    for (const f of files) form.append("file", f);
    const res = await fetch(`/api/decks/${deckId}/assets`, { method: "POST", body: form });
    const rows = (await j<{ uploaded: Array<{ path: string }> }>(res)).uploaded;
    // server decks keep the original on-disk name — the display name is the file name
    return rows.map((r) => ({ path: r.path, display: r.path.replace("assets/", "") }));
  },

  listCodeFiles: async (deckId: string, dir: "overlay" | "bg"): Promise<FileRow[]> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.listCodeFiles(deckId, dir);
    if (store === "browser") return local.listCodeFiles(deckId, dir);
    const res = await fetch(`/api/decks/${deckId}/code-files?dir=${dir}`, { cache: "no-store" });
    return (await j<{ files?: FileRow[] }>(res)).files ?? [];
  },

  uploadCodeFile: async (deckId: string, dir: "overlay" | "bg", files: File[]): Promise<Array<{ path: string }>> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.uploadCodeFile(deckId, dir, files);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.uploadCodeFile(deckId, dir, files);
    }
    const form = new FormData();
    for (const f of files) form.append("file", f);
    const res = await fetch(`/api/decks/${deckId}/code-files?dir=${dir}`, { method: "POST", body: form });
    return (await j<{ uploaded: Array<{ path: string }> }>(res)).uploaded;
  },

  deleteCodeFile: async (deckId: string, path: string): Promise<void> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.deleteCodeFile(deckId, path);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.deleteCodeFile(deckId, path);
    }
    const res = await fetch(`/api/decks/${deckId}/code-files?path=${encodeURIComponent(path)}`, { method: "DELETE" });
    await j(res);
  },

  /* ---------------- snapshots ---------------- */

  listSnapshots: async (deckId: string): Promise<string[]> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.listSnapshots(deckId);
    if (store === "browser") return local.listSnapshots(deckId);
    const res = await fetch(`/api/decks/${deckId}/snapshots`, { cache: "no-store" });
    return (await j<{ snapshots?: string[] }>(res)).snapshots ?? [];
  },

  snapshot: async (deckId: string, tag: string): Promise<string> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.snapshotDeck(deckId, tag);
    if (store === "browser") return local.snapshotDeck(deckId, tag);
    const res = await fetch(`/api/decks/${deckId}/snapshots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create", tag }),
    });
    return (await j<{ name: string }>(res)).name;
  },

  restoreSnapshot: async (deckId: string, name: string): Promise<void> => {
    const store = await deckStoreOf(deckId);
    if (store === "desktop") return desktop.restoreSnapshot(deckId, name);
    if (store === "browser") {
      maybeRequestWriteAccess(deckId);
      return local.restoreSnapshot(deckId, name);
    }
    const res = await fetch(`/api/decks/${deckId}/snapshots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "restore", name }),
    });
    await j(res);
  },

  /* ---------------- git (desktop decks only) ---------------- */

  /** is this deck folder a git repository on `main`? Only the desktop app
   *  can answer (git runs in its deck folder); browser and server decks are
   *  "not connected" without a request — the toolbar button stays hidden. */
  gitStatus: async (deckId: string): Promise<DesktopGitStatus> => {
    const store = await deckStoreOf(deckId);
    if (store !== "desktop") return { connected: false, reason: "store" };
    return desktop.gitStatus(deckId);
  },

  /** save → stage the deck folder → commit "chasse: update <date time>" → push origin main */
  gitPublish: async (deckId: string): Promise<DesktopGitPublishResult> => {
    const store = await deckStoreOf(deckId);
    if (store !== "desktop") {
      return { ok: false, committed: false, error: "Git is only available in the desktop app." };
    }
    return desktop.gitPublish(deckId);
  },

  /* ---------------- import / export ---------------- */

  importFile: async (file: File, opts: { store?: DeckStore } = {}): Promise<ImportReport> => {
    const store = opts.store ?? (await defaultStore());
    if (store === "desktop") return transfer.importFileToDesktop(file);
    if (store === "browser") return transfer.importFileToBrowser(file);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/import", { method: "POST", body: form });
    return (await j<{ report: ImportReport }>(res)).report;
  },

  importText: async (text: string, name: string, opts: { store?: DeckStore } = {}): Promise<ImportReport> => {
    const store = opts.store ?? (await defaultStore());
    if (store === "desktop") return transfer.importTextToDesktop(text, name);
    if (store === "browser") return transfer.importTextToBrowser(text, name);
    const res = await fetch("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, name }),
    });
    return (await j<{ report: ImportReport }>(res)).report;
  },

  /** export a deck from any store as a downloadable object URL */
  exportDeck: async (deckId: string, format: "smdeck" | "deck.tsx"): Promise<{ url: string; filename: string }> => {
    let blob: Blob;
    let filename: string;
    const store = await deckStoreOf(deckId);
    if (store === "desktop") {
      const rec = await desktop.getRecord(deckId);
      if (!rec) throw new Error("Deck not found");
      // pull binary assets through their store-aware URL for the zip
      const assets: Record<string, Blob> = {};
      for (const p of Object.keys(rec.assets)) {
        try {
          const url = await desktop.getAssetUrl(deckId, p);
          if (url) {
            const r = await fetch(url);
            if (r.ok) assets[p] = await r.blob();
          }
        } catch {
          /* skip unreachable asset */
        }
      }
      if (format === "deck.tsx") {
        const out = await transfer.exportDeck(
          { id: rec.id, title: rec.title, created: "", modified: rec.modified, files: rec.files, assets: {} },
          format,
        );
        blob = out.blob;
        filename = out.filename;
      } else {
        blob = await transfer.exportFilesAsZip(rec.files, assets, rec.title);
        filename = `${deckId}.smdeck`;
      }
    } else if (store === "browser") {
      const rec = await local.getRecord(deckId);
      if (!rec) throw new Error("Deck not found");
      const out = await transfer.exportDeck(rec, format);
      blob = out.blob;
      filename = out.filename;
    } else {
      const res = await fetch(`/api/decks/${deckId}/export?format=${encodeURIComponent(format)}`);
      if (!res.ok) throw new Error("Export failed");
      blob = await res.blob();
      filename = `${deckId}.${format === "smdeck" ? "smdeck" : "deck.tsx"}`;
    }
    // object URL hygiene (Task: memory): revoked after a generous window —
    // long enough that even a desktop Save-as dialog can't outlive it, short
    // enough that repeated exports never accumulate. Also flushed on unload.
    const url = URL.createObjectURL(blob);
    scheduleObjectUrlRevoke(url);
    return { url, filename };
  },

  /* ---------------- server-only helpers ---------------- */

  browseFs: async (dirPath?: string): Promise<FsBrowse> => {
    const q = dirPath ? `?path=${encodeURIComponent(dirPath)}` : "";
    const res = await fetch(`/api/fs${q}`, { cache: "no-store" });
    return j<FsBrowse>(res);
  },

  createFolder: async (dirPath: string): Promise<{ ok: boolean; path: string }> => {
    const res = await fetch("/api/fs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: dirPath }),
    });
    return j<{ ok: boolean; path: string }>(res);
  },

  createProject: async (name: string, location: string): Promise<CreateProjectResult> => {
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, location }),
    });
    return j<CreateProjectResult>(res);
  },

  networkInfo: async (): Promise<NetworkInfo> => {
    const res = await fetch("/api/network", { cache: "no-store" });
    return j<NetworkInfo>(res);
  },
};
