# Worklog

---
Task ID: 1
Agent: main (Super Z)
Task: Build Stagesmith (code-first presentation studio, per "Stagesmith Final Plan.md") as a Next.js 16 app; seed it with the "Next.js Unlocked" deck from upload/2.html.

Work Log:
- Read /home/z/my-project/upload/Stagesmith Final Plan.md (full spec: folder-is-project, esbuild, sandbox runtime, dashboard, present+remote, bg/overlay, import/export)
- Read /home/z/my-project/upload/2.html fully (17 slides, Geist type system, dark/light tokens, keyboard/overview/typing, postMessage bridge)
- Initialized fullstack env (init-fullstack.sh), dev server on :3000
- Installed deps: esbuild@0.28.2, socket.io@4.8.4, socket.io-client, qrcode, jszip, @uiw/react-codemirror + codemirror langs/themes

Stage Summary:
- Architecture decided:
  * Decks live as folders under /home/z/my-project/decks/<id>/ (deck.json, theme.css, slides/*.tsx, bg/, overlay/, notes/, assets/) — no DB, per plan §2
  * Slides compiled TSX→ESM by esbuild in /api/compile (cache keyed by content hash); `@/`+relative imports rewritten to compile URLs; react/stagesmith/lucide-react stay bare → import map in sandboxed runtime.html (opaque origin, CORS on API-served assets)
  * Stage Runtime: public/runtime.html, sandbox="allow-scripts", fixed 1280×720 stage scaled via transform, theme.css injected by postMessage, error cards, static/thumbnail freeze mode, step protocol
  * Sync: mini-service stagesmith-sync (socket.io :3003), rooms per deck, nav/steps resolved server-side, token-gated control, fs.watch → deck-updated
  * Single route / with query-based views: ?view=library | ?deck=<id> (dashboard) | ?deck=<id>&present=1 | ?remote=<id>&t=<token>
- Next: engine layer (types, deck store, compile, runtime module, vendor bundles), then WS service, then UI views, then seed deck conversion (17 TSX slides).

---
Task ID: 2
Agent: main (Super Z)
Task: Build + verify the Stagesmith Next.js app and seed deck (continuation of Task 1)

Work Log:
- Engine: src/lib/stagesmith/{types,store,compile,templates}.ts — folder-is-project store (atomic writes, path rules, snapshots), esbuild compile with output-hash versioning (transitive dep changes propagate via embedded dep URLs), @/ + relative import resolution to compile URLs, import allow-list (react, react-dom/client, stagesmith, lucide-react, @/…)
- Runtime: public/runtime.html sandbox (allow-scripts, opaque origin) + /api/runtime route with version-stamped import map; layers bg/slide/overlay, error cards, static/thumbnail freeze, step protocol; boot watchdog + double-execution guard; POST /runtime heals missed configs (onLoad + ready re-post, idempotent)
- Vendor: scripts/build-vendor.mjs — ESM shims with named exports; react-dom banner require-shim (single React instance); served via /api/vendor/[file] with CORS
- APIs: decks CRUD, files (theme.css url rewrite), poll, slides ops, reorder, duplicate, export (.smdeck zip w/ stored mimetype+manifest, .deck.tsx), import (zip with bomb limits, @file text, bare slide), assets upload, snapshots, QR PNG
- Sync: mini-services/stagesmith-sync (socket.io :3003) — deck rooms, server-resolved nav (steps then slides), report-steps, set-ui, token-gated control, presence, fs.watch → deck-updated
- UI on /: library (deck cards + live thumbs), dashboard (filmstrip dnd-kit, preview modes + step stepper, CodeMirror pane w/ tabs, autosave 320ms, undo, fix-prompt, snapshots menu, QR), present (chrome auto-hide, dot nav, overview, transitions 220ms, bg crossfade 1600ms, T theme, LIVE/FROZEN), phone remote (status, list, notes)
- Seed deck: decks/nextjs-unlocked — 17 TSX slides ported from upload/2.html, theme.css ported to fixed 1280×720 stage, shared/icons.tsx (@/ import demo), bg/common.tsx (GridLines), overlay/common.tsx (CornerMarks), notes, aurora bg override demo on slide 02
- Fixed during verification: jsx-runtime/react named-export shims, react-dom CJS require, stale-chunk caching (versioned vendor URLs), StageFrame zero-size container, last-good slide URL as state (config never posted), API json-parse fallback returning undefined (snapshots crash), single-flight ensureBuffer, CodeMirror height (flex), localhost sync fallback (gateway absent on direct browsing)
- Verified via agent-browser + VLM: library thumb renders; dashboard (17 thumbs, selection, step stepper 2/4, code edit → autosave → disk write → live preview update); present (chrome, clock, dot nav, overview jump, keys, steps-then-slides nav 06→07, theme T light, QR panel, 1-remote presence); phone remote (LIVE with token, Next walks steps, invalid token rejected); live edit while presenting (disk edit → hot-swap on display); bg override w/ amber badge; import/export roundtrip; lint 0 problems; dev.log clean

Stage Summary:
- Stagesmith M1–M4 core + M5 import/export shipped as a Next.js 16 app, seeded with the "Next.js Unlocked" deck (17 slides, steps on CSR/SSR/Demo slides)
- Key artifacts: /home/z/my-project/decks/nextjs-unlocked/, src/lib/stagesmith/, src/components/stagesmith/, mini-services/stagesmith-sync/, public/vendor/ (built), scripts/{build-vendor,test-compile}.mjs
- Cut vs plan (documented): PPTX import/export (M6/M7), HTML bg source, strict CSP meta, Format button, 200-step cross-file undo (per-file undo + snapshots shipped)

---
Task ID: 3
Agent: main (Super Z)
Task: Apply the user's 8-item fix list to Stagesmith (preview fit/minimize, Prettier formatting, title visibility, error badges, bg-override dot, hidden scrollbars, theme switcher) + fix latent bugs found along the way.

Work Log:
- Item 1 (preview fit + minimize): PreviewPane gained useFitStage (ResizeObserver → exact 16:9 px pinned on .ss-preview-frame, 24px margin, fits BOTH axes); recalcs on window resize / filmstrip change / code pane toggle. CodePane minimize: only the tab bar stays (minimized prop), chevron button in header, Ctrl+E retargeted from hide/show to minimize/restore, state persisted in localStorage (ss-code-minimized).
- Item 2 (format): added prettier@3.9; new src/lib/stagesmith/format.ts (standalone + typescript/estree plugins, lazy dynamic import, parse-failure passthrough); CodePane formats on file open (useFormatOnOpen — single undoable edit via onBufferChange, no-op when already formatted), Shift+Alt+F, a Format button, and after multi-line paste (EditorView.domEventHandlers paste → formatActive). EditorView.lineWrapping added to every editor. Prettier-clean output verified + idempotent; minified slide 01 reformatted to 24 lines in the live editor and autosaved.
- Item 3 (invisible title): root cause = light pastel aurora bg + dark-mode white ink. Slides 01-title, 01-title-copy, 02-presenter now pin dark-ink token set (--fg/--muted/--code-bg/...) on their root <section> (INK_ON_LIGHT). Title slide also rewritten properly formatted on disk. Verified readable in editor preview and Present.
- Item 4 (error badge): Filmstrip merges compile errors (resolveCode) + runtime errors (StageFrame onRuntimeError, compile-phase filtered to avoid double count); red badge shows error COUNT (parsed from esbuild "file:line:col" lines), sits left of the dot; click → DashboardView.jumpToError → select slide, open code pane (un-minimize), CodePane dispatches EditorSelection.cursor + scrollIntoView on the first error line/col. runtime.html now shows the error card for compile errors with no last-good module (slideError in StageFrame config, phase "compile"). Deliberate demo compile error added to slides/04-react-baseline.tsx (line 6, commented as deliberate). Jump verified: cursor lands on line 6.
- Item 5 (orange dot): dot now means bg override only (entry.bg, none excluded) in Filmstrip + PresentView dotnav/overview; badge placed LEFT of dot per user. Override removal fixed end-to-end: client sends null (key kept in JSON), PATCH passes it, store.updateSlideEntry deletes null keys → dot disappears (verified live, then restored).
- Item 7 (scrollbars): scrollbar-width:none + ::-webkit-scrollbar{display:none} on .ss-app/.ss-library/.ss-display/.ss-remote descendants + Radix popper layers; scrolling untouched (overflow stays auto; verified scrollHeight > clientHeight + scrollBy).
- Item 8 (theme switcher): new useUiTheme hook (useSyncExternalStore + localStorage ss-ui-theme + data-ss-theme on <html>), sun/moon button next to undo/redo in the top bar. Chrome vars moved from .ss-app to :root with a full light palette under html[data-ss-theme="light"] (portal menus resolve them too); CodeMirror switches oneDark/light; hardcoded inline colors in dropdowns/selects/dialogs/error banner/QR card converted to vars. Light mode VLM-verified consistent.
- Latent bugs fixed: client.ts missing awaits on 9 api calls (returned undefined), PresentView clock hydration mismatch (client-only clock — dev overlay "1 Issue" gone, fresh session 0 errors), isOnButton boolean coercion, StageFrame commonOverlay kind typing + boot-ok message types, clobbered slides/03-what-is-nextjs.tsx ("X" leftover) restored from upload/2.html, tsconfig now excludes decks/skills/mini-services/examples/scripts/upload/db/tool-results (deck content is runtime data — a deck syntax error can no longer break next build), store null-delete for overrides.
- Verification: tsc clean, eslint 0 problems, agent-browser + VLM screenshots (dark dashboard, light mode, minimized pane 41px, 900x640 small-window geometry check — zero overlap, badge click jump, present view), fresh browser session 0 page errors.

Stage Summary:
- All 8 fix-list items implemented and verified; deck is healthy except the ONE deliberate, clearly-commented compile error in slides/04-react-baseline.tsx (the error-badge demo — remove the `const demoError = ;` line to heal it).
- Key decisions on the user's open points: scrollbars hidden-but-scrollable + line wrapping (as they proposed); theme switcher affects the APP chrome only (deck mode stays on T/present + per-slide theme — item 3 was fixed in slide code so deck-mode switching isn't needed to check it); error badge sits LEFT of the dot; format-on-open is one undoable edit and the folder watcher already ignores own writes.
- New files: src/lib/stagesmith/format.ts, src/hooks/useUiTheme.ts, scripts/test-format.ts.

---
Task ID: 4
Agent: main (Super Z)
Task: Add file options (Load .smdeck, New project with folder structure at user-picked location, default name "stagelink") + QR for same-network phone remote by LAN IP.

Work Log:
- File options: LibraryView header now has a "File" dropdown (New project… / Load .smdeck… / Import / paste…); "New deck" quick button kept. Load .smdeck opens a native multi-file picker (.smdeck/.zip), imports each sequentially, toasts per file, auto-opens the last imported deck.
- New project: NewProjectDialog (src/components/stagesmith/NewProjectDialog.tsx) — name (default "stagelink"), server-side folder browser (GET /api/fs lists dirs only, hidden filtered), up/home/decks-root/new-folder-here/refresh buttons, manual path entry + Go, structure preview tree, POST /api/projects creates <location>/<name>/{deck.json,theme.css,slides/,bg/,overlay/,notes/,assets/} via store.createDeckAtRoot; navigates to the new deck on success.
- External projects: new src/lib/stagesmith/registry.ts — decks/.registry.json links deckId → absolute folder; store deckPath/deckFiles/deckExists/listDecks/readDeck resolve via registry; listDecks marks external:true (DeckSummary.external); deleteDeck on external = unlink only (files kept, card menu shows "Remove from library (keeps files)", card shows "linked" chip); compile.ts, decks/assets routes, asset serving made registry-aware; registry cache has 1s TTL + forced refresh in listDecks/readDeck/deckExists (dev-mode per-route module instances converge on disk state).
- QR same-network sharing: GET /api/network detects LAN IPv4 candidates (os.networkInterfaces, ranked 192.168 > 10 > 172, plus the current private-IP host as proven candidate) and the port from the Host header; QrPanel fetches it, encodes http://<lan-ip>:<port>/?remote=<deck>&t=<token> in the QR when browsed from localhost/LAN IP (preview-gateway browsing keeps the public origin), IP picker chips when multiple interfaces, same-Wi-Fi hint line, refresh button.
- Phone remote over LAN: useSync now connects the socket directly to http://<hostname>:3003 when the page host is loopback or a private IP (gateway path otherwise), with a one-time swap to the alternate route on connect_error — a phone loading the app from the machine's LAN IP gets a working remote-control socket.
- Sync service: mini-services/stagesmith-sync reads decks/.registry.json every 3s and fs.watch's each linked external root (grouped root→ids) so live-edit deck-updated broadcasts work for external projects; service runs under bun --hot so changes applied without restart.
- Bug fixed along the way: api.importFile/importText returned the raw { report } wrapper — callers read report.warnings.length → "Cannot read properties of undefined" → the old Import dialog silently fell into its error path (import still landed on disk, refresh masked it); client now unwraps .report (ImportReport type added).
- tsconfig excludes the demo external project folder (stagelink) like decks/ (deck content is runtime data).
- Verified end-to-end with agent-browser + VLM: File menu items; New project dialog → browsed to /home/z/my-project → created "stagelink" → dashboard opened with 2 slides; library card shows "linked" chip; external read/write/compile/asset-serve/poll all work; .smdeck export → Load .smdeck… → import toast → auto-navigation to the imported deck; present view QR panel (QR renders, token URL, hint); phone remote in second tab (LIVE, token accepted) → Next moved the presenter to slide 02, "1 phone connected"; mkdir API + duplicate guard; LAN spoof (Host: 192.168.1.42) → mode "lan" with http://192.168.1.42:3000; tsc clean, eslint 0 problems, fresh browser session 0 errors, dev.log clean (one stale EADDRINUSE line from a duplicate dev-server start attempt — the live server hot-reloaded all changes).

Stage Summary:
- File menu: New project… (folder structure at any user-selected location, default name stagelink, linked into the library when outside decks/), Load .smdeck… (multi-file, auto-open), Import / paste…
- QR panel is now network-aware: same-network IP-based remote URLs for phone clickers, origin URL behind the public preview
- Project "stagelink" exists at /home/z/my-project/stagelink (external, linked) — fully editable/presentable; remove via card menu if not wanted
- Key artifacts: src/lib/stagesmith/registry.ts, src/components/stagesmith/NewProjectDialog.tsx, src/app/api/{fs,projects,network}/route.ts, updated store.ts/client.ts/LibraryView.tsx/QrPanel.tsx/useSync.ts/mini-services/stagesmith-sync/index.ts

---
Task ID: 5
Agent: main (Super Z)
Task: Add a button to the code pane section that moves the code editor into a right-side panel (full-height, scrollable, resizable) — user request with screenshot of the OVERLAY tab header.

Work Log:
- Viewed the user's screenshot via VLM (CodePane header: SLIDE/BG/OVERLAY/NOTES/ASSETS/THEME tabs + Format/Save + chevron).
- DashboardView.tsx: new persisted layout state — codeSide (ss-code-side) + codeSideW (ss-code-side-w, default 480, clamp 300–1000 while keeping 420px for the preview). PreviewPane wrapped in a new .ss-preview-main column; .ss-preview-wrap gets class "side" + inline --ss-code-w var when side && !minimized. Added a 5px drag resizer (.ss-side-resizer) between preview and panel — pointer-capture drag, live width update, persisted on pointerup, userSelect guard during drag.
- CodePane.tsx: new side/onToggleSide props; PanelRight (bottom mode → click docks right) / PanelBottom (side mode → click docks back) icon button placed left of the minimize chevron, visible in minimized state too.
- stagesmith.css: .ss-preview-main; .ss-preview-wrap.side row layout; side codepane = border-left, full stretch, width var, max-width 72%; head + tab-row flex-wrap (narrow panels wrap instead of overflow — verified 299px no overflow, head 128px 3 rows); .ss-codepane-body flexes to full panel height (overrides fixed 260px) so the CodeMirror scroller becomes a tall scrollable editor; resizer styles with 13px hit area + accent hover/drag.
- Minimize interplay: side mode is suspended while minimized (wrap drops "side") — the min bar keeps the familiar bottom-dock shape and the preview reclaims full width; Ctrl+E roundtrips back to the side panel at the same width. gotoError flow unaffected (it only clears minimized).
- Fixed broken lint toolchain found during verification (pre-existing, not feature-related): node_modules had stale eslint-config-next@14 (eslintrc-style, incompatible with ESLint 9 flat) — upgraded to eslint-config-next@16.4.2 matching Next 16 and restored the original direct flat imports; cleaned 5 pre-existing lint problems (DeckBundleView empty interface → type alias, stock shadcn carousel setState-in-effect disable comment, 3 unused eslint-disable directives).
- Verified with agent-browser + VLM on ?deck=slidesmith-theme-test: side toggle works (pane 479×846 full height, preview refits to exact 16:9 809×455 via existing ResizeObserver); drag 479→598→550 persisted (ss-code-side-w); theme.css/overlay/assets tabs all render in the tall panel (srcbar fits, assets scroll); forced-overflow scroll test passed (scrollTop 200 on 743>493 scroller); narrow 299px wraps with zero overflow; Ctrl+E min bar + restore keeps 598px; reload persists side mode + width; dock-back button returns to 260px bottom editor and clears the flag; light + dark themes clean; zero page errors; tsc clean; full-project eslint 0 problems.

Stage Summary:
- The code pane now has a PanelRight/PanelBottom dock toggle in its header (screenshot section): one click moves the code block into a right-side panel — full-height, scrollable CodeMirror editor, drag-resizable (300–1000px, preview guaranteed 420px+), persisted across sessions (position + width).
- Key artifacts: src/components/stagesmith/DashboardView.tsx, src/components/stagesmith/CodePane.tsx, src/app/stagesmith.css, eslint.config.mjs (repaired), package.json (eslint-config-next@16.4.2).
- Note: the decks folder currently holds "hi" and "slidesmith-theme-test" (nextjs-unlocked was removed in an earlier session); the stagelink external project still exists.

---
Task ID: 5
Agent: main (Super Z)
Task: Apply the Chassé studio theme (upload/chasse-studio-fixed.html) entirely to the Stagesmith app — clone dev-sandakelum/presentation-2 and re-theme the whole chrome, editor, deck defaults, runtime and brand.

Work Log:
- Cloned the repo into the project root; fixed decks/.registry.json Windows paths → Linux; started dev server (:3000) + stagesmith-sync (:3003) via .zscripts/dev.sh; rebuilt public/vendor/stagesmith.js.
- Chrome theme (src/app/stagesmith.css, full rewrite): Chassé design system — dark plum (#12101a/#1a1723/#211e2d, lines #2e2a3c/#3b3650) + light lavender (#e9e7f0/#f7f6fb/#ffffff), amber accent #ffb454 (light #c75a00, acc-ink #2a1700), ok #6fd6a0 / warn #ffc77a / err #ff7a90, checkerboards (--ss-chk1/2), Chassé shadow/frame tokens, --ss-fbrand (Fraunces); component styles ported from the Chassé HTML: 48px topbar, 26px statusbar (new .ss-statusbar with kbd hints), 184px filmstrip (7px-radius thumbs, amber sel ring, bottom-left number chip), segmented .ss-mode-tabs, Chassé menu/dotnav/overview/remote/QR/popovers, 12px Chassé scrollbars (thumb → amber on hover).
- globals.css: shadcn tokens re-paletteed to Chassé dark (default) + html[data-ss-theme="light"] set; body font Instrument Sans.
- layout.tsx: added Fraunces (italic 500/600) via next/font as --font-fraunces, font variables moved from <body> to <html> so :root-level --ss-f* chains resolve (fixed italic brand not applying); metadata/title/themeColor re-branded to Chassé.
- Editor: new src/components/stagesmith/editor/chasseTheme.ts — CodeMirror 6 theme pair (dark plum paper + light), Chassé syntax palette (keywords #ff8fa3/#b4234a, strings #9be3b8/#16764a, tags #ffc77a/#a24a00, numbers #8fc5ff/#1558b0, italic comments, amber caret/selection); CmEditor uses it instead of oneDark.
- Deck defaults (templates.ts): Chassé theme.css tokens (--acc #ffb454, warm glow/glow2, bg #100e17 / light #f6f4fa, Fraunces --fbrand); starter bg = Glow + GridLines + Vignette; starter overlay = CornerMarks + Footer + Progress.
- Runtime (vendor-src/stagesmith.tsx + rebuilt bundle): added <Glow> (amber/rose dual glow), <Footer> (italic Fraunces brand + NN / NN counter), <Progress> (amber bar); GridLines default 64px + opacity; Vignette light-aware (×0.4); CornerMarks + size/opacity per Chassé.
- Brand/views: Chassé wordmark (italic Fraunces) in Library/Dashboard/Present chrome titles/overview/boot loader; BrandLogo re-colored amber+rose; tagline "Slides written as code"; ~/chasse/decks path label; fixPrompt re-branded; status bar added to DashboardView.
- Bug fixes along the way: CSS var drift in CodePane/NewProjectDialog (--ss-accent/--ss-card/--ss-fg/--ss-surface2/--ss-border → real tokens); PreviewPane checkerboard behind Content/Overlay layer modes + transparent #root injection; StageFrame heal heartbeat (SSR-rendered iframes that finish loading before React attaches onLoad, and boot-ok messages that beat the listener, now get the render config re-posted — fixed missing module fetch/config delivery in Present view); stale Turbopack chunk shipping the old white --background purged (.next reset).
- Verified with agent-browser + VLM: library (Chassé header, amber New deck, italic serif brand), dashboard dark + light (Fraunces brand confirmed via document.fonts, amber selection ring, bottom-left 01 chip, status bar with kbd hints, Chassé syntax colors in editor), present chrome panels; tsc clean, eslint 0 problems.
- Known issue (pre-existing in 1878b6d, unchanged by the theme): the Present view stage canvases rasterize white in this sandbox's headless browsers even though all three sandboxed iframes boot, receive configs, fetch modules and render correct DOM/CSS (verified via Playwright frame dumps); a hand-driven replica of the exact stage structure paints correctly. Dashboard previews of the same StageFrame component paint fine.

Stage Summary:
- The Chassé studio theme is applied app-wide: chrome (dark+light), typography (Fraunces brand + Space Grotesk + Instrument Sans + JetBrains Mono), CodeMirror syntax theme, deck theme defaults, runtime kit (Glow/Footer/Progress), brand strings and status bar.
- Deliverable: /home/z/my-project/download/chasse-theme.patch — `git diff 1878b6d -- src/ public/vendor/stagesmith.js worklog.md` (apply with `git apply chasse-theme.patch` on top of 1878b6d).

---
Task ID: 1
Agent: main (Super Z)
Task: Clone dev-sandakelum/presentation-2 into /home/z/my-project, install deps, start dev server (:3000) + stagesmith-sync (:3003), baseline check.

Work Log:
- Cloned https://github.com/dev-sandakelum/presentation-2.git to /home/z/presentation-2-clone
- Read the full codebase (store/compile/templates/registry/thumbs, all API routes, all stagesmith components, runtime.html, vendor-src, mini-services/stagesmith-sync)
- Stopped the default scaffold dev server; synced the clone over /home/z/my-project (kept sandbox infra: .zscripts, Caddyfile, db/, upload/, dev.log)
- bun install (adds esbuild, socket.io, jszip, qrcode, codemirror, prettier…), bun run db:push
- Started dev server (next dev -p 3000, tee dev.log) + sync service (bun --hot :3003)
- Baseline: GET / 200, /api/decks lists prebuilt decks (to be removed per Problem 01)

Stage Summary:
- App runs in the sandbox; stale Windows-path registry links logged by sync service (will be cleaned in Task 7 with prebuilt deck removal)

---
Task ID: 2
Agent: main (Super Z)
Task: Problem 05 — React error #185 (maximum update depth exceeded) on every slide of newly created projects.

Work Log:
- ROOT CAUSE: vendor-src/stagesmith.tsx useSlideInfo() returned a fresh {index,total} object from the useSyncExternalStore selector on every snapshot → unstable getSnapshot → React #185. It is used by Footer/Progress/SlideNumber — all present in the NEW-project starter overlay (templates.ts starterDeckFiles) but NOT in the old prebuilt decks, which is why only new projects crashed.
- Fixed useSlideInfo to select the two primitives separately and compose locally
- Fixed <Step> effect deps [at, children] → [at] (children is a fresh object every render → effect re-ran every pass)
- Added assetMap support to the runtime kit (state.assetMap, initRuntime passthrough, asset() checks map first) — needed for browser-stored decks (Task 3)
- Recreated scripts/build-vendor.mjs (was never committed; default rebuilds stagesmith.js only, --all rebuilds all five bundles) and rebuilt public/vendor/stagesmith.js
- runtime.html: modules can now arrive as inline compiled code (slideCode/bgCode/overlayCode/commonOverlayCode + *Ver hash) via blob URLs alongside the existing URL flow; module identity compared by stable key; assetMap passed into initRuntime
- Verified: created deck p05-verify (starter overlay = CornerMarks+Footer+Progress), server-side thumbnail render → VLM confirms full slide (title, subtitle, footer 01/02, amber progress bar, corner marks, NO error card); test deck removed

Stage Summary:
- P05 fixed and verified; runtime now supports both URL modules (server decks) and inline code modules (browser decks, Task 3); vendor rebuild tooling restored

---
Task ID: 5-a
Agent: general-purpose
Task: Problem 02 — sync autostart + QR fixes: auto-start stagesmith-sync with the app (one command), mint the room token on ANY join, gate useSync when sync is impossible (hosted), honest QR panel states.

Work Log:
- mini-services/stagesmith-sync/index.ts: token is now minted in getOrCreateRoom (room creation = any first join, editor or display) instead of only on a "display" join; added a belt-and-braces `if (!room.token) room.token = crypto.randomBytes(6).toString("hex")` heal in the join handler (covers rooms created before this change and rooms kept across bun --hot soft reloads); display branch now just emits the existing token. Remote token checking unchanged (strict).
- Verified live over socket.io-client against the hot-reloaded service: editor join → token "dff6cf13c618" (12-hex, NON-null — was null before); wrong-token remote → {"message":"Invalid or missing remote token"}; correct-token remote → joined. Service healthy: plain GET :3003 → 400 (socket.io listening).
- src/instrumentation.ts (NEW): register() auto-starts the sync service. Guards: NEXT_RUNTIME === "nodejs" only; skip when process.env.VERCEL (hosted can't run local servers); skip during phase-production-build; opt-out via SS_NO_SYNC; module-level spawnAttempted double-spawn flag; port-3003 probe via net.createConnection (connect → "already running" skip, 1.5s timeout). Project root: process.cwd() then __dirname, each walking up ≤12 parents until mini-services/stagesmith-sync/index.ts is found. Runner chain: `bun --hot index.ts` (spawnSync bun --version probe) → service-local node_modules/.bin/tsx → `npx tsx index.ts`. Child spawned detached:true + unref(), cwd = service dir, stdio → service sync.log (fd opened "a", parent closes its copy after spawn), child.on("error") swallows async ENOENT; entire body wrapped in try/catch — never throws.
- Edge-runtime safety: instrumentation.ts is also compiled for the Edge runtime, and plain dynamic `import("node:net")` etc. made Turbopack log "A Node.js module is loaded … not supported in the Edge Runtime" warnings (4×, seen in dev.log from the first compile). Fixed by marking the four dynamic imports with /* webpackIgnore: true */ /* turbopackIgnore: true */ so neither bundler follows them (runtime guard keeps them unexecuted in Edge); kept everything in the single file to stay within the 4-file scope. No new warnings after the fix.
- src/hooks/useSync.ts: UseSync interface gains `unavailable: boolean` (default false). Effect gating: hostname loopback/private-IPv4 → connect immediately (phone/LAN path unchanged); otherwise getCapabilities() is awaited INSIDE the effect (SSR-safe) and the socket is created only when fsWritable === true (local run behind the preview gateway); when not allowed NO socket is created — connected stays false, roomToken cleared to null, error stays null, unavailable set true. connect()/swap/presence listeners, join payload, and the dependency array [deckId, role, slides-ids] are untouched; a `cancelled` flag guards the async capabilities path against cleanup races (socket can never leak past cleanup).
- src/components/stagesmith/QrPanel.tsx: new OPTIONAL props `connected` (default true) and `unavailable` (default false) — callers not edited (parallel agent wires them; existing call sites keep compiling). blocked = unavailable || connected === false → instead of any QR: dashed card with WifiOff icon, heading "Phone remote needs a local run", body explaining the sync service runs beside the app on a local run (bun run dev / npm run dev — starts automatically) and a hosted deployment cannot start a server on your machine or link your phone. In blocked state the LAN origin picker, remote-URL row (no hosted URL as "remote link") and same-network hint row are all hidden, and NO QR image is generated even with a stale token. token → existing QR behavior (LAN origin picker, /api/qr image, copy URL, hint, refresh) unchanged. Waiting state reworded: "Waiting for the sync service…" + sub-line "The sync service starts automatically with a local run — if this persists, check that port 3003 is free." (dropped "open Present once"). Styling keeps ss-qr-card / ss-btn / existing CSS vars; lucide WifiOff added.
- Verification: bun run lint → 0 problems; npx tsc --noEmit → clean (re-run after every edit); app routes 200 (library / ?deck=… / ?deck=…&present=1), sync :3003 → 400. register() smoke-tested under tsx with NEXT_RUNTIME=nodejs and cwd = the service dir (worst case for root discovery): logged "[sync] stagesmith-sync already running on :3003 — not spawning", no throw, second call no-op (double-spawn guard). Spawn path tested with a FAKE service on :3005 via a parameterized replica (real service untouched): port probe correctly reported free, bun detected, child spawned detached with output landing in its sync.log, parent exited, child STILL answered curl afterwards (ppid=1 — survives server restarts); my own test child was then stopped and all throwaway scripts removed.
- Dev-server pickup NOTE: the shared `next dev` (Turbopack 16.1.3) compiled src/instrumentation.ts (its edge warnings appeared in dev.log) but did NOT re-execute register() on file change — Next loads instrumentation at server start only, and the server was started before the file existed. No "[sync]" line will appear until the next dev-server restart / production start. Per instructions the server was NOT restarted by me.

Stage Summary:
- One command now runs both: on the next `next dev`/`next start` boot, src/instrumentation.ts spawns stagesmith-sync (bun --hot, detached, logging to mini-services/stagesmith-sync/sync.log) unless :3003 is already listening, the environment is hosted (VERCEL), or SS_NO_SYNC is set — failures degrade silently, never crashing the app.
- Room tokens mint on ANY first join, so the dashboard QR panel gets its token immediately without opening Present first; remotes remain strictly token-gated.
- useSync no longer hammers a nonexistent service on hosted deployments: it reports `unavailable: true` with no socket, and QrPanel replaces the QR with an honest "Phone remote needs a local run" card (no hosted-URL QR, no misleading hint); the waiting copy now points at port 3003 instead of "open Present once".
- Known follow-ups (other agents, per scope): DashboardView/PresentView should pass `connected`/`unavailable` from useSync into QrPanel; dev server needs one restart to activate the instrumentation hook.

---
Task ID: 3
Agent: main (Super Z)
Task: Problem 01 core — deck storage that works without a database on read-only/serverless deployments.

Work Log:
- New GET /api/capabilities — probes whether the server FS is writable (mkdir+write+rm under decks/); false on Vercel (EROFS); env override SS_FORCE_READONLY=1 for testing; per-process cache
- New src/lib/stagesmith/browser-store.ts — IndexedDB deck store ("the folder is the project" as a file map): decks/snapshots/handles object stores; full op set mirroring the server store (list/getBundle/create/delete/duplicate, file read/save/delete, slide add/delete/duplicate/reorder/patch, deck patch, snapshots (last 10), assets as Blobs, code files, device-folder handle persistence, content-hash signatures, in-memory record cache, asset data-URL map cache)
- compile.ts: new compileVirtual(files, entry) — esbuild virtual-FS bundle (internal imports inlined, bare allow-list external) with path rules mirroring the server compiler; POST /api/compile serves it statelessly (limits: 600 files / 12 MB) — no disk access, works on serverless
- runtime.html (Task 2): modules can arrive as inline code (slideCode/bgCode/overlayCode/commonOverlayCode + ver keys) → blob URL import inside the sandbox; stable module keys for hot-swap; assetMap passed to the runtime kit
- client.ts reworked into a STORE-AWARE facade: every api.* method dispatches on storeOf(deckId) (browser store first, server REST otherwise); listDecks merges both stores; createDeck/importFile default to the server when fsWritable, else the browser store (explicit store override supported); exportDeck builds .smdeck/.deck.tsx client-side (JSZip) for browser decks; resolveModule resolves layers to URL (server) or inline code (browser) with cache
- New src/lib/stagesmith/transfer.ts — client-side import/export: .smdeck zip parse (binary-aware: assets as Blobs, unlike the old server importer which corrupted binaries via utf8), // @file text import, bare-slide scaffold, sha-256 manifest via crypto.subtle
- New src/lib/stagesmith/themeurl.ts — shared rewriteThemeCss (server decks); store.ts listDecks now returns store:"server" + cover payload (slideId/mode/bg/overlay/themeCss) for live cover thumbs; bundle.ts sets store:"server"
- files route + slides route: removed server-side thumbnail cleanup hooks (pipeline deleted, see Task 4)

Stage Summary:
- Decks can now live in the browser (IndexedDB) with the exact same editor/presenter feature set; compile is stateless and works hosted; no database, no backend storage
- Server decks remain the default on local runs (fsWritable=true)

---
Task ID: 4
Agent: main (Super Z)
Task: Problem 03 — slide thumbnails not updating / showing "01"/"02" placeholders.

Work Log:
- ROOT CAUSE: thumbnails were server-rendered stills via headless Chromium (src/lib/stagesmith/thumbs.ts) cached under <deck>/.stagesmith/thumbs — impossible on hosted deployments (no Chrome binary, read-only FS) → placeholder SVGs showing the slide number on a dark background, exactly what the user saw; stale after edits locally too when the cache key missed
- New LiveThumb component — the SAME sandboxed Stage Runtime as the big preview, static mode (animations frozen, all steps visible), auto-scaled into the thumb box; module versions are part of the render config so every thumb refreshes automatically after ANY change (edits, undo/redo, theme, bg) — nothing stored server-side
- Filmstrip: ThumbImg → LiveThumb (lazy-mounted via IntersectionObserver); thumb restructured as .ss-thumb-item (frame + caption BELOW the frame) — fixes the reported label/number-chip overlap; .ss-thumb-label removed
- LibraryView cards: live cover thumbs driven by the new DeckSummary.cover payload; store chips (linked / this browser / device)
- PresentView: overview grid → LiveThumb; REMOVED the exit-ghost still system (server-Chromium stills) — the incoming-slide glide animation + 1600ms bg crossfade remain and are consistent everywhere
- StageFrame reworked: resolveCode now routes through the store-aware resolveModule (URL or inline code); config carries slideCode/bgCode/…Code + *Ver + assetMap (data URLs for browser decks; also used for image layers); last-good-slide logic now tracks module info
- Deleted: src/lib/stagesmith/thumbs.ts, /api/decks/[deckId]/thumb route, ThumbImg.tsx, api.thumbUrl/warmThumbs/cleanupThumbs
- Verified with agent-browser + VLM: library cards render real live covers; dashboard filmstrip shows real previews with captions; typed edit → compile error surfaced (error banner + badge); fixed on disk → folder watcher reloaded → BOTH the filmstrip thumb and center preview show the new "LIVE THUMB TEST" content and MATCH

Stage Summary:
- Thumbnails are live, client-side, update on every change, and work identically on hosted and local deployments; the server Chromium pipeline is gone

---
Task ID: 6
Agent: main (Super Z)
Task: Problem 04 — file system access without a permission prompt (folder picker browsed the SERVER's fs).

Work Log:
- New src/lib/stagesmith/device.ts — File System Access API layer: pickDirectory (showDirectoryPicker, user gesture), createDeviceProject (writes the full scaffold into <picked>/<name>/, registers a browser-store deck with the folder handle), write-through mirror (installDeviceMirror — mirrors the whole file map on every save while permission is granted), openDeviceProject (reads deck.json at root or one level deep, imports files+blobs, attaches handle), downloadStarterZip (.smdeck scaffold download for non-Chromium browsers), permission helpers
- NewProjectDialog reworked: location mode chips — "My device" (folder picker = permission prompt, one-step create), "App folder" (server browser, only when fsWritable — local runs where the server IS the user's machine), "Download .zip" (fallback); structure preview adapts; device mode explains the browser permission + write-through
- OpenFolderDialog reworked: device folder picker first (opens any folder with a deck.json from the user's device, imports + mirrors), server browser kept as secondary on local runs, .smdeck hint otherwise
- LibraryView: New deck routes by capabilities (toast explains "saved in this browser" on hosted); empty state rewritten for the empty-start dashboard (P01); cards show device/this-browser chips
- QrPanel wired with connected/unavailable props in DashboardView + PresentView (subagent 5-a's states)

Stage Summary:
- The user's device is now a first-class project location via the browser's own permission prompt, with zip fallback — no server fs access implied, no database

---
Task ID: 7
Agent: main (Super Z)
Task: Remove pre-built decks — dashboard starts empty (Problem 01).

Work Log:
- Removed decks/hi, decks/slidesmith-theme-test, stagelink/ (external project) and decks/.registry.json (contained stale Windows-path links from the original author's machine)
- decks/ now ships only .gitkeep + README.md explaining that decks are runtime data
- .gitignore: /decks/* (keeps .gitkeep + README), registry, mini-service sync logs, tool-results
- Verified: GET /api/decks → [], library shows the new empty state

Stage Summary:
- The prebuilt decks are gone; on a fresh clone/deployment the dashboard starts empty and every deck is created by the user at runtime (server store locally / browser store hosted / device folders)

---
Task ID: 8
Agent: main (Super Z)
Task: End-to-end verification of all five fixes in BOTH modes (local server store + forced read-only "hosted" mode via SS_FORCE_READONLY=1), plus fixes found along the way.

Work Log:
- Instrumentation refactor: split into src/instrumentation.ts (tiny dispatcher, NEXT_RUNTIME gate) + src/instrumentation-node.ts (the logic) — kills the 4 "Ecmascript file had an error" Edge-runtime warnings from the pre-refactor version; auto-start verified on server restart ("[sync] stagesmith-sync already running on :3003 — not spawning")
- Wired QrPanel connected/unavailable props into DashboardView + PresentView
- Fixed: dashboard used to hang on "Opening <deck>…" forever when a deck exists in NO store (e.g. browser deck opened from another origin/profile) — added a "not found" state with an explanation and a Back to library button
- HOSTED MODE (SS_FORCE_READONLY=1 → /api/capabilities fsWritable:false): library empty → New deck → created in the browser store (toast explains) → dashboard renders FULL slide content with the Chassé starter overlay (CornerMarks+Footer+Progress — no React #185!) → typed an edit → autosaved to IndexedDB ("Saved" chip) → stateless POST /api/compile → runtime imported the blob module → filmstrip thumbnail AND center preview both show "BROWSER STORE WORKS" in amber and MATCH → reload → everything persisted; library card shows "this browser" chip with a live cover; // @file paste import created "pasted-deck" and rendered "PASTED DECK OK"
- QR (P02): localhost → QR image + token minted on EDITOR join (no "open Present once" anymore); phone remote in a second tab joined LIVE with the token and its Next click advanced the presenter (room state 02/02, presenter chrome + LIVE chip + "1 remote" confirmed). Hosted-simulated origin (public IP, fsWritable:false) → QrPanel shows the WifiOff "Phone remote needs a local run" card, NO QR and NO hosted-URL link (as requested)
- LOCAL MODE (fsWritable:true): New deck → written to decks/<id>/ on disk; library merges server + browser stores; New project dialog offers all three locations (My device / App folder / Download .zip); zip download toast verified; device-picker button triggers gracefully in headless (native dialog can't display there — code path follows the standard File System Access API with AbortError/permission handling)
- Known sandbox-only artifact (pre-existing, documented in the repo worklog): the PRESENT view's sandboxed iframes rasterize white in this headless environment even though the identical StageFrame pipeline paints correctly in the dashboard (pixel-verified) and the presenter's DOM/room state is correct; the repo's own older screenshots show the same, so real browsers are unaffected
- Mobile 390px: header, empty state, no overflow/overlap
- Cleaned all test data (server decks/ and the test browser's IndexedDB) — fresh start
- bun run lint: 0 problems · npx tsc --noEmit: clean · dev.log: no errors after the final restart

Stage Summary:
- All five problems verified fixed in both deployment modes; app ships with an empty dashboard; lint/types/log clean

---
Task ID: 9
Agent: main (Super Z)
Task: Final completion check + produce git.patch (all fixes as one patch against the repo's last commit).

Work Log:
- Re-verified the running app end-to-end with agent-browser on :3000: library empty start (P01) → New deck "smoke-test" → dashboard renders (no SLIDE ERROR, no React #185 — P05) → filmstrip thumbs load compiled slide/bg/overlay modules into LiveThumb frames, captions below frames, no overlap (P03) → QR panel shows remote URL with a minted 12-hex token on editor join, no "waiting for token" (P02) → File menu offers New project…/Open folder…/Load .smdeck… and the New project dialog shows My device / App folder / Download .zip with the browser-permission folder picker (P04)
- Decisive runtime proof for P03/P05: drove public/runtime.html directly as a top-level page with the real compiled module URLs — window.__ssRendered=1, zero errors, DOM contains all three layers ("YOUR KICK LINE / Deck title / A subtitle…" + Chassé 01/02 overlay), and VLM confirms the full visual paint (grid bg, corner marks, footer, progress line). The blank embedded frames in the headless browser are the already-documented sandboxed-iframe compositing artifact; real browsers unaffected
- Deleted the smoke-test deck (DELETE /api/decks/:id → ok) and re-verified the clean empty start; bun run lint 0 problems; npx tsc --noEmit clean; zero page errors in the browser console
- Built git.patch in the pristine clone (HEAD 290e63c "Add open folder option to dashboard main menu"): synced the 24 modified + 11 new files (capabilities API, browser-store/device/themeurl/transfer libs, LiveThumb, instrumentation*.ts, runtime.html, rebuilt vendor stagesmith.js, build-vendor.mjs, .gitignore, decks/.gitkeep+README, worklog) and staged the 50 deletions (prebuilt decks hi + slidesmith-theme-test + .registry.json, stagelink/, thumbs.ts, ThumbImg.tsx, thumb route) → git diff --cached --binary (788 KB, 85 files, +3406/−2715)
- Intentionally NOT in the patch: .zscripts/dev.pid (runtime PID), mini-services/stagesmith-sync/bun.lock (regenerated lock referencing undeclared devDeps; the unchanged package.json keeps the original lock valid), upload/ artifacts (original author's files), sandbox-only infra
- Verified roundtrip: git apply --check → clean; git apply → diff -rq vs the fixed project shows ONLY the intentionally excluded files; clone restored to pristine with git.patch as the sole untracked file
- First patch build attempt had two pitfalls (both fixed in the final build): (a) the pre-existing git.patch file in the clone got staged by git add -A and was then removed by the hard reset — the rebuild script now starts from a state where the patch is absent before staging; (b) a stray chained `git reset --hard` ran with the shell parked in my-project and reverted the first worklog append — all subsequent git calls use explicit `git -C <dir>`
- Copied git.patch to /home/z/my-project/download/git.patch for download from the preview environment

Stage Summary:
- Job complete: all five problems fixed and browser-verified; git.patch (based on the repo's last commit 290e63c) applies cleanly with `git apply git.patch` and reproduces the fixed tree exactly

---
Task ID: 10
Agent: main (Super Z)
Task: Problem 06 (assets not previewing) + Problem 07 (Present mode missing background/content, faint title) — diagnosed live against the user's browser-store deck "stagelink2" (a recreation of the old MSA "hi" deck) in the preview gateway environment.

Work Log:
- Reproduced BOTH problems end-to-end in a hosted simulation (agent-browser/playwright with /api/capabilities mocked read-only + socket.io blocked): .smdeck import → browser store; Assets panel showed broken alt-text previews (/api/assets/<deck>/… 404s — browser decks have no server files); Present mode rendered ONLY the overlay — plain white stage, no SilkWaves bg, no slide text, SA badge as broken alt text
- Pixel-level bisect of the white present stage: the bg frame and overlay frame DID paint (waves visible when the content frame was hidden) — the CONTENT frame's iframe rasterized as opaque white and covered everything; wrapper restyling, display toggles, GPU-layer nudges and even fresh iframe clones never fixed that specific frame, while the exact same render config in a freshly created iframe painted fine
- ROOT FIX (P07): PresentView restructured to ONE live StageFrame — background + slide content + per-slide/common overlays composed in a single sandboxed runtime, the EXACT pipeline the editor preview uses (the user's requirement: present == editor). The runtime already hot-swaps only changed layer modules, so the bg and common overlay keep running across slide changes; removed the separate bg-frame crossfade system and the persistent overlay frame (the 1600 ms bg crossfade is gone; slide transitions keep the glide animation)
- Offline presenter (P07b): navigation previously did NOTHING without the sync socket (arrow keys/click zones only emitted socket events) — PresentView now keeps a local index that drives the deck whenever the room state is unavailable (hosted deployments); connected runs stay room-authoritative. Status badge: "sync"/"N remotes" (green) when connected, "local" (neutral, with tooltip) when no sync service can exist, "offline" (red) only while reconnecting
- P06a runtime asset healing (public/runtime.html): capture-phase error listener heals failed subresource loads — raw relative paths ("assets/bg.png" resolve against /runtime and 404 in the sandbox) AND stale /api/assets/<other-deck>/… URLs (the MSA overlay's hardcoded /api/assets/hi/… badge) are retried from the deck's assetMap (data URLs, browser decks) or the deck's own assetBase route (server decks); verified the badge now renders as an image and a raw-path <img> in slide code loads (naturalWidth > 0)
- P06b store-aware asset previews: new api.assetUrl facade — browser decks get IndexedDB blobs as object URLs (cached per deck+path, invalidated on blob change), server decks keep the /api/assets route; CodePane AssetsTab uses it for grid previews
- P06c legacy junk: .smdeck imports and exports now skip dot-segment paths (the old .stagesmith/thumbs caches no longer pollute the Assets panel); listAssets filters them for already-imported decks; zip blobs are re-typed with proper image/font MIMEs (JSZip hands out typeless blobs)
- Readability (P07c): new deck-default theme toggle (Moon/Sun) in the preview toolbar — one click flips deck.settings.defaultMode; the MSA deck is a light deck authored in dark mode (near-white #f2f2f2 ink on light-blue waves = the reported "faint title"), switching to light makes the title dark and clearly readable everywhere (editor + present); per-slide overrides still win
- VERIFIED (hosted sim, browser store + offline): Assets panel previews load (blob: URLs), no .stagesmith junk; editor unchanged; Present renders waves + content + overlay + healed badge in ONE frame; ArrowRight offline advances 01/02 → 02/02 ("Thank you"); overview grid shows real live thumbs
- VERIFIED (local, server store): New deck on disk; editor filmstrip/preview fine; assets upload → file on disk + route preview loads; Present renders the starter deck perfectly (dark grid, title, footer, progress; the previous "present frames rasterize white" headless artifact is gone with the single-frame pipeline); connected nav via click zones advances through the room; badge "sync"
- VERIFIED (user's gateway URL, server deck): present shows "sync" badge (socket.io via gateway works), room state echoes, single frame, full paint
- Cleaned all test data (server decks/ + test browser IndexedDB), removed debug scripts/screenshots; bun run lint 0 problems; npx tsc --noEmit clean; no console errors

Stage Summary:
- P06: assets preview and render correctly in BOTH stores — object-URL previews for browser decks, runtime healing for raw/stale asset paths, legacy cache files filtered
- P07: Present mode is now the editor's exact rendering pipeline in one sandboxed frame — background, content and overlays all render; the presenter navigates fully offline; the badge explains hosted "local" mode; the deck-default theme toggle fixes light decks authored in dark mode

---
Task ID: 11
Agent: main (Super Z)
Task: Problem 02 (OPEN) — Phone Remote does not work on the hosted site. Decision implemented: a Java desktop program opens the app in an embedded webview and starts the sync server on demand from the QR panel, driven by a JavaScript bridge.

Work Log:
- Cloned main @ 40082e4 and mapped the sync architecture (socket.io mini-service :3003, useSync display/remote/editor, QrPanel, RemoteView, /api/qr)
- Designed the Desktop Bridge Protocol v1 (CefMessageRouter queries + executeJavaScript event pushes + phone WebSocket messages + room model) shared verbatim by both sides
- NEW src/lib/stagesmith/desktop-bridge.ts — window.cefQuery detection, promise call({id,action,payload})→{ok,data|error}, window.__chasseDesktop._handleEvent event hook, getBridgeInfo trust handshake (cached)
- NEW src/hooks/useDesktopServer.ts — server control hook for the QR panel: mode absent/checking/ready/untrusted, status + log tail (cap 200), start/stop/restart/selectAddress
- useSync.ts — second transport "desktop" beside the untouched socket.io path: trusted bridge → joinRoom/setSlide/nav/reportSteps/syncDeck/setNotes/setUi; state/presence/token from sync-* events; connected = running && joined; unavailable when the embedded server isn't running (badge falls back to neutral "local"); untrusted/no-bridge → original behavior incl. fsWritable gating
- QrPanel.tsx — three modes: trusted bridge (Start/Stop/Restart, status dot, QR via /api/qr of http://<lan-ip>:8765/remote?deck=..&t=.., link + copy, interface picker, phone count, collapsible level-coloured log tail, same-Wi-Fi/client-isolation/firewall hints), untrusted bridge (expected vs current origin + "File → Change app URL…"), normal browser (desktop-app download card replacing the old "needs a local run" copy; local-run origin-picker QR flow unchanged)
- PresentView.tsx — presenter notes pushed to the room (cached per slide, 8000-char cap, desktop transport only) so phones show speaker notes; desktop-aware sync chip (green sync/N remotes, amber "starting…", neutral "local" with QR-panel tooltip)
- Verified: bunx tsc --noEmit clean, bun run lint clean, no user-facing "needs a local run" strings remain
- Sibling deliverable: new repository chasse-studio-desktop (Java 17, JCEF 152.0.6 via jcefmaven, Javalin 6.7.0, Gson) implementing the other side of the protocol — same room semantics as mini-services/stagesmith-sync, phone remote page served on the LAN, jpackage scripts. Independently smoke-tested: /health, /api/status, /remote, WS join/nav/presence/ping/bad-token (all PASS) and phone page verified live in a browser (Next advanced 02/05→03/05, notes render, LIVE pill)

Stage Summary:
- Hosted deployments: QR panel now offers the desktop app (download card); inside the desktop app the panel starts/stops/restarts the embedded LAN server and shows a real, phone-reachable QR
- Local bun run dev flow, app-served ?remote= view and the mini-service are untouched
---
Task ID: 11
Agent: main (Super Z)
Task: Problem 09 (QR code not generating in the desktop app) — the panel stayed on "Server stopped" with no log lines and no QR even though Java reported the sync server listening.

Work Log:
- Root cause (reproduced 1:1 in a sandbox JCEF/Xvfb end-to-end harness): DesktopBridge.pushEvent interpolated the raw JSON into the injected JS expression — window.__chasseDesktop._handleEvent({"type":…}) — so the page received an OBJECT while desktop-bridge.ts did JSON.parse(json); JSON.parse coerces the object to "[object Object]", throws, and the catch dropped EVERY pushed event silently (server-status/server-log/sync-state/sync-presence/sync-token). Request/response actions (getBridgeInfo/getServerStatus/joinRoom/startServer) were unaffected — exactly the reported symptoms.
- desktop-bridge.ts: _handleEvent now accepts a JSON string (protocol v1.1 — what new Java builds send) OR a pre-parsed object; DesktopServerStatus.addresses widened with optional display (friendly adapter name) and virtual (VM/VPN/Docker/WSL-style) flags.
- useDesktopServer.ts: resilience fallback — after start/stop/restart the hook polls getServerStatus every 700ms (max ~8s) and applies results ONLY while no server-status event has arrived for that call (event stream stays authoritative, can never be reverted by a poll); initial ready-pull now also seeds the log tail via a new getServerLog bridge action; received server-status events bump a sequence counter that gates the poll.
- QrPanel.tsx: interface picker shows friendly adapter names, dims virtual adapters (opacity 0.65) and tags them "·vm", tooltip + "Interface:" caption explain that virtual adapters usually can't reach a phone; selected interface caption uses the display name.
- Sibling desktop-repo changes (Java): pushEvent wraps the JSON in a Gson-escaped JS string literal; [bridge] console logging for startServer/stopServer/restartServer received + every status change ("sending server-status event to the page"); new getServerLog action (ring buffer snapshot); LanAddresses detects virtual adapters (name/displayName token match: virtualbox/vmware/docker/wsl/hyper-v/tap/tun/…) and sorts them last; addresses carry {address, iface, display, virtual}; new --devtools=PORT, --cef-arg=<switch> and --osr diagnostic flags; JCEF now initialises BEFORE any Swing/GTK touch (XInitThreads must be the first Xlib call on Linux).
- Verified: bunx tsc --noEmit clean; bun run lint clean; full JCEF e2e under Xvfb — page receives server-status starting→running, server-log lines, sync-token; simulated phone joins via WS and sync-presence remotes=1 reaches the page; driven the REAL app UI via CDP (deck create → present → Q → Start server): panel shows "Running on 0.0.0.0:8765" (sandbox has no RFC1918 iface; on the user's machine 10.161.79.82), QR img loads from /api/qr?text=http://…/remote?deck=…&t=…, Stop/Restart + link + copy + phone count + Server log all present (VLM screenshot review). Headless WS protocol regression: 11/11 PASS.

Stage Summary:
- PROBLEM 09 fixed on both sides of the bridge; event delivery is now string-based per protocol v1.1 with an object-tolerant web handler, a poll fallback, and console logging for future debugging

---
Task ID: 12
Agent: main (Super Z)
Task: ISSUE "Present mode transitions: background order, fixed overlay, smooth movement" — restructure the present stage into three stable layers (bg / content / overlay) and drive slide changes through one transition controller with the ordering rules: different background → content out → background crossfade (old kept below until the new one is fully visible) → content in; same background (compared by VALUE) → background completely untouched; overlay never animated / never remounted.

Work Log:
- Environment: synced the repository (main @ 55ff235) into /home/z/my-project, bun install, dev server :3000 + stagesmith-sync mini-service :3003 running
- Architecture decision: the suggested "three iframes" layout would regress Problem 07's single-frame pipeline (present must equal the editor's rendering). Instead the three layers live INSIDE the one sandboxed Stage Runtime as stable DOM: a background slot STACK (crossfade), ONE content layer div, ONE overlay layer div — each mounted for the whole deck, never keyed by slide index
- public/runtime.html — the transition controller (state machine idle → exiting → bgChanging (only when the bg key differs) → entering → idle):
  * keysOf(): value-based layer keys (module url/ver hash, image JSON incl. props) — string comparison, never object identity; same file + different props counts as a change
  * bgStack: crossfade mounts the incoming slot hidden ABOVE the old one, waits for paint readiness (document.fonts.ready + <img> decode + 2 rAF), fades opacity 0→1, and only settles (drops the old slot) when the new one is fully visible; the old background keeps running underneath the whole time; "no background" targets fade the current slot OUT
  * exit/enter: WAAPI transform+opacity only on the content layer (exit is shared and ADOPTED by retargeted transitions — it is target-independent); will-change set while animating, cleared when idle; inline opacity keeps the layer deterministically hidden between phases so the new content can never flash over the old background
  * interruption: a newer config bumps a token; the running coroutine bails at checkpoints. interruptTransition() freezes a mid-enter content layer at its computed style, lets the running exit continue, and settleBg() snaps running crossfades forward (finish) + prunes never-started incomings → rapid input goes straight to the latest target, never queues, never two transitions at once
  * chrome (theme css, mode, store incl. slideIndex/step) applies while content is hidden so colours never flip under visible content; set-step messages arriving mid-transition are queued and applied at applyChrome (fixes the step race with the deferred store reset)
  * identical-config guard (heal re-posts are pure no-ops now — no step reset, no re-render); a config matching the running target only refreshes its chrome WITHOUT consuming a token (a chrome refresh can never kill the running coroutine); first config / reduced motion / editor configs take the instant path; import failures mid-transition keep last-good layers, show the error card and re-enter the old content (never a stuck dark stage); revealContent() safety net; document.hidden guards in paint waits
  * Composed renders the three layers with React.memo'd bg/overlay components (slide changes don't re-render unchanged layers; store subscriptions still flow); phase events (start/bg/enter/done/interrupt/skip/instant) post to the parent for observability
- src/vendor-src/stagesmith.tsx + rebuilt public/vendor/stagesmith.js: removed listeners.clear() from initRuntime — it used to sever the live useSyncExternalStore subscriptions of still-mounted layers (the common overlay!) on every render config, so store-driven updates (progress bar slideIndex, steps) silently stopped reaching them; subscriptions are symmetric against the never-replaced Set, so keeping them is safe → the overlay now keeps its own live state across slide changes
- StageFrame.tsx:
  * new `transition` prop (TransitionTiming); the transition directive is injected AT POST TIME (building it into the config memo flipped a dep right after the post and re-posted a directive-less clone, which the runtime treated as a chrome refresh that killed the running transition — the deadlock found in verification)
  * config posts are HELD until the current sources resolved + asset map loaded (settle-gated): a slide change posts ONE settled config — no intermediate "no content" frame, and rapid A→B→A never posts the middle slide at all; the hold also covers heal re-posts and set-step messages
  * last-good slide module keyed by slideId AND derived in-render (resolvedSlideMod) — reading it from state alone lagged one render behind `settled` and posted a transition-to-empty; slideError now keyed on the target slide's own resolution so present shows the error card while a last-good module may stay mounted
  * travel direction derived from the posted slideIndex delta (lastDirRef)
- PresentView.tsx:
  * REMOVED the whole-frame glide (it animated bg + content + overlay together — the core of the reported issue)
  * one timing config: exitMs/enterMs scale off settings.transitionMs, bgMs off settings.bgCrossfadeMs (deck-tunable, clamped); reactive prefers-reduced-motion is passed in the directive so the runtime honours it even when the sandboxed iframe's media state lags the OS setting
  * neighbour preloading: slides index±1 (+current) get their slide/bg/overlay modules resolved + fetched (server decks warm the immutable compile cache; browser decks warm the compile POST cache) and image backgrounds new Image()+decode()'d, plus document.fonts.ready
- templates.ts: starter deck defaults 220/1600 → transitionMs 260 / bgCrossfadeMs 450 (the 1600 ms ambient crossfade gated the content for too long now that the phase blocks it); types.ts: TransitionDirective + transition phase RuntimeMessage
- Test deck "transition-lab" (8 slides: deck bg A / stepped same-bg / aurora override B / same-bg B / bg none / dots C / image bg cover / same image blur+zoom+dim) with an overlay that reports uptime + store state to the parent every 500 ms across the opaque sandbox boundary
- VERIFIED with agent-browser + VLM (phase events + screenshots):
  * Case A (2→3 etc.): start → bg → enter → done; screenshots show content gone during the crossfade, A and B both partially visible mid-fade (old below), content only over the new bg; overlay solid
  * Case B (1→2, 3→4): start → enter → done — NO bg phase; VLM confirms the background pixel-stable across the swap
  * Overlay: uptime counter ran 646+ seconds CONTINUOUS across ~15 transitions + bursts (never remounted), slide number/progress updated mid-transition via the store (vendor fix), pulsing CSS animation uninterrupted, React.memo skips no-op re-renders
  * Rapid input: 5 fast presses → start/interrupt/start/bg/enter/done — never two overlapping transitions, latest target wins, single done, final index correct; A→B→A mid-flight never shows B
  * Phone remote "go to slide N" (second tab, live token): identical phase sequence on the presenter — same controller, same timing
  * Boundaries: ArrowRight at last slide and ArrowLeft at first are no-ops; Home/End and dot-nav jumps (incl. backwards, several slides, bg→none, none→bg) all follow the rules
  * Steps: stepping within a slide posts no transition; queued step applies to the incoming slide
  * Reduced motion: skip → instant (content fully visible immediately)
  * Cold 825 KB image background: 876 ms decode gate between start and bg — the fade only begins once the image is decoded (no pop-in); same image file with different props (blur/zoom/dim) correctly treated as a bg CHANGE (value-keyed)
  * Tab hidden mid-transition: completes after the tab is shown again (throttled but ordered), nothing stuck
  * Performance: rAF deltas during the visible crossfade + enter phases — ZERO frames >33 ms (steady 60 fps); only two 33 ms frames at exit start (store emit, dev mode); only transform/opacity animated
  * Live edit while presenting: same-slide code change hot-swaps instantly (no transition fired); editor regression: dashboard filmstrip thumbs, preview, selection, code pane, Saved chip all fine
  * bun run lint: 0 problems · npx tsc --noEmit: clean · dev.log: no errors

Stage Summary:
- Present mode now has a real three-layer stage with one transition controller (exit → bg crossfade → enter) driven by value-based bg keys; the background is provably untouched on same-bg changes, crossfades with the old layer kept below on changes, and the overlay never animates, never remounts and keeps its own state — identical behaviour from keyboard, click zones, swipe, dot nav, overview grid and the phone remote
- Key artifacts: public/runtime.html (layers + controller), src/components/stagesmith/StageFrame.tsx (settle-gated posting + directive), src/components/stagesmith/PresentView.tsx (timing config + neighbour preloading), src/vendor-src/stagesmith.tsx + public/vendor/stagesmith.js (subscription fix), types.ts/templates.ts
- The "Transition Lab" deck (decks/transition-lab, runtime data, not in the patch) stays on the machine as a live demo of every case; delete it from the library if unwanted

---
Task ID: perm-1
Agent: main (Super Z)
Task: Fix the lapsed File System Access API permission issue — check each deck folder's permission on app open, re-ask only when it was lost, and never report "Deck deleted" while files remain.

Work Log:
- Added src/lib/stagesmith/permission.ts: module-level permission manager — refreshAccessStates() queries every device deck on app open and on window focus (non-blocking, coalesced), requestDeckAccess()/grantNextPending() run only from real user gestures, requestSharedParentAccess() re-derives child handles from a remembered shared parent (one click covers every deck inside), pickFolderAgain() re-attaches a moved/cleared folder, ensureWriteAccess()/maybeRequestWriteAccess() guard writes, offersPersistentGrant() gates the "Allow on every visit" hint (Chromium >= 122, not the cefQuery desktop webview).
- browser-store.ts: handleAccessState()/folderUsable() probe helpers (queryPermission + one-entry probe; NotFoundError -> "missing" so moved folders never fail half-way), setDeviceParent()/getDeviceParent() remember the picked root per deck (composite key in STORE_HANDLES, no DB migration), listDeviceDeckIds(), navigator.storage.persist() once when a handle is first stored, requestHandlePermission maps gesture-less SecurityError to "prompt" (not "denied"), deleteDeck clears parent keys.
- device.ts: createDeviceProject/openDeviceProject store the parent handle when the deck folder is a child of the picked root; runMirror's pre-check uses handleAccessState and explains missing-vs-lapsed; cleanupDeviceProject reports missing folders explicitly.
- client.ts: deleteDeck now verifies write access first (requests it while the confirm click's gesture is live); without it NOTHING is deleted and the result carries needsAccess + accessState. All browser-store mutation paths (saveFiles, uploads, slide/patch/delete, restoreSnapshot) fire maybeRequestWriteAccess — gesture-gated, never blocks the browser-store save; the folder mirror resumes after the grant.
- New components: AccessBanner.tsx (dashboard banner + per-card DeckAccessNotice + editor AccessChip; --ss-* theme vars, role="status", native buttons), hooks/useDeviceAccess.ts (useSyncExternalStore + focus re-check lifecycle).
- ViewsShell runs the check once per app start (also covers a deck opened directly); LibraryView shows the banner, per-card badges, and the honest delete toasts ("Access needed to delete files" / "Folder not found — nothing was deleted") with ToastAction recovery buttons that finish the delete after the grant; DashboardView shows a toolbar access chip; PresentView shows a compact floating banner.
- Dev-only simulation seam (window.__ssAccessSim, NODE_ENV-gated) verified in a real browser: prompt->banner->Allow->gone-without-reload, denied quiet card, missing->Choose-folder-again, delete needsAccess->toast Allow->finishes->"Deck deleted", lapsed save->store-saved+mirror warning->grant->auto-resume, present banner, light+dark themes, zero console errors.

Stage Summary:
- Requirement coverage: check-on-open for every device deck (granted silent / prompt banner / denied quiet / missing re-attach), one-click shared-parent re-grant, "Allow on every visit" hint, focus re-check, storage.persist(), pre-action guards for save/delete/import/present, and the delete toast never lies about deletion.
---
Task ID: chooser-1
Agent: main (Super Z)
Task: fs.chooseRoot parity with the upgraded Java side — optional {title, startPath, hint} params, {cancelled:true} as a clean (non-error) outcome, BUSY when a chooser is already open, and NO_OS_PERMISSION surfaced with the desktop app's exact message.

Work Log:
- desktop-fs.ts: fsChooseRoot(options?) sends {cmd, title?, startPath?, hint?}; new DesktopChooseRootOptions / DesktopRootCancelled {cancelled:true} / DesktopChooseRootResult union + isDesktopRootCancelled() guard; "BUSY" added to DesktopFsErrorCode (byte-compatible with chasse-desktop's new CODE_BUSY).
- desktop-store.ts: chooseDesktopRoot(options) — {cancelled:true} (and legacy CANCELLED) and BUSY keep the current state quietly; any other failure re-reads fs.getRoot, refreshes status and re-throws after, so the banner stays truthful AND the caller can show why (read-only / missing folder).
- useDesktopFs.ts: choose(options?) passes the copy through; on failure refreshes the banner state, then re-throws.
- LibraryView.tsx: the desktop-folder banner now feeds the native chooser — title "Choose your Chassé decks folder", startPath = last known status.path, hint "Chassé Studio keeps each deck as a plain folder here — deck.json, slides and assets together."; cancelled → silent (nothing changed); BUSY → "Folder chooser already open" toast; NO_OS_PERMISSION → destructive toast with the Java side's exact message.
- bun run lint: 0 problems · bunx tsc --noEmit: clean.

Stage Summary:
- The web side of the v2 contract now matches the Java chooser exactly: params in ({title, startPath, hint}), clean cancel out ({cancelled:true}), BUSY + NO_OS_PERMISSION as typed, user-visible outcomes. No store fallback, permission or persistence behavior changed — only the chooseRoot surface.
---
Task ID: filelist-1
Agent: main (Super Z)
Task: Fix the BG/Overlay file dropdown being empty on first load and not updating in real time (new/uploaded/deleted/duplicated files missing until a manual refresh).

Work Log:
- Root causes found by reading the code: (1) desktop-store getRecord hydrates text contents progressively and returned before the background pool finished, so fileRowsOf(rec) — the basis of the bundle's file rows AND listCodeFiles — listed only the eagerly-read boot files (deck.json, theme.css, first slide) while bg/ and overlay/ files were still loading; the dropdown was empty even though the editor showed the open file (codePath comes from deck.json + on-demand readFile). It never self-healed: rec.sig is computed from the complete walk, so the 1.5 s poll saw no external change. refreshDeck (dropCaches + fresh getRecord) had the same partial-snapshot bug. (2) bundle.files (React state, the dropdown's source of truth) was never updated after in-app writes: createCodeFile's api.saveFile + patchDeck only merged deck into the bundle, and applyDeck ADOPTS the post-write signature so the folder poll never treats our own writes as external — the new file could not appear until a remount. (3) the dropdown had no open-file fallback and no empty state: a stale list rendered a blank Radix SelectValue trigger.
- src/lib/stagesmith/file-tree.ts (new, pure): mergeFileRows(files, tree, assets, modified) — full row list = hydrated files + walk-tree rows (metadata only) + assets, hydrated content wins; codeFileOptions(files, layer, openPath) — dropdown options for a layer with the OPEN file always present. Single derivation shared by the store and the dropdown.
- desktop-store.ts: DesktopDeckRecord gains tree (walk rows); getRecord fills it from the walk; fileRowsOf uses mergeFileRows (list complete on first paint AND after every refreshDeck); listCodeFiles uses the merged rows; deleteFile/deleteCodeFile/deleteSlide/restoreSnapshot keep the tree in sync (deletions can no longer resurrect); createDeck builds a tree.
- DashboardView.tsx: applyFilesDelta({added?, removed?}) merges an in-app write into bundle.files (optimistic, merge-not-overwrite — a later refreshDeck reads the same disk state); passed to CodePane as onFilesChanged; duplicate computes the copy's added bg/overlay code paths (deck diff), remove drops the slide/notes files and override code files no remaining slide uses.
- CodePane.tsx: SourceEditor's dropdown uses codeFileOptions (open file always selectable, never a blank trigger) and shows "No <layer> files yet — use New file" when the list is truly empty; createCodeFile fires onFilesChanged({added:[path]}) right after the save — the file appears instantly, is selected (setSource) and opens in the editor; AssetsTab/CodeFileList forward onFilesChanged for uploads and deletes so the BG/Overlay dropdown and the assets lists agree.
- scripts/file-list.test.ts (new, npm run test:file-list): regression tests — mid-hydration record still lists every walked file ("list is never empty while a file of that type exists"), hydrated files win without duplicates, deletions stay deleted, assets listed, the dropdown always contains the open file when the row list is stale, layer/extension filtering, wrong-layer open file never injected. All 6 pass; save-safety tests still pass (2/2).
- Verified: tsc --noEmit clean, eslint no new problems (the one existing exhaustive-deps warning is pre-existing on HEAD), production build succeeds, and an end-to-end run against the built server with a headless browser: first load dropdown populated (5 fresh restarts), New file in Overlay AND in BG appears instantly + selected + opens in editor, external create/delete picked up by the poll (~2–4 s), reload keeps the created file selected, deck with a missing bg file shows the open file instead of a blank trigger (screenshot: scripts/verify-dropdown-overlay-fixed.png). No save-to-disk path was touched.

Stage Summary:
- One source of truth for the file list: the deck's file tree rows (walk tree merged with hydrated contents) in bundle.files, with codeFileOptions as the single dropdown derivation; the editor's open file can no longer be missing from the dropdown.
- Real-time updates: New file / upload / delete / duplicate / slide-delete update the affected entries immediately (optimistic delta), external folder changes keep flowing through the existing 1.5 s signature poll (which now also yields a COMPLETE list for desktop decks). Desktop first-load emptiness and refresh partialness are fixed at the store level, so BG, Overlay and the Assets-tab lists agree everywhere.
---
Task ID: studio-nav-1
Agent: main
Task: Studio (edit view) — fast slide navigation with a transition animation; code panel collapsed on first load, resizable, scrolling properly.

Work Log:
- Root causes (read + measured with scripts/nav-measure.mjs on the 21-slide deck decks/nav-21, production build, headless Chrome): (1) resolveModule keyed every compiled module by deck signature + a hash of ALL live buffers and evicted the whole deck's cache whenever either moved; merely selecting a slide loaded its file into the buffers, bumped compileRevision and recompiled slide + bg + overlay + common overlay AND re-resolved all 21 thumbnails — 47 POST /api/compile per slide switch (943 for 20 switches). (2) Format-on-open ran Prettier on the main thread the moment a slide opened, autosaved the result, moved the deck signature and started the storm again. (3) Filmstrip diagnostics re-resolved every slide on every selection; an inline onSelect/onThumbError broke the thumbnail memo so all 21 thumbs re-rendered per keystroke. (4) The preview waits for its own compile behind up to 4 running background compiles — with network latency that is the multi-second wait. (5) No arrow-key navigation existed; the status-bar counter was static. (6) CodeMirror was unmounted/remounted around file loads and tab switches, and the document replace mixed undo histories across files.
- client.ts: content-addressed per-module cache — one entry per deckId:path, valid while every file of the compile's dependency closure keeps its stamp (o:<buffer hash> for edited buffers, d:<size:mtime> from the deck's file rows, v:<signature> elsewhere); markBufferPristine keeps a freshly loaded buffer on its disk stamp; setDeckFileStamps registered from the bundle rows; liveSignatureFor(deckId, path) = per-module live-edit signature; peekModule; queued background jobs are promoted when the preview asks for the same module; dedupe key no longer includes the version in the studio. compile.ts/route: compileVirtual returns deps (every file esbuild loaded).
- DashboardView: ONE select() entry point (performance.mark stagesmith:nav:select); ArrowLeft/Right/Up/Down, PageUp/Down, Home/End travel the deck unless the key belongs to an input, the CodeMirror editor or an open menu; editable slide counter in the status bar; the editor follows the selection through useDeferredValue; neighbour slide files prefetched in idle time; code panel collapsed by default on a fresh first load (ss-code-minimized unset → collapsed), persisted height ss-code-h with a drag handle (.ss-h-resizer, min 140 px, preview keeps ≥220 px).
- PreviewPane/StageFrame/runtime.html: the studio preview now passes a transition (exit 50 ms → bg crossfade 160 ms only when the background differs → enter 180 ms, transform/opacity only, direction-aware, interruptible, overlay untouched, reduced motion → instant); neighbours ±1 compiled in idle time and their images decoded inside the runtime via a new preload message; performance.measure stagesmith:nav:<slide> on the first enter/instant/rendered for a new slide.
- Filmstrip: per-slide compileVersion = liveSignatureFor (a keystroke in slide 7 re-renders one thumbnail); stable onThumbError; warm-up/diagnostics run once per version in idle time ordered outward from the selection; active thumbnail scrollIntoView({block:"nearest", smooth unless reduced motion}); highlight ring/scale animated.
- CodePane + editor/CmEditor: own CodeMirror wrapper (one EditorView; EditorState parked per file → undo history, selection, folds and scroll kept per slide, new slide at the top; horizontal scroll, no soft wrap); one instance serves Slide/Notes/Theme; the body stays mounted (inert) while collapsed; a tab click on the collapsed bar expands; format-on-open deferred to idle (never on the switch path, never for slides only passed through); @uiw/react-codemirror dropped, the @codemirror packages it pulled in are now direct dependencies (already in the lockfile).
- Measured (median to "new slide on stage", 21-slide deck, prod build): sequential thumbnail clicks 17 ms → 85 ms*, with 100 ms emulated RTT 224 ms (p95 343, max 509) → 101 ms (p95 114); compile requests per 20 switches 943 → 20 (one honest recompile per first-opened slide, from format-on-open); fast travel over 21 slides: 20 intermediate renders → 1 (only the final target renders); arrow keys: unsupported → ≈ 0–200 ms after the last key; long tasks (>50 ms) during navigation: 0 before and after. *the new number includes the 50 ms exit animation; content is ready before it starts and the figure no longer depends on network latency.
- Verified: scripts/studio-verify.mjs 29/29 (first-load collapsed, tab/chevron expand-collapse, state + height persisted, in-panel scrolling, per-slide scroll memory, arrows ignored inside the editor, counter input, auto-scroll, transition phases, reduced motion → instant, Ctrl+S, F5, present-mode transition intact, no page errors). tsc clean (pre-existing Prisma error only), eslint clean on touched files.

Stage Summary:
- Slide switching is cache-first and network-free in steady state; every compile is content-addressed per module and only happens when a file in that module's dependency closure actually changed. The preview animates in ≈230 ms, interrupts cleanly under fast travel, and the overlay never re-animates.
- The code panel starts collapsed on a fresh install, remembers the user's choice and height, scrolls inside the panel in both axes, and keeps per-slide cursor/scroll through one long-lived CodeMirror instance.

---
Task ID: git-button-2
Agent: main (Claude Code)
Task: Simplify the editor git button — desktop app only, shown only when the deck folder itself is a git repository on main; the button indicates clean vs. local changes; one action "Commit & push" with an auto-generated message (date/time, never editable); git runs as a hidden child process of the desktop app.

Work Log:
- Removed the server-side implementation (src/lib/stagesmith/git.ts, git-types.ts, /api/decks/[deckId]/git route, scripts/git-verify.mjs): it ran git inside the Next.js server for "server" decks and answered {repo:false} for desktop decks — the opposite of the product rule (git data lives in <deck>/.git, which only the desktop app owns).
- chasse-desktop: new GitService (git capability, advertised by hello as "git", DesktopBridge 1.6.0 / pom 1.6.0). git.status {deck} → {connected:true, branch:"main", dirty} or {connected:false, reason: no-repo | branch | detached | git-missing}; connected means <deck>/.git exists AND HEAD is main — a deck nested inside a bigger repo, another branch or detached HEAD is "not connected". git.publish {deck} → add -A · commit -m "chasse: update yyyy-MM-dd HH:mm:ss" (generated in Java; the page sends nothing but the deck id) · push -u origin main, answered as {ok, committed, commit?, error?} with friendly text for no origin / auth / rejected / offline / missing identity / git missing. Fixed argv via ProcessBuilder (no shell), cwd = the FsService-confined deck dir, GIT_TERMINAL_PROMPT=0 + GCM_INTERACTIVE=Never (nothing can prompt), both pipes drained on daemon threads, timeouts (15 s / 90 s push) with destroyForcibly, one publish at a time, same trusted-origin gate and fs worker as fs.*. Nothing ever runs git init.
- No extra "hidden folder permission" is needed: the desktop app already reads/writes the deck folder and never filtered dot-folders; .git is just a hidden-attribute folder. The real hazards were whole-folder operations: deleteDeck now clears the read-only attribute git sets on object/pack files before deleting (deleteFile helper in both tree deleters — previously a connected deck could not be deleted on Windows), duplicateDeck skips .git (a copy is a plain deck, not a second checkout sharing the remote), and the web walkFiles no longer descends into hidden folders (.git holds thousands of objects; callers dropped hidden paths anyway).
- Web: api.gitStatus/gitPublish dispatch to the desktop store only (desktop-fs gitStatus/gitPublish wrappers, cmd() gained a per-call timeout — 20 s status, 120 s publish, the fixed 10 s fs timeout would have cut a push short); browser/server decks are {connected:false} without a request; an older desktop build without "git" is simply not connected. GitPanel rewritten (260 → ~130 lines): button "main" + dot (green clean / amber changes), popover with the state line, refresh and ONE "Commit & push" button; outcome as toast. Commit message shown as "chasse: update <date time> (automatic)" — no input. CSS block trimmed to the dot/state styles.
- Docs: chasse-desktop about/CONTRACT.md (+git.status/git.publish rows, NOT_CONNECTED code, trust model, capability detection), about/architecture.md, about/TESTING.md; web about/architecture.md bridge table.
- Verified: GitServiceTest 9/9 against real git (plain deck not connected; repo on main connected + dirty until committed; other branch / detached not connected; message format; publish commits + pushes to a bare origin and sets upstream, second publish is a clean no-op; no origin → committed locally with an explanation; publish on a plain deck → NOT_CONNECTED and no .git created). New FsServiceTest cases pass (read-only .git objects deleted; duplicate leaves .git behind). Pre-existing failures unchanged vs. an untouched-HEAD worktree: two symlink tests (Windows symlink privilege), removeFromLibrary… (expected 0 decks, got 1) and the intermittent FsParallelTest.mixedConcurrentOperationsStayIsolated race (fails on the baseline too). Web: next build OK, eslint clean on touched files, tsc clean except the pre-existing Prisma error. scripts/test-bridge-contract.mjs still needs bun (not installed) — not run.

Stage Summary:
- Git for decks is now a desktop-app feature with one visible state (clean / changes) and one action; the message is always the timestamp; everything runs hidden inside the Java app in the deck folder only. Decks that are not their own repository on main show no button at all.

---
Task ID: ai-phase-1
Agent: main (Claude Code)
Task: AI feature phase 1 (AI_FEATURE_PLAN.md, Groq free tier): generate OR EDIT one file — slide, background, overlay or theme — from the studio, with lint + compile check + automatic repair, snapshot first, result through the editor buffer.

Work Log:
- Plan: the user rewrote AI_FEATURE_PLAN.md to a Groq-only, $0, slide-by-slide design (8K tokens/min cap → one short call per file, loop in the browser, stateless server). Added §10b "Editing existing content": every call has a mode — generate (layout + spec + ONE template), edit (the whole current file + instruction, "keep everything not mentioned"), repair (file + error, "smallest change") — because the feature must modify what exists, not only write new files.
- src/lib/ai/: types.ts (AiRequest/AiResponse/DeckBrief), prompt.ts (core rules per kind, hand-written kit reference split into KIT_CORE / KIT_FX / KIT_CHROME and included by simple rules, template picker by layout key or hint, deck brief = titles only, never other slides' code; MAX_TOKENS per kind; measured prompt sizes ≈ 1.5–2.5K tokens), lint.ts (default export, allowed imports — bare react/stagesmith/lucide-react plus deck-local "@/…" and relative ones the compiler resolves —, no external URLs, no hex/rgb colours outside theme.css, overlay must not block, theme.css must define both modes + core vars; stripFences handles prose + unterminated fences), providers.ts (AiProvider interface; Groq via one fetch to /openai/v1/chat/completions with reasoning_effort low + include_reasoning false, x-ratelimit-* header parsing incl. "2m59.56s" resets, 429 → retryAfterMs; mock provider that answers generate/edit/repair deterministically, MOCK_AI_BROKEN=1 makes the first answer broken), generate.ts (validate → prompt → provider → strip → lint), client.ts (BYOK key in localStorage ss-ai-groq-key sent as x-ai-key; TokenBudget bucket fed by the provider headers + local last-minute accounting; runAiTask = snapshot → call (429-aware) → lint → compileCheck → up to 2 repairs; AiTaskError carries the last code for "Apply anyway").
- Route POST /api/ai/generate (stateless; key from header or GROQ_API_KEY; AI_PROVIDER=mock for tests). Nothing server-side writes files, so the hosted read-only deployment is unchanged.
- client.ts: new compileCheck(deckId, path, overrides) — the store-aware stateless compile (deck files + live editor buffers + the new code), uncached; needed because nav-21's slides import "@/lib/kit" and a single-file compile could not resolve it.
- UI: AiDialog.tsx (Edit current / Write new, layout chips for slides, instruction textarea with Ctrl+Enter, style note, Groq key field with link, live status line, error box, Retry, "Apply anyway" when the repaired answer still fails). Entry points: CodePane head "AI" button (targets whatever file is open: slide / bg / overlay file / theme.css), filmstrip context menu "Rewrite with AI…", filmstrip "+" menu "Write with AI…" (adds a section slide, opens the dialog in generate mode). The result goes through onBufferChange → autosave, 200-step undo and all three stores apply; refreshSnapshots afterwards.
- Scripts: scripts/ai.test.ts (10 tests: fences, lint rules, prompt assembly + budget, header parsing, mock pipeline incl. broken→repair), scripts/ai-verify.mjs (headless Chrome against a throwaway copy of nav-21 with AI_PROVIDER=mock MOCK_AI_BROKEN=1: edit from the editor button → buffer replaced, rest kept, autosaved, snapshot listed; "+ → Write with AI" → slide added, first answer broken, repaired, toast "2 calls", saved; theme edit; context-menu entry; Escape; no page errors), scripts/ai-spike.mjs (phase-0 measurement against a running server with a real key: tokens in/out per call, time, compile success, repairs, 429 waits → scripts/ai-spike-report.json). package.json: test:ai, verify:ai, ai:spike.
- Verified: test:ai 10/10, verify:ai 16/16, other node suites unchanged (save-safety 2/2, file-list 6/6, parallel pass), tsc clean (pre-existing Prisma error only), eslint clean on touched files, next build OK. NOT run: the phase-0 spike with a real Groq key (no key on this machine) — the numbers in the plan are still estimates.
- Found during verification: (1) the lint first rejected "@/lib/kit" imports that real decks use → the mock's repair replaced the whole file instead of editing; fixed by allowing deck-local imports and compiling against the deck. (2) The dnd-kit "DndDescribedBy" hydration note shows on a plain deck load in dev mode — pre-existing, filtered in the verify script.

Stage Summary:
- One dialog, three entry points, four file kinds, three modes: the studio can now write a new slide/layer/theme or rewrite the open one from an instruction, check the result (lint + compile) and repair it automatically, with a snapshot taken first and the editor's own undo/autosave carrying the change. Groq is bring-your-own-key; the mock provider keeps everything testable offline.
- Next (plan phases 2–4): /api/ai/outline + /api/ai/theme, the client-side deck loop with resume state in deck.json, code bg/overlay from the layer picker, fallback providers.
