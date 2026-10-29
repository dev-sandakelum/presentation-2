# Decisions

Each decision with its rationale. "Replaced" entries document the earlier
design and why it had to go.

## 1. Folder-is-project — no database

A deck is a plain folder (`deck.json`, `theme.css`, `slides/*.tsx`, `bg/`,
`overlay/`, `notes/`, `assets/`) and that folder is the only truth. No
database anywhere: `prisma/schema.prisma`, `db/custom.db` and `src/lib/db.ts`
are unused scaffolding (nothing imports `@/lib/db`).

Why: decks are code — they want git, plain-text diffs, hand-editing in VS Code,
and copying a folder to move them. A DB would add a second truth to keep in
sync and make "edit in your editor, watch it live in the dashboard"
(signature polling) impossible. The external-projects case is handled with a
tiny link registry (`decks/.registry.json`), not a DB.

## 2. THREE stores with dispatch rules — not one storage service

`client.ts` dispatches every operation to `desktop` / `server` / `browser`
with two rules: `deckStoreOf` (desktop wins when active, else browser, else
server) and `defaultStore` (desktop > server > browser).

Why: it was the smallest change that keeps web-Chrome behavior byte-identical
while letting the desktop app own files. A unified "storage service" abstraction
would have forced all three backends into the same API shape (the fs bridge
has no transactions, IndexedDB has no mtimes) and re-risked the already-working
web path.

## 3. Java owns the decks folder through the fs bridge (REPLACED: browser File System Access API in the embedded window)

The earlier design relied on the File System Access API inside the desktop
app's embedded window. It cannot work:

- This JCEF build (verified against the `jcef-17e805a` jar, audit-phase-0)
  has **no permission-handler API at all** — the browser's "Allow this site
  to edit files?" prompt can never appear, so a stored handle can never be
  re-granted.
- The JCEF browser profile was **in-memory** (no `CefSettings.cache_path`), so
  the IndexedDB fallback (stored handles AND decks) was wiped on every app
  restart — the actual root cause of the "desktop cannot save" bug.

Fixes: the v2 fs bridge (Java chooses/permissions the folder once, persisted
in `~/.chasse-studio/config.json` — nothing expires), plus a persistent
browser profile in desktop 1.3.0. The File System Access API remains only for
real-Chrome device decks, where the permission sheet works.

## 4. ONE save queue — not per-file saving

`useSaveQueue`: 600 ms debounce, changes during a run merge into the next run,
30 s timeout, retry ladder 1 s/3 s/10 s, localStorage recovery snapshot.

Why: per-file saving (the original behavior) raced autosave against
navigation — buffers were lost or half-written when the user left mid-save
("save during navigation" problems). One serialized queue makes
autosave + Ctrl+S + close-flush safe by construction, and the queue's
signature response feeds the 1.5 s poll so the UI never false-reloads after
its own writes.

## 5. Diff writes + atomic writes — crash safety

Only changed files are written (browser: content-hash diff; desktop:
`persistDiff`; server: PUT per changed file). Java writes atomically: temp
file **in the same folder** (same volume → rename is atomic), full flush +
fsync, then rename over the target. `fs.createDeck` writes `deck.json` LAST,
so a half-created deck is never mistaken for a valid one.

Why: a crash, antivirus lock or power loss mid-write must never leave a
corrupt deck.json — the folder must always be in a readable state, and a
retry must simply redo the one file.

## 6. Loopback-only HTTP for big files — never base64 over cefQuery

Binary assets stream through `http://127.0.0.1:<port>/<session-token>/…`
(uploads PUT to the same URL). Defense in depth per request: Host must be
127.0.0.1/localhost with that exact port, a per-session token no other page
knows, Origin (when present) must be the trusted app origin, the path is
re-confined inside the chosen folder, sizes enforced while streaming.

Why: base64 through CefMessageRouter would copy every image through the
JSON bridge (slow, memory-hungry, size-capped), and binding the file server to
`0.0.0.0` would expose deck files to the LAN — the phone server is a separate
listener and shares nothing with this one.

## 7. In-app dialogs + toasts replace alert/confirm/prompt everywhere

`ConfirmDialog` (type-to-confirm for big decks) and `PromptDialog` cover every
destructive/input case; toasts carry all feedback. The desktop app
additionally installs a native JSDialogHandler (1.3.0) as a safety net for
third-party pages.

Why: `window.prompt/alert/confirm` never render in the JCEF webview without a
`JSDialogHandler` — the call hangs silently. Web code must not depend on the
Java side installing one.

## 8. Downloads via Java CefDownloadHandler + bridge events

Java owns the native Save-as (`DownloadBridge`, CefDownloadHandler) and pushes
`download` events (started/saving/progress/completed/failed) which become
toasts with an **Open folder** action (`openDownloadFolder`). The JCEF build
was verified to have CefDownloadHandler before building this.

Rejected alternative: transferring file chunks over the bridge and writing
them from JS — more moving parts (progress, cancellation, encoding, temp
files) for no user gain.

## 9. Popups → system browser via onBeforePopup

`target=_blank` / `window.open` are routed to the user's default browser
(Java `CefLifeSpanHandler.onBeforePopup`).

Why: JCEF has no popup chrome — a native popup window would be a borderless
webview orphaned from the app.

## 10. Blob-URL TTL of 10 minutes + pagehide flush

Export blob URLs are revoked after 10 min and on `pagehide`
(`client.ts scheduleObjectUrlRevoke`).

Why: a native Save-as dialog can stay open for minutes; a short timer would
revoke the URL out from under the pending download. Ten minutes is long enough
for any dialog, short enough that repeated exports don't accumulate memory.

## 11. Update notice, not a wall, when the desktop build lacks "fs"

Older desktop installs keep working: the app detects `cefQuery` without the
`fs` capability, shows a compact "Desktop app update available" notice, and
falls back to the browser store.

Why: the web app must never hard-fail on an old host; and silently using a
data-losing fallback (see #3) without telling the user is worse than the
notice.

## 12. Test strategy: contract mocks + E2E — not React unit tests

- `scripts/test-bridge-contract.mjs` (bun) — **35 assertions**: the real
  web-side desktop store/fs modules driven against a Java-contract mock on
  real disk. If it and Java's `FsServiceTest` (21 assertions, other repo) both
  pass, the two repos agree on the wire contract — the exact thing that broke
  saving when the sides drifted.
- `scripts/e2e-desktop-mock.mjs` (node/playwright-core) — **16 assertions**:
  the real app in Chromium with mocked `cefQuery` + a full Java mock on real
  disk (bridge detection, desktop-store activation, create → files, save
  queue → disk, reload persistence, PromptDialog, clean console).
- Java side: `FsServiceTest` — path confinement, symlink refusal, lifecycle,
  atomicity, limits, error codes.

Why not React unit tests for the hooks: the repo has no unit-test
infrastructure, and the risky logic (queue retry ladders, transport selection,
store dispatch) is exactly what the E2E exercises against the real modules —
unit tests would only restate the implementation.

## 13. Persisted browser profile (desktop 1.3.0) — not "always require a desktop folder"

Fixing only the fs bridge would still lose every deck created before a folder
is chosen. Java 1.3.0 sets a persistent `CefSettings.cache_path`
(`~/.chasse-studio/browser-profile`).

Why: first-run and fallback decks live in the webview's IndexedDB — they must
survive restarts too, and the browser store must be a real fallback, not a
trap.

## 14. Parallel loading: one bounded pool primitive, workers for parse-heavy work

Decision: every loading path that used to await in a loop now runs through
`src/lib/stagesmith/parallel.ts` — a bounded promise pool with input-ordered
results, per-task `AbortController`s (a pool signal fans out to individual
controllers; a timeout aborts exactly one task's fetch), failure isolation
(one bad item is an `Error` slot, never a neighbours-killer) and
settle-counted progress so the status line stays accurate however tasks
finish. Heavy parse work moved off the main thread into two small workers:
`json-fetch.worker.ts` (fetch + JSON.parse of compile responses — a compiled
slide can be hundreds of KB) and `dataurl.worker.ts` (FileReaderSync blob →
data-URL conversion for browser decks).

Why: the main thread must stay free for the loading screen's animation and
status updates while Present mode prepares 26 slides; thumbnails are separate
opaque-origin iframes already, so the parent-side cost is parsing and base64
churn — both now off-thread. Measured on the 16-deck corpus (bun
`scripts/store-bench.ts`): `getDeckBundle` 22 → 4 ms (one walk instead of
two, parallel reads), `listDecks` 217 → 41 ms (bounded per-deck pool),
folder walk 11 → 2 ms (parallel stats).

Two traps found and fixed while wiring the worker: bundlers emit workers as
`blob:` URLs in production, and a blob worker cannot resolve RELATIVE fetch
URLs — `fetchJsonViaWorker` absolutizes against `document.baseURI` before
posting. And the worker reply must carry the transport error through the
client's `onmessage`, or every network failure degrades to an empty
"request failed".

## 15. Image preloading decodes off the main thread, HTTP-cache-first

Decision: the Present preloader fetches each image (canonical URL,
`force-cache`, `priority: "high"` for the critical window) and decodes via
`createImageBitmap`, closing the bitmap immediately; SVGs and
bitmap-unsupported formats fall back to `img.decode()`. Desktop asset URLs
stay canonical — no priority query parameter — because the iframe's `<img>`
hits the SHARED HTTP cache by exact URL key, and a parametrized variant
would miss the warmed entry.

Why: the sandboxed stage runtime is a separate document with its own memory
cache; the only cache the parent can warm for it is the shared HTTP one, so
byte-warming (fetch) + off-thread decode (bitmap) is the whole win available.
The Java side independently orders its asset pool (reads outrank prepares,
`?ss_p=hi` hint available) — wiring that hint into desktop URLs was rejected
because the cache-key mismatch would defeat the preloading it was meant to
improve.

## 16. Thumbnails are raster snapshots from ONE capture frame — not a live iframe each

Decision: a slide thumbnail is an `<img>` showing a 480×270 WebP produced by
`src/lib/stagesmith/thumbnails.ts`. One hidden stage-runtime frame
(`/runtime?f=thumbcap&thumb=1`, kept inside the viewport at 2 % scale so
Chromium does not pause its rAF) renders slides one at a time in static
mode, rasterises its own DOM with `html-to-image` (lazily imported from
`/api/vendor/html-to-image.js` — ordinary frames never load it) and posts
the blob back. Captures are keyed by content (deck, slide, mode, theme-CSS
hash, OUTPUT hash of each module layer, image source + URL), cached in a
bounded memory LRU (40 MB / 600 entries, on-screen entries pinned, object
URLs revoked on eviction) and in IndexedDB (`chasse-thumbs`, ≤1500 entries,
pruned oldest-first). A per-slide `latest` index stamps the last picture
with everything the key depends on except module output; a stamp match on
mount shows the picture with no compile at all, a mismatch shows it as stale
while the fresh one is produced. The frame is disposed after 45 s idle.
`LiveThumb` falls back to the previous live `StageFrame` only when a capture
cannot be produced (runtime boot failure / capture timeout, twice).

Why: every thumbnail used to be a full sandboxed iframe — its own document,
React tree, module imports and renderer memory — and the filmstrip kept
every one that had ever scrolled into view. A 26-slide deck therefore held
up to 27 live runtimes while editing, the library one per deck card, the
Present overview one per row; every deck open recompiled and re-imported
all of them. The expensive part of a thumbnail is producing the picture
once; showing it costs nothing. Rasterising inside the sandbox (rather than
a server or Java renderer) keeps one implementation for web and desktop
mode, needs no new bridge command, writes nothing into deck folders and
works on hosted deployments. Captures are content-keyed so typing in one
slide never re-captures the other 25, and the shared compile cache means the
preview and the thumbnail compile a slide once.

Also bounded in the same pass: the compiled-module cache in `client.ts`
(LRU, 240 entries / 48 M chars — it only ever evicted on a version change of
the same deck), the browser-deck asset-map cache (last 3 decks — each map is
every asset as base64) and the preloader's decoded-data-URL memo (hashes
instead of the data URLs themselves).

Measured with `scripts/thumb-measure.mjs` (26-slide `perf-large` deck,
headless Chrome, same machine, baseline = commit c336e67 on webpack dev,
after = this change on Turbopack dev; see the table in the PR/commit text or
re-run the script for current numbers):

MEASUREMENTS_PLACEHOLDER
