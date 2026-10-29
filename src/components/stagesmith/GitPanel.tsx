"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, GitBranch, GitCommitHorizontal, RefreshCw, Upload } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/stagesmith/client";
import type { GitFileChange, GitPublishResult, GitStatus } from "@/lib/stagesmith/git-types";
import { useToast } from "@/hooks/use-toast";

/**
 * Toolbar git button + popover for the editor.
 *
 * Shown ONLY when the deck folder is inside a git repository on this machine
 * (server decks of a local run; browser and desktop decks never qualify —
 * `api.gitStatus` answers `{repo:false}` for them without a request). The
 * label follows the remote: "GitHub" for github.com, otherwise "Git".
 *
 * The popover shows branch, remote, ahead/behind, the changed files of the
 * deck folder and ONE action: "Commit & push" — pending edits are saved
 * first, the commit message is "chasse: update <date time>", then the branch
 * is pushed (creating its upstream when it has none). Every failure comes
 * back as a typed outcome with a next step: no remote, authentication,
 * rejected (remote ahead), nothing to publish, detached HEAD, timeout.
 */

const STATUS_LABEL: Record<GitFileChange["status"], string> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  "?": "untracked",
  U: "conflict",
  T: "type changed",
};

function shortWhen(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  return d.toLocaleDateString();
}

function previewMessage(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `chasse: update ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const GitPanel = memo(function GitPanel({
  deckId,
  version,
  flushSave,
}: {
  deckId: string;
  /** deck signature — a save moved it, so the status is refreshed */
  version: string;
  /** write pending editor buffers before committing */
  flushSave: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<GitPublishResult | null>(null);
  const [msgPreview, setMsgPreview] = useState(previewMessage);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const s = await api.gitStatus(deckId);
      if (aliveRef.current) setStatus(s);
    } catch {
      if (aliveRef.current) setStatus((prev) => prev ?? { repo: false, reason: "error" });
    } finally {
      if (aliveRef.current) setChecking(false);
    }
  }, [deckId]);

  // detect once on open, then after every save (debounced — saves come in bursts)
  useEffect(() => {
    const t = setTimeout(() => void refresh(), status ? 1200 : 0);
    return () => clearTimeout(t);
     
  }, [deckId, version]);

  // the popover shows live data: refresh when it opens, tick the message preview
  useEffect(() => {
    if (!open) return;
    void refresh();
    const t = setInterval(() => setMsgPreview(previewMessage()), 1000);
    return () => clearInterval(t);
  }, [open, refresh]);

  const publish = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      await flushSave();
      const r = await api.gitPublish(deckId);
      if (!aliveRef.current) return;
      setResult(r);
      if (r.status) setStatus(r.status);
      else void refresh();
      if (r.ok) {
        toast({ title: "Pushed to " + (r.remote ?? "remote"), description: `${r.sha ?? ""} ${r.message ?? ""}`.trim() });
      } else if (r.error) {
        toast({ title: r.committed ? "Committed, but not pushed" : "Nothing pushed", description: r.error.message, variant: r.error.code === "NOTHING_TO_PUBLISH" ? undefined : "destructive" });
      }
    } catch (e) {
      if (!aliveRef.current) return;
      const message = (e as Error).message || "Git request failed";
      setResult({ ok: false, committed: false, pushed: false, error: { code: "GIT_ERROR", message } });
      toast({ title: "Git request failed", description: message, variant: "destructive" });
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }, [busy, deckId, flushSave, refresh, toast]);

  const changes = useMemo(() => status?.changes ?? [], [status]);
  if (!status?.repo) return null; // no git connection for this project → no button

  const label = status.remote?.github ? "GitHub" : "Git";
  const pending = changes.length + (status.ahead ?? 0);
  const canPublish = !busy && !status.detached && (changes.length > 0 || (status.ahead ?? 0) > 0 || !status.upstream);
  const remoteText = status.remote ? status.remote.slug ?? status.remote.url : null;
  const shownChanges = changes.slice(0, 12);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={`ss-btn ss-git-btn ${pending ? "has-pending" : ""}`}
          title={`${label}: ${status.branch ?? "detached"}${status.remote ? ` → ${status.remote.name}` : " (no remote)"} — commit & push this deck`}
          aria-label={`${label} — ${pending ? `${pending} pending` : "up to date"}`}
        >
          <GitBranch size={15} />
          {label}
          {pending > 0 && <span className="ss-git-badge">{pending > 99 ? "99+" : pending}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="ss-git-pop" aria-busy={checking} data-checking={checking ? "1" : undefined}>
        <div className="ss-git-head">
          <span className="ss-label">Repository</span>
          <span className="ss-chip" title={status.detached ? "Detached HEAD" : `Branch ${status.branch}`}>
            <GitBranch size={11} /> {status.detached ? "detached" : status.branch}
          </span>
          <span style={{ flex: 1 }} />
          <button className="ss-btn ss-btn-icon" style={{ width: 26, height: 24 }} onClick={() => void refresh()} title="Refresh status" disabled={checking}>
            <RefreshCw size={12} className={checking ? "ss-spin" : undefined} />
          </button>
        </div>

        <div className="ss-git-remote" title={status.remote?.url ?? "No remote configured"}>
          {status.remote ? (
            <>
              <span className="ss-git-host">{status.remote.host ?? "remote"}</span>
              <span className="ss-git-slug">{remoteText}</span>
            </>
          ) : (
            <span className="ss-git-none">
              <AlertTriangle size={12} /> No remote configured — commits stay local
            </span>
          )}
        </div>

        <div className="ss-git-summary">
          <span className={changes.length ? "warn" : "ok"}>
            <GitCommitHorizontal size={12} /> {changes.length ? `${changes.length} changed file${changes.length > 1 ? "s" : ""}` : "Working tree clean"}
          </span>
          {status.upstream ? (
            <>
              <span className={status.ahead ? "warn" : ""} title={`Commits not yet on ${status.upstream}`}>
                <ArrowUpFromLine size={12} /> {status.ahead ?? 0} ahead
              </span>
              <span className={status.behind ? "err" : ""} title={`Commits on ${status.upstream} not pulled yet`}>
                <ArrowDownToLine size={12} /> {status.behind ?? 0} behind
              </span>
            </>
          ) : (
            <span title="This branch has no upstream yet — the first push creates it">no upstream</span>
          )}
        </div>

        {shownChanges.length > 0 && (
          <ul className="ss-git-files">
            {shownChanges.map((c) => (
              <li key={`${c.status}:${c.path}`} title={`${STATUS_LABEL[c.status]} — ${c.path}`}>
                <span className={`ss-git-st st-${c.status === "?" ? "u" : c.status.toLowerCase()}`}>{c.status}</span>
                <span className="ss-git-path">{c.path}</span>
              </li>
            ))}
            {changes.length > shownChanges.length && <li className="ss-git-more">+{changes.length - shownChanges.length} more</li>}
          </ul>
        )}

        {status.lastCommit && (
          <div className="ss-git-last" title={status.lastCommit.when}>
            Last commit <code>{status.lastCommit.sha}</code> · {status.lastCommit.subject || "(no subject)"} · {shortWhen(status.lastCommit.when)}
          </div>
        )}

        <div className="ss-git-action">
          <button className="ss-btn ss-btn-acc" onClick={() => void publish()} disabled={!canPublish} title={status.detached ? "Check out a branch first" : "Save, commit the deck folder and push"}>
            <Upload size={14} className={busy ? "ss-spin" : undefined} /> {busy ? "Pushing…" : status.remote ? "Commit & push" : "Commit"}
          </button>
          <span className="ss-git-msg" title="Commit message (unique per second)">
            {msgPreview}
          </span>
        </div>

        {status.detached && (
          <div className="ss-git-result err">
            <AlertTriangle size={12} /> HEAD is detached — check out a branch in a terminal before publishing.
          </div>
        )}
        {status.behind ? (
          <div className="ss-git-result warn">
            <AlertTriangle size={12} /> The remote is {status.behind} commit{status.behind > 1 ? "s" : ""} ahead of this folder. A push will be rejected until you pull.
          </div>
        ) : null}

        {result && (
          <div className={`ss-git-result ${result.ok ? "ok" : result.error?.code === "NOTHING_TO_PUBLISH" ? "" : "err"}`} role="status">
            {result.ok ? (
              <span>
                Pushed <code>{result.sha ?? "HEAD"}</code> to {result.remote}/{result.branch}
                {result.message ? <> — <em>{result.message}</em></> : null}
              </span>
            ) : (
              <>
                <span>{result.error?.message}</span>
                {result.error?.detail && (
                  <details>
                    <summary>git output</summary>
                    <pre>{result.error.detail}</pre>
                  </details>
                )}
              </>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
});
