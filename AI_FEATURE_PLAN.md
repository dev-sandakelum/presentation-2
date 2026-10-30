# AI generation for Chassé studio: Groq-only, free, slide-by-slide loop

Status: plan only, nothing implemented. Written 2026-10-30.
Replaces the paid-provider plan with a free-only design built on Groq.
Groq limits below come from a DEV Community roundup dated 2026-10-22. Free tiers change often, so re-check Groq's limits page before building.

## 1. Goal and the one big idea

Generate a full deck from a prompt for $0 by calling Groq **once per slide in a loop** until every slide in the outline exists. A full deck in one request is impossible on the free tier, so the loop is the design, not a workaround.

Free-tier facts that drive everything (`openai/gpt-oss-120b`):

| Limit | Value |
|---|---|
| Requests per minute | 30 |
| Requests per day | 1,000 |
| Tokens per minute | 8,000 |
| Tokens per day | 200,000 |

Assume tokens-per-minute counts input plus output, and that hidden reasoning tokens count as output. Measure this in phase 0.

What this means:

- The **8K tokens/minute** cap is the real bottleneck, not requests. One slide call of about 4K in + 3K out uses nearly a whole minute of budget. So slides generate **sequentially, about one per minute**.
- A 10-slide deck takes roughly **10 to 15 minutes**. Slides appear one by one, so the wait feels like progress.
- **200K tokens/day** is about 28 slide calls, so about **2 ten-slide decks per day** per key including outline, theme and repairs.
- Groq cannot generate images. This plan covers slides, themes, code backgrounds/overlays and SVG only (see section 8).

## 2. Constraints carried over from the codebase

- Three deck stores (server folder, browser storage, desktop fs bridge). The hosted Vercel deployment is read-only, so AI routes are **stateless**: they return text, and the client writes results through the existing store layer.
- Slides may import only `react`, `react/jsx-runtime`, `react-dom/client`, `stagesmith`, `lucide-react` (`BARE_ALLOWED` in `compile.ts`). A small closed API is easy to document in a short prompt.
- `POST /api/compile` already exists, so generated code can be checked and repaired automatically.
- The snapshot system exists: take a snapshot before the first write so one click undoes a whole generation.
- API keys never appear in page JavaScript (see section 9 for the bring-your-own-key trade-off).

## 3. Architecture: the loop lives in the client

```
Browser / desktop studio                         Next.js server
────────────────────────                         ──────────────
Deck Generator (orchestrator, client side)
  1. POST /api/ai/outline  ───────────────────►  Groq (JSON outline)
  2. POST /api/ai/theme    ───────────────────►  Groq (theme.css)
  3. for each slide i in outline:
       POST /api/ai/slide  ───────────────────►  Groq (one TSX slide)
       POST /api/compile   ───────────────────►  esbuild check
         ok     → write slide through store layer, update progress
         errors → repair call (max 2), else insert error slide
       wait for rate-limit budget, then next i
  4. Done: open deck. Failed/paused: "Continue" resumes at slide i.
```

Why the loop is client-side:

- Every request is short (well under Vercel function limits).
- No long-lived server job, which the read-only hosted app could not keep anyway.
- Progress, pause, cancel and resume are plain UI state.
- Trade-off: closing the tab stops generation. Mitigation: progress is saved (section 6), so reopening offers "Continue".

The server routes only build the prompt, call Groq, and return text. They never touch the file system.

## 4. The per-slide call: staying under the token budget

Target per slide: **about 3K input (hard ceiling 4K), about 3K output**, so roughly 6 to 7K tokens, which is why one slide per minute fits the 8K/minute cap. The input is assembled, not fixed:

| Part | Size | Content |
|---|---|---|
| Core rules | ~600 | 1280×720 stage, theme variables only, no external URLs, `Step` for builds, allowed imports, output format |
| Kit reference (trimmed) | ~1,000 | Only the components the slide could use. Always include `Slide`, `Step`, `Img`/`asset`. Add `Aurora`, `GridLines` etc. only when the outline asks |
| One template | ~800 | The existing slide template closest to the outline's `layout` (6 templates, pick 1) |
| Deck brief | ~300 | Style summary, theme variable names, list of earlier slide titles and layouts (titles only, never earlier code) |
| Slide spec | ~200 | This slide's label, layout, key points |

Rules that keep it small and consistent:

- **Never send earlier slides' code.** Consistency comes from the theme variables and the deck brief, not from copying.
- Set `reasoning_effort` to low (gpt-oss supports it) so hidden reasoning does not eat the minute budget.
- Cap `max_tokens` around 3,500 for a slide.
- Ask for **only the TSX file contents**, no commentary.
- Split the kit reference into modules in the repo (`kit-core.md`, `kit-backgrounds.md`, `kit-charts.md`...) and include modules by simple rules, not by another model call.

## 5. Outline and theme calls

**Outline** (one call, small):

- Input: user prompt, optional pasted outline or document text (truncate or chunk long text; PDF text extraction happens client-side).
- Output: JSON array, one object per slide: `id`, `title`, `layout` (one of the 6 template types), `points[]`, `notes`, `needsVisual` (none | svg | code-bg).
- Use Groq's JSON/structured output mode if available on the chosen model; otherwise validate with a schema and retry once.
- The user can **edit the outline before generation starts**. This is the best quality lever and costs no tokens.

**Theme** (one call, small): palette and fonts from a style choice, written as `theme.css` using the same variable names the kit expects. Lint: all later slides must use these variables only.

## 6. Loop control: throttling, retry, resume

### Rate limiter

- A client-side token bucket sized to 8K tokens/minute, charged with estimated tokens (input estimate + `max_tokens`) before each call.
- Read Groq's rate-limit response headers (remaining requests/tokens, reset time) and 429 `retry-after`. Prefer the server's numbers over estimates.
- On 429: wait the indicated time, then retry the same slide. Do not count it as a repair.

### Failure handling per slide

1. Compile fails → **repair call**: send the error text plus the failed code plus the core rules (not the whole prompt). Max 2 repair attempts.
2. Lint fails (hard-coded hex colours, forbidden imports) → treat like a compile error.
3. Still failing → insert a placeholder slide that displays the error and the slide spec, mark it `failed`, and **continue** with the next slide. Never fail the whole deck for one slide.
4. Network error → retry with backoff, then pause.

### Daily quota exhausted

- Detect `tokens per day` 429s (or a locally tracked running total).
- Pause with a clear message: "Daily Groq limit reached. N of M slides done. Continue tomorrow, or switch provider."
- Offer the fallback chain (section 7) and "Continue" later.

### Resume

Persist generation state in the deck itself so it works in all three stores:

```json
// deck.json
"ai": {
  "status": "paused",
  "outline": [ { "id": "s1", "title": "...", "layout": "...", "state": "done" }, ... ],
  "next": 4,
  "provider": "groq",
  "snapshotId": "..."
}
```

- "Continue" regenerates only slides with state `pending` or `failed`.
- "Regenerate this slide" (context menu) reuses the same single-slide call.
- **Undo** restores `snapshotId`, taken before the first write.

## 7. Provider interface and free fallbacks

One interface, `complete({system, messages, maxTokens, json})`, with adapters:

- `groq` (primary). OpenAI-compatible base URL `https://api.groq.com/openai/v1`.
- `gemini` (optional second provider). Free tier covers Flash-class models, limits are per project and separate from Groq's. Note: free API tiers commonly allow providers to use prompts to improve products, so warn users before they send private documents.
- `openrouter` `:free` models (optional third). Very small daily cap (50 requests/day unless topped up).
- `ollama` (optional local, fully offline, no quotas) for users with a capable machine.

Fallback order is user-configurable. Each adapter reports its own limits so the limiter stays correct. Keep the prompt trimming identical across adapters, since the smallest budget is the constraint.

## 8. Backgrounds, overlays, icons (still free, same loop)

- **Code backgrounds/overlays**: one Groq call writes `bg/*.tsx` or `overlay/*.tsx` from the kit (`Aurora`, `Glow`, `GridLines`, `Vignette`, `FilmNoise`, `NeuralNet`, `Spotlight`, `CornerMarks`). Uses theme variables, compile-checked, same repair loop. Small prompt, so cheap on the budget.
- **SVG icons/illustrations**: Groq writes inline SVG using theme colours. Good for simple icons and abstract shapes, weak for detailed art.
- **Photos**: not generated. Slides that need photos get a clear placeholder slot the user fills (upload, or free stock). Optional later: a local image model through a user-configured endpoint, same provider-interface idea.
- **Background removal for uploads**: browser-side WASM model (no server, no quota).

During the deck loop, `needsVisual: svg` or `code-bg` adds one extra small call after that slide compiles, only if budget allows.

## 9. Keys, quotas and who pays

- On the hosted app a single shared free Groq key will hit the 200K tokens/day cap almost immediately. Recommended: **bring your own key**: each user creates a free Groq key and pastes it in settings.
- Trade-off: a BYOK key passes through the browser to our route. Send it in a request header, forward it, never log or store it server side. Desktop app: store it in the desktop config instead.
- Optional owner key with a strict per-user daily cap, shown honestly in the UI.
- Groq signup may require phone verification, so say so in the setup help text.

## 10. Quality guard rails

- Lint every generated slide: no hex colours, no fonts outside theme variables, no external URLs, imports only from the allowed list.
- Deck brief in every call to limit style drift between slides.
- Outline review step before generation.
- Generated slides are plain TSX in the code pane, so users can edit them.
- No vision critique pass in the free version (token budget). Revisit if a free vision route is added.

## 10b. Editing existing content (same loop, `mode: "edit"`)

The feature must modify what already exists, not only write new files. Every
AI call therefore has a mode:

| Mode | Input | Prompt | Used by |
|---|---|---|---|
| `generate` | layout + what it is about | rules + kit modules + ONE template + brief + spec | "Write with AI…" in the filmstrip "+" menu, "Write new" in the dialog |
| `edit` | the current file + an instruction | rules + kit modules + brief + the file + "keep everything the instruction does not mention" | the **AI** button in the code editor (slide / BG / overlay / theme — whatever file is open), "Rewrite with AI…" in a slide's context menu |
| `repair` | the current file + the compile/lint error | rules + the file + the error, "smallest change" | the orchestrator, automatically, max 2 per task |

Rules that make editing safe:

- The result goes into the **editor buffer**, never straight to disk: autosave,
  the 200-step undo, crash recovery and all three deck stores behave exactly
  as for a typed edit. A deck **snapshot** (`ai-<kind>` tag) is taken before
  the first model call; the Snapshots menu restores it.
- The current file is sent **whole**, and the model returns the **whole**
  file (no diffs — small models apply diffs badly, and a whole file is one
  compile check). Budget: current slide ≈ 1–2K tokens, so an edit call still
  fits the per-minute cap.
- Lint allows deck-local imports (`@/lib/kit`, `./x`) the file already had,
  because the compiler resolves them; the prompt forbids adding new ones. The
  compile check lays the new code over the deck's other files and the live
  editor buffers (`compileCheck` in `client.ts`), so those imports resolve
  for server, browser and desktop decks alike.
- The dialog can switch between "Edit current" and "Write new" for the same
  file, so a weak file can be replaced instead of patched.
- Editing `deck.json` (order, labels, layers) stays a normal UI action — the
  model only writes code and CSS.

Phase 1 ships generate + edit + repair for single files. Phase 2 reuses the
same `edit` mode for "regenerate this slide" during a deck run.

## 11. Phased plan

| Phase | Scope | Exit criterion |
|---|---|---|
| 0. Spike | Script that runs 5 decks (10 slides each) through the loop with Groq. Record tokens in/out per call, compile success, repair rate, time, and whether reasoning tokens count against limits | Measured numbers replace every estimate in this doc |
| 1. Single slide | Provider interface, Groq adapter, `/api/ai/slide`, kit modules, template picker, compile + lint + repair, snapshot before write | "Generate/rewrite this slide" works and undoes cleanly |
| 2. Full-deck loop | `/api/ai/outline`, `/api/ai/theme`, client orchestrator, rate limiter, progress UI, per-slide failure handling, resume state in `deck.json` | 10-slide deck from a prompt completes in about 15 minutes with at most a few placeholder slides, and resumes after a forced stop |
| 3. Layers and icons | `/api/ai/layer` for code backgrounds/overlays, SVG icon generation, background removal in the browser | AI backgrounds/overlays usable in the existing layer picker |
| 4. Resilience | Fallback chain (Gemini, OpenRouter, Ollama), BYOK settings, daily-limit messaging | Quota exhaustion on Groq no longer blocks a deck |

## 12. Risks

- **Quota is small**: about 2 decks/day per key. Mitigation: BYOK, fallbacks, clear messaging.
- **Free limits can change** without notice (Google cut free limits twice in 2025/26). Mitigation: adapter layer, limits read from response headers, not hard-coded.
- **Model quality**: gpt-oss-120b is weaker than top paid models at TSX against a custom kit. Mitigation: template-first prompting, repair loop, outline review, small slides.
- **Style drift** across independently generated slides. Mitigation: theme variables, deck brief, lint.
- **Tab closed mid-run**. Mitigation: per-slide persistence and resume.
- **Privacy**: prompts and documents go to third-party servers. Mitigation: warn users, offer the local Ollama adapter.

## 13. Open questions

1. BYOK on the hosted app, or a limited shared key for demos?
2. Is about 15 minutes per 10-slide deck acceptable, or should a second provider run in parallel to speed it up?
3. Should the desktop app also support fully local models (Ollama) as a first-class option?
4. Which of the 6 slide templates should be the default layout when the outline is unsure?

## Sources

- [Top 8 free AI APIs, October 2026 (DEV Community)](https://dev.to/hassann/top-8-free-ai-apis-in-october-2026-5bb5)
- [Free LLM API Hub](https://github.com/pacocartones/free-llm-api-hub/wiki)
- [Gemini API free tier limits (Yingtu)](https://yingtu.ai/en/blog/google-gemini-api-free-tier-limits-2026)
- Groq documentation (rate limits and structured outputs): confirm current values at console.groq.com before phase 0