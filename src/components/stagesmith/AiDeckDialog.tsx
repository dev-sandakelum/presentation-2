"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { DeckJson } from "@/lib/stagesmith/types";
import { api } from "@/lib/stagesmith/client";
import {
  AiTaskError,
  buildBrief,
  getAiKey,
  requestOutline,
  runAiTask,
  setAiKey,
  type AiTaskOptions,
} from "@/lib/ai/client";
import {
  estimateMinutes,
  isResumable,
  newRunState,
  runDeck,
  runSummary,
  type DeckRunIo,
  type DeckRunPlan,
  type DeckRunProgress,
} from "@/lib/ai/deck";
import {
  OUTLINE_DEFAULT,
  OUTLINE_MAX,
  OUTLINE_MIN,
  clampOutlineCount,
} from "@/lib/ai/prompt";
import type { AiRunState, OutlineItem } from "@/lib/ai/types";
import { AiKeyField } from "./AiKeyField";

/* ------------------------------------------------------------------ */
/* types                                                               */
/* ------------------------------------------------------------------ */

type Step = "prompt" | "outline" | "running" | "summary";

export interface AiDeckDialogProps {
  open: boolean;
  onClose: () => void;
  deckId: string;
  deck: DeckJson | null;
  themeCss: string;
  /** existing run state from deck.json — non-null when offering to resume */
  existingRun?: AiRunState | null;
  /** called when the AI writes a slide file (goes to the editor buffer) */
  onWriteFile: (path: string, code: string, slideId?: string) => void;
  /** called after each deck mutation (slide added/deleted/state saved) so
   *  the dashboard reloads the deck json */
  onDeckChanged: (deck: DeckJson) => void;
  /** called after a snapshot is taken so the toolbar refreshes */
  onSnapshotCreated: () => void;
}

/* ------------------------------------------------------------------ */
/* outline item editor row                                             */
/* ------------------------------------------------------------------ */

const LAYOUTS = ["title", "section", "bullets", "code", "quote", "end"] as const;

function OutlineRow({
  item,
  index,
  total,
  onChange,
  onMove,
}: {
  item: OutlineItem & { _open?: boolean };
  index: number;
  total: number;
  onChange: (patch: Partial<OutlineItem>) => void;
  onMove: (delta: -1 | 1) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div
      style={{
        borderRadius: 8,
        border: "1px solid var(--ss-line, rgba(128,128,128,.2))",
        background: "var(--ss-card, rgba(255,255,255,.04))",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "6px 10px",
          cursor: "pointer",
        }}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          style={{
            font: "500 10px var(--ss-fm, monospace)",
            color: "var(--ss-mut)",
            minWidth: 22,
            textAlign: "center",
          }}
        >
          {index + 1}
        </span>
        <span
          style={{
            font: "600 13px var(--ss-fb, sans-serif)",
            color: "var(--ss-ink)",
            flex: 1,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {item.title || <em style={{ color: "var(--ss-mut)" }}>Untitled</em>}
        </span>
        <span
          style={{
            font: "500 10px var(--ss-fm, monospace)",
            color: "var(--ss-mut)",
            background: "var(--ss-card2, rgba(255,255,255,.03))",
            padding: "2px 6px",
            borderRadius: 4,
          }}
        >
          {item.layout}
        </span>
        <div style={{ display: "flex", gap: 2 }}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMove(-1);
            }}
            disabled={index === 0}
            aria-label="Move up"
            style={{
              appearance: "none",
              background: "transparent",
              border: 0,
              padding: "2px 4px",
              cursor: index === 0 ? "default" : "pointer",
              color: index === 0 ? "var(--ss-line)" : "var(--ss-mut)",
            }}
          >
            <ChevronUp size={12} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMove(1);
            }}
            disabled={index === total - 1}
            aria-label="Move down"
            style={{
              appearance: "none",
              background: "transparent",
              border: 0,
              padding: "2px 4px",
              cursor: index === total - 1 ? "default" : "pointer",
              color: index === total - 1 ? "var(--ss-line)" : "var(--ss-mut)",
            }}
          >
            <ChevronDown size={12} />
          </button>
        </div>
        <ChevronDown
          size={12}
          style={{
            color: "var(--ss-mut)",
            transform: open ? "rotate(180deg)" : "none",
            transition: "transform .15s",
          }}
        />
      </div>
      {open && (
        <div
          style={{
            padding: "0 10px 10px",
            display: "grid",
            gap: 8,
            borderTop: "1px solid var(--ss-line, rgba(128,128,128,.12))",
          }}
        >
          <div style={{ display: "grid", gap: 4 }}>
            <label className="ss-label">Title</label>
            <input
              className="ss-input"
              value={item.title}
              onChange={(e) => onChange({ title: e.target.value })}
              style={{ width: "100%" }}
            />
          </div>
          <div style={{ display: "grid", gap: 4 }}>
            <label className="ss-label">Layout</label>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {LAYOUTS.map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`ss-btn${item.layout === l ? " ss-btn-acc" : ""}`}
                  onClick={() => onChange({ layout: l })}
                  style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          {item.points.length > 0 && (
            <div style={{ display: "grid", gap: 4 }}>
              <label className="ss-label">Key points</label>
              {item.points.map((p, pi) => (
                <input
                  key={pi}
                  className="ss-input"
                  value={p}
                  onChange={(e) => {
                    const pts = [...item.points];
                    pts[pi] = e.target.value;
                    onChange({ points: pts });
                  }}
                  style={{ width: "100%" }}
                />
              ))}
            </div>
          )}
          {item.notes && (
            <div style={{ font: "400 11px/1.5 var(--ss-fb)", color: "var(--ss-mut)", fontStyle: "italic" }}>
              {item.notes}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* slide progress row                                                  */
/* ------------------------------------------------------------------ */

function SlideRow({ item, index }: { item: AiRunState["outline"][number]; index: number }) {
  const icon =
    item.state === "done" ? (
      <CheckCircle2 size={13} style={{ color: "var(--ss-ok, #6bcb77)", flexShrink: 0 }} />
    ) : item.state === "failed" ? (
      <AlertTriangle size={13} style={{ color: "var(--ss-warn, #ffc77a)", flexShrink: 0 }} />
    ) : (
      <span
        style={{
          width: 13,
          height: 13,
          borderRadius: "50%",
          border: "1.5px solid var(--ss-line)",
          flexShrink: 0,
          display: "inline-block",
        }}
      />
    );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        padding: "5px 0",
        borderBottom: "1px solid var(--ss-line, rgba(128,128,128,.1))",
        fontSize: 12,
        color: item.state === "failed" ? "var(--ss-warn, #ffc77a)" : "var(--ss-ink2, #c9c6dd)",
      }}
    >
      {icon}
      <span style={{ flex: 1, lineHeight: 1.4 }}>
        <span style={{ color: "var(--ss-mut)", marginRight: 4 }}>{index + 1}.</span>
        {item.title}
        {item.state === "failed" && item.error && (
          <span style={{ display: "block", fontSize: 10, color: "var(--ss-mut)", marginTop: 2, fontStyle: "italic" }}>
            {item.error.slice(0, 120)}
          </span>
        )}
      </span>
      <span
        style={{
          font: "500 10px var(--ss-fm, monospace)",
          color: "var(--ss-mut)",
        }}
      >
        {item.layout}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* main dialog                                                         */
/* ------------------------------------------------------------------ */

export function AiDeckDialog({
  open,
  onClose,
  deckId,
  deck,
  themeCss,
  existingRun,
  onWriteFile,
  onDeckChanged,
  onSnapshotCreated,
}: AiDeckDialogProps) {
  /* ---------- key ---------- */
  const [key, setKey] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);

  /* ---------- prompt step ---------- */
  const [prompt, setPrompt] = React.useState("");
  const [count, setCount] = React.useState(OUTLINE_DEFAULT);
  const [style, setStyle] = React.useState("");
  const [withTheme, setWithTheme] = React.useState(false);
  const [sourceText, setSourceText] = React.useState("");

  /* ---------- outline step ---------- */
  const [outline, setOutline] = React.useState<OutlineItem[]>([]);
  const [deckTitle, setDeckTitle] = React.useState(deck?.title ?? "Untitled deck");

  /* ---------- running step ---------- */
  const [runState, setRunState] = React.useState<AiRunState | null>(null);
  const [progress, setProgress] = React.useState<DeckRunProgress | null>(null);
  const [statusLine, setStatusLine] = React.useState("");

  /* ---------- general UI ---------- */
  const [step, setStep] = React.useState<Step>("prompt");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const promptRef = React.useRef<HTMLTextAreaElement | null>(null);

  /* reset on open */
  React.useEffect(() => {
    if (!open) return;
    const k = getAiKey();
    setKey(k);
    setShowKey(!k);
    setError(null);
    // if there's a resumable run, jump straight to the summary/running view
    if (isResumable(existingRun)) {
      setRunState(existingRun!);
      setStep("summary");
    } else {
      setStep("prompt");
      setPrompt("");
      setCount(OUTLINE_DEFAULT);
      setStyle("");
      setWithTheme(false);
      setSourceText("");
      setDeckTitle(deck?.title ?? "Untitled deck");
    }
    requestAnimationFrame(() => promptRef.current?.focus());
  }, [open]);

  /* ------------------------------------------------------------------ */
  /* outline call                                                        */
  /* ------------------------------------------------------------------ */
  const generateOutline = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    setAiKey(key);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      setStatusLine("Asking the model for an outline…");
      const r = await requestOutline(
        { prompt: prompt.trim(), title: deck?.title, count: clampOutlineCount(count), style: style.trim() || undefined, source: sourceText.trim() || undefined },
        { onStatus: setStatusLine, signal: ac.signal },
      );
      setOutline(r.outline);
      setDeckTitle(r.title || deck?.title || "Untitled deck");
      setStep("outline");
    } catch (e) {
      setError((e as Error).message || "The outline request failed.");
    } finally {
      abortRef.current = null;
      setBusy(false);
      setStatusLine("");
    }
  };

  /* ------------------------------------------------------------------ */
  /* build DeckRunIo and start / resume the run                         */
  /* ------------------------------------------------------------------ */
  const startRun = async (plan: DeckRunPlan) => {
    const state = newRunState(plan);
    await doRun(state);
  };

  const resumeRun = async (state: AiRunState) => {
    await doRun(state);
  };

  const doRun = async (state: AiRunState) => {
    setBusy(true);
    setError(null);
    setAiKey(key);
    setRunState({ ...state });
    setStep("running");

    const ac = new AbortController();
    abortRef.current = ac;

    const brief = buildBrief(deck, themeCss, style.trim() || undefined);

    const io: DeckRunIo = {
      runTask: async (task) => {
        const opts: AiTaskOptions = {
          deckId,
          kind: task.kind,
          path: task.path,
          mode: "generate",
          brief,
          instruction: task.instruction,
          layout: task.layout,
          snapshot: false, // deck runner takes one snapshot itself before the first slide
          onStatus: setStatusLine,
          signal: ac.signal,
        };
        const r = await runAiTask(opts);
        return { code: r.code, attempts: r.attempts, usage: r.usage, provider: r.provider };
      },
      snapshot: async (tag) => {
        const name = await api.snapshot(deckId, tag);
        onSnapshotCreated();
        return name;
      },
      addSlide: async ({ template, label }) => {
        const newDeck = await api.addSlide(deckId, { template, label });
        onDeckChanged(newDeck);
        const ids = new Set(deck?.slides.map((s) => s.id) ?? []);
        const added = newDeck.slides.find((s) => !ids.has(s.id));
        return added?.id ?? newDeck.slides[newDeck.slides.length - 1].id;
      },
      deleteSlide: async (id) => {
        const newDeck = await api.deleteSlide(deckId, id);
        onDeckChanged(newDeck);
      },
      writeFile: async (path, code, slideId) => {
        onWriteFile(path, code, slideId);
      },
      saveState: async (s) => {
        const newDeck = await api.patchDeck(deckId, { ai: s });
        onDeckChanged(newDeck);
        if (s) setRunState({ ...s });
      },
    };

    try {
      const result = await runDeck(
        state,
        io,
        {
          deckTitle: deck?.title ?? "Untitled deck",
          onProgress: (p) => {
            setProgress({ ...p });
            setRunState((prev) => (prev ? { ...prev } : prev));
          },
          onStatus: setStatusLine,
        },
      );
      setRunState({ ...result });
      setStep("summary");
    } catch (e) {
      const msg = (e as Error).message || "Deck run failed.";
      setError(msg);
      setStep("summary");
    } finally {
      abortRef.current = null;
      setBusy(false);
      setStatusLine("");
    }
  };

  /* ------------------------------------------------------------------ */
  /* stop                                                                */
  /* ------------------------------------------------------------------ */
  const stop = () => {
    abortRef.current?.abort();
  };

  /* ------------------------------------------------------------------ */
  /* close guard                                                        */
  /* ------------------------------------------------------------------ */
  const close = () => {
    if (busy) {
      if (window.confirm("Stop the generation and close?")) {
        stop();
        onClose();
      }
      return;
    }
    onClose();
  };

  /* ------------------------------------------------------------------ */
  /* outline helpers                                                     */
  /* ------------------------------------------------------------------ */
  const updateItem = (i: number, patch: Partial<OutlineItem>) => {
    setOutline((prev) => prev.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
  };
  const moveItem = (i: number, delta: -1 | 1) => {
    setOutline((prev) => {
      const next = [...prev];
      const j = i + delta;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  /* ------------------------------------------------------------------ */
  /* render                                                              */
  /* ------------------------------------------------------------------ */
  const summary = runState ? runSummary(runState) : null;
  const est = outline.length ? estimateMinutes(outline.length, withTheme) : null;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        onOpenAutoFocus={(e) => e.preventDefault()}
        style={{
          background: "var(--ss-pop, #171522)",
          borderColor: "var(--ss-line, rgba(128,128,128,.25))",
          color: "var(--ss-ink, #f2f0fa)",
          borderRadius: 16,
          maxWidth: step === "outline" ? 620 : 520,
          gap: 14,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* title row */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
          <DialogTitle
            style={{
              color: "var(--ss-ink, #f2f0fa)",
              font: "italic 600 18px var(--ss-fbrand, Georgia, serif)",
              flex: 1,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Sparkles size={16} style={{ color: "var(--ss-acc)" }} />
            {step === "prompt" && "Generate a deck with AI"}
            {step === "outline" && "Review the outline"}
            {step === "running" && "Generating…"}
            {step === "summary" && (runState?.status === "done" ? "Generation complete" : runState?.status === "paused" ? "Generation paused" : "Generation complete")}
          </DialogTitle>
          <button
            type="button"
            aria-label={busy ? "Cancel" : "Close"}
            onClick={close}
            style={{
              appearance: "none",
              background: "transparent",
              border: 0,
              cursor: "pointer",
              color: "var(--ss-mut, #9894b0)",
              padding: 4,
              borderRadius: 6,
              display: "inline-flex",
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* body */}
        <div
          style={{
            font: "400 13px/1.65 var(--ss-fb, -apple-system, 'Segoe UI', sans-serif)",
            color: "var(--ss-ink2, #c9c6dd)",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            overflowY: "auto",
            flex: 1,
            minHeight: 0,
          }}
        >
          {/* ---------------------------------------------------------- */}
          {/* STEP 1: PROMPT                                              */}
          {/* ---------------------------------------------------------- */}
          {step === "prompt" && (
            <>
              <div style={{ display: "grid", gap: 6 }}>
                <label className="ss-label" htmlFor="ai-deck-prompt">What is this deck about?</label>
                <textarea
                  id="ai-deck-prompt"
                  ref={promptRef}
                  className="ss-input"
                  rows={4}
                  value={prompt}
                  disabled={busy}
                  placeholder="e.g. A 10-minute pitch for a new analytics SaaS tool aimed at growth teams. Cover the problem, our solution, demo, pricing and next steps."
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      void generateOutline();
                    }
                  }}
                  style={{ width: "100%", resize: "vertical", minHeight: 84 }}
                />
              </div>

              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div style={{ display: "grid", gap: 4, flex: 1 }}>
                  <label className="ss-label" htmlFor="ai-deck-count">Slides ({OUTLINE_MIN}–{OUTLINE_MAX})</label>
                  <input
                    id="ai-deck-count"
                    className="ss-input"
                    type="number"
                    min={OUTLINE_MIN}
                    max={OUTLINE_MAX}
                    value={count}
                    disabled={busy}
                    onChange={(e) => setCount(clampOutlineCount(parseInt(e.target.value, 10)))}
                    style={{ width: "100%" }}
                  />
                </div>
                <div style={{ display: "grid", gap: 4, flex: 2 }}>
                  <label className="ss-label" htmlFor="ai-deck-style">Style note (optional)</label>
                  <input
                    id="ai-deck-style"
                    className="ss-input"
                    value={style}
                    disabled={busy}
                    placeholder="e.g. minimal, lots of air, warm colours"
                    onChange={(e) => setStyle(e.target.value)}
                    style={{ width: "100%" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <label className="ss-label" htmlFor="ai-deck-source">
                  Source text (optional — paste a document, transcript, notes…)
                </label>
                <textarea
                  id="ai-deck-source"
                  className="ss-input"
                  rows={3}
                  value={sourceText}
                  disabled={busy}
                  placeholder="The model will use this as the authoritative source and stay within it."
                  onChange={(e) => setSourceText(e.target.value)}
                  style={{ width: "100%", resize: "vertical", minHeight: 60 }}
                />
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  cursor: "pointer",
                  userSelect: "none",
                  font: "400 12px var(--ss-fb)",
                  color: "var(--ss-mut)",
                }}
              >
                <input
                  type="checkbox"
                  checked={withTheme}
                  disabled={busy}
                  onChange={(e) => setWithTheme(e.target.checked)}
                  style={{ accentColor: "var(--ss-acc)", width: 14, height: 14 }}
                />
                Also generate theme.css from scratch
              </label>

              <AiKeyField
                value={key}
                onChange={setKey}
                disabled={busy}
                open={showKey}
                onToggle={() => setShowKey((v) => !v)}
              />
            </>
          )}

          {/* ---------------------------------------------------------- */}
          {/* STEP 2: OUTLINE                                             */}
          {/* ---------------------------------------------------------- */}
          {step === "outline" && (
            <>
              <div style={{ display: "grid", gap: 6 }}>
                <label className="ss-label" htmlFor="ai-deck-title">Deck title</label>
                <input
                  id="ai-deck-title"
                  className="ss-input"
                  value={deckTitle}
                  onChange={(e) => setDeckTitle(e.target.value)}
                  style={{ width: "100%" }}
                />
              </div>
              <div style={{ display: "grid", gap: 5 }}>
                <span className="ss-label">
                  {outline.length} slides
                  {est !== null && (
                    <span style={{ color: "var(--ss-mut)", fontWeight: 400, marginLeft: 8 }}>
                      · about {est} min on the free tier
                    </span>
                  )}
                </span>
                {outline.map((item, i) => (
                  <OutlineRow
                    key={i}
                    item={item}
                    index={i}
                    total={outline.length}
                    onChange={(patch) => updateItem(i, patch)}
                    onMove={(delta) => moveItem(i, delta)}
                  />
                ))}
              </div>
              <p style={{ font: "400 11px/1.5 var(--ss-fb)", color: "var(--ss-mut)", margin: 0 }}>
                Edit titles, layouts and key points above before generating. Reordering or changing layouts here is free — the model call comes next.
              </p>
            </>
          )}

          {/* ---------------------------------------------------------- */}
          {/* STEP 3: RUNNING                                             */}
          {/* ---------------------------------------------------------- */}
          {step === "running" && runState && (
            <>
              {/* progress bar */}
              {(() => {
                const total = runState.outline.length;
                const s = runSummary(runState);
                const pct = total ? ((s.done + s.failed) / total) * 100 : 0;
                return (
                  <div style={{ display: "grid", gap: 4 }}>
                    <div
                      style={{
                        height: 6,
                        borderRadius: 3,
                        background: "var(--ss-card, rgba(255,255,255,.08))",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${pct}%`,
                          background: "var(--ss-acc, #9b8fff)",
                          transition: "width .4s ease",
                          borderRadius: 3,
                        }}
                      />
                    </div>
                    <span style={{ font: "400 11px var(--ss-fb)", color: "var(--ss-mut)" }}>
                      {s.done + s.failed} / {total} slides
                      {s.failed > 0 && (
                        <span style={{ color: "var(--ss-warn, #ffc77a)", marginLeft: 8 }}>
                          {s.failed} failed
                        </span>
                      )}
                    </span>
                  </div>
                );
              })()}

              {statusLine && (
                <div
                  style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--ss-mut)", fontSize: 12 }}
                  aria-live="polite"
                >
                  <Loader2 size={13} style={{ animation: "ss-spin 1s linear infinite", flexShrink: 0 }} />
                  {statusLine}
                </div>
              )}

              <div style={{ display: "grid", gap: 2, maxHeight: 280, overflowY: "auto" }}>
                {runState.outline.map((item, i) => (
                  <SlideRow key={i} item={item} index={i} />
                ))}
              </div>
            </>
          )}

          {/* ---------------------------------------------------------- */}
          {/* STEP 4: SUMMARY                                             */}
          {/* ---------------------------------------------------------- */}
          {step === "summary" && runState && (
            <>
              {(() => {
                const s = runSummary(runState);
                return (
                  <div style={{ display: "grid", gap: 10 }}>
                    {runState.status === "done" ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, color: s.failed ? "var(--ss-warn, #ffc77a)" : "var(--ss-ok, #6bcb77)", font: "600 13px var(--ss-fb)" }}>
                        {s.failed ? <AlertTriangle size={15} /> : <Check size={15} />}
                        {s.failed
                          ? `${s.done} of ${s.total} slides generated — ${s.failed} need attention`
                          : `All ${s.total} slides generated`}
                      </div>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--ss-mut)", font: "600 13px var(--ss-fb)" }}>
                        <Pause size={14} />
                        {runState.pausedReason === "daily-limit"
                          ? `Paused — daily free-tier limit reached. ${s.done} of ${s.total} done.`
                          : `Stopped at slide ${runState.next + 1} of ${s.total}. ${s.done} done, ${s.pending} remaining.`}
                      </div>
                    )}

                    <div style={{ display: "grid", gap: 2, maxHeight: 260, overflowY: "auto" }}>
                      {runState.outline.map((item, i) => (
                        <SlideRow key={i} item={item} index={i} />
                      ))}
                    </div>

                    {runState.usage.totalTokens > 0 && (
                      <span style={{ font: "400 11px var(--ss-fb)", color: "var(--ss-mut)" }}>
                        {runState.usage.totalTokens.toLocaleString()} tokens · {runState.provider}
                      </span>
                    )}
                  </div>
                );
              })()}
            </>
          )}

          {/* error */}
          {error && (
            <div
              role="alert"
              style={{
                font: "400 12px/1.5 var(--ss-fb)",
                color: "#ff9a8f",
                background: "rgba(196, 43, 28, .12)",
                border: "1px solid rgba(196, 43, 28, .3)",
                borderRadius: 10,
                padding: "8px 12px",
                whiteSpace: "pre-wrap",
                maxHeight: 120,
                overflow: "auto",
              }}
            >
              {error}
            </div>
          )}
        </div>

        {/* footer */}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center", flexShrink: 0 }}>
          {step === "prompt" && (
            <>
              <span style={{ flex: 1, color: "var(--ss-mut)", fontSize: 11 }}>
                A snapshot is taken before the first write.
              </span>
              <button type="button" className="ss-btn" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="ss-btn ss-btn-acc"
                disabled={busy || !prompt.trim()}
                onClick={() => void generateOutline()}
                title="Ctrl+Enter"
              >
                {busy ? (
                  <Loader2 size={13} style={{ animation: "ss-spin 1s linear infinite" }} />
                ) : (
                  <Sparkles size={13} />
                )}
                {busy ? "Thinking…" : "Build outline"}
              </button>
            </>
          )}

          {step === "outline" && (
            <>
              <button
                type="button"
                className="ss-btn"
                onClick={() => setStep("prompt")}
                style={{ marginRight: "auto" }}
              >
                ← Back
              </button>
              <button type="button" className="ss-btn" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="ss-btn ss-btn-acc"
                disabled={outline.length === 0}
                onClick={() => {
                  const currentSlides = deck?.slides ?? [];
                  void startRun({
                    prompt: prompt.trim(),
                    style: style.trim() || undefined,
                    theme: withTheme,
                    replace: currentSlides.map((s) => s.id),
                    outline,
                    provider: "groq",
                  });
                }}
              >
                <Play size={13} /> Generate deck
              </button>
            </>
          )}

          {step === "running" && (
            <>
              <span style={{ flex: 1, color: "var(--ss-mut)", fontSize: 11 }}>
                Slides appear in the filmstrip as they finish.
              </span>
              <button type="button" className="ss-btn" onClick={stop} disabled={!busy}>
                <Pause size={13} /> Stop
              </button>
            </>
          )}

          {step === "summary" && (
            <>
              {isResumable(runState) && (
                <button
                  type="button"
                  className="ss-btn ss-btn-acc"
                  style={{ marginRight: "auto" }}
                  disabled={busy}
                  onClick={() => {
                    if (runState) void resumeRun(runState);
                  }}
                >
                  <RotateCcw size={13} /> Resume
                </button>
              )}
              <button type="button" className="ss-btn" onClick={close}>
                Close
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
