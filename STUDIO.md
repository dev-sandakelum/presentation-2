# Chassé Studio

Use Node 22.14 or later with npm. Install dependencies with `npm install` and run `npm run dev`. For local performance checks, run `npm run build` followed by `npm start`. Open http://localhost:3000. Set SITE_URL to the public origin when deploying. CI or STANDALONE builds produce the standalone server for deployment. Keep public and .next/static alongside its server bundle.

## Editing

- Ctrl/Cmd + K opens slide and action search. Type a number, title, or action, then press Enter.
- The top title is editable. Enter or blur saves it and Escape cancels.
- The expand icon hides the surrounding panels. Escape restores them.
- Eco is on by default for the editor. Toggle the leaf for a live preview. Eco pauses Aurora, NeuralNet and CursorGlow, and reduces slide transitions. Custom slide animation loops may still run. Presenter mode is independent.
- Ctrl/Cmd + E toggles the code panel. Keyboard users can focus its divider and resize it with arrow keys.
- Shift + Alt + F formats the active code file. Opening a slide leaves its formatting alone. Multiline paste still invokes formatting.
- Ctrl/Cmd + S saves. F5 presents from the beginning. The presentation menu can start from the selected slide.
- T changes the studio theme. Q opens the phone remote panel, which requires the sync service or desktop bridge.

## Code map

| Responsibility | Entry point |
| --- | --- |
| Reusable esbuild contexts | studio/engine/compiler.mjs |
| Native recursive file notifications | studio/engine/watcher.mjs |
| Editor composition, commands, save guards | src/components/stagesmith/DashboardView.tsx |
| Title, search, preview controls and layout | src/components/stagesmith/editor/ |
| Scheduling preview updates | src/hooks/useStudioPreview.ts |
| Watching external changes | src/hooks/useFolderWatch.ts |
| Save queue and recovery | src/hooks/useSaveQueue.ts |
| File index and timing policies | src/lib/stagesmith/compiler/ |
| Browser and server deck text parsing | src/lib/stagesmith/deck-text.ts |
| Sandbox, effects, thumbnail capture | public/runtime.html and src/vendor-src/stagesmith.tsx |

The server still enumerates files to resolve imports. It reads source text only for requested modules and their imports. Unsaved buffers override disk on a per-request basis. The client shares equivalent in-flight compiles. Older results cannot replace a newer request in the cache.

Server decks reuse up to 12 esbuild contexts per process, keyed by deck and entry. Idle contexts expire after one minute. Overlapping builds of the same entry use independent compilers. Browser and desktop decks keep stateless compilation.

The editor subscribes to server folder events while visible. A 30-second signature check covers missed events. When streaming is unavailable, the editor returns to periodic checks. Browser and desktop storage use their existing signature checks. Failed requests back off to a maximum interval of 24 seconds.

Run `node scripts/build-vendor.mjs` after changing the runtime effects. Commit the regenerated stagesmith.js bundle with the source.

## Verification

Run `npm run upgrade:studio` after installing dependencies. The Node entry point in `scripts/upgrade-studio.mjs` rebuilds the vendor bundles, runs tests and lint, builds the production app, then runs desktop checks on an available loopback port. Set CHROME_BIN if Chrome is installed outside the default location. The command stops on the first failed stage and leaves Git and deployment untouched.

To test an existing server separately, set E2E_BASE_URL to its URL and CHROME_BIN to the Chrome executable, then run `npm run test:e2e-desktop`. Each test run creates a unique temporary deck folder.

For a repeatable performance comparison, open a test deck, wait for the thumbnails, and count POST requests to /api/compile while typing eight spaces at 230 ms intervals. Check the saved file after a reload. Compare Live and Eco with an Aurora and NeuralNet background. Allow the load to settle before collecting CPU samples. Canvas redraw counts measure work avoided, not hardware temperature.
