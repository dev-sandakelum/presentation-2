import { execFile } from "node:child_process";
import path from "node:path";
import { deckRoot } from "./store";
import type { GitErrorCode, GitFileChange, GitPublishResult, GitRemote, GitStatus } from "./git-types";

/**
 * Git for SERVER decks (local runs): the deck folder is a real directory on
 * this machine, so `git` runs here, in that folder, with a fixed argv (no
 * shell). Browser decks have no file system and desktop decks belong to the
 * Java app — for those the client never calls this.
 *
 * Scope rule: only the DECK FOLDER is staged (`git add -A -- .` with the deck
 * folder as cwd), so a deck that lives inside a bigger repository never
 * sweeps unrelated changes into its commit. Anything the user had already
 * staged by hand is committed too — git has no way to exclude it.
 *
 * Nothing here can prompt: terminal prompts and the Windows credential
 * manager UI are disabled, so a missing login fails fast with a clear AUTH
 * error instead of hanging the request.
 */

const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "Never",
  GIT_OPTIONAL_LOCKS: "0",
  LC_ALL: "C",
};

class GitExecError extends Error {
  constructor(
    public readonly args: string[],
    public readonly code: number | string | null,
    public readonly stderr: string,
    public readonly timedOut: boolean,
  ) {
    super(stderr.trim() || `git ${args[0]} failed (${code})`);
  }
}

function git(cwd: string, args: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { cwd, env: GIT_ENV, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const e = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
          const timedOut = Boolean(e.killed || e.signal === "SIGTERM");
          reject(new GitExecError(args, e.code ?? null, String(stderr), timedOut));
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

/** stdout or null when the command fails (for optional probes) */
async function gitOrNull(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await git(cwd, args);
  } catch {
    return null;
  }
}

function isGitMissing(e: unknown): boolean {
  return e instanceof GitExecError && e.code === "ENOENT";
}

/* ---------------- parsing helpers ---------------- */

function parseRemote(name: string, url: string): GitRemote {
  let host: string | null = null;
  let slug: string | null = null;
  const trimmed = url.trim();
  // scp-like: git@github.com:owner/repo.git
  const scp = trimmed.match(/^[\w.-]+@([\w.-]+):(.+)$/);
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || /^file:/i.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\\\")) {
    // a local folder / bundle (C:\…, /srv/…, file://…) — no host, show the folder name
    slug = trimmed.replace(/^file:\/\/+/i, "").split(/[\\/]/).filter(Boolean).pop() ?? null;
  } else if (scp) {
    host = scp[1].toLowerCase();
    slug = scp[2];
  } else {
    try {
      const u = new URL(trimmed);
      host = u.hostname.toLowerCase();
      slug = u.pathname.replace(/^\/+/, "");
    } catch {
      /* file paths, bundles… */
    }
  }
  if (slug) slug = slug.replace(/\.git$/i, "").replace(/\/+$/, "");
  return { name, url: trimmed, host, slug: slug || null, github: host === "github.com" || Boolean(host?.endsWith(".github.com")) };
}

/** porcelain v1 -z output → deck-relative changes */
function parsePorcelain(raw: string, subdir: string): GitFileChange[] {
  const out: GitFileChange[] = [];
  const parts = raw.split("\0");
  const prefix = subdir ? `${subdir}/` : "";
  const rel = (p: string) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p);
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const p = entry.slice(3);
    if (x === "R" || x === "C") i++; // the next NUL-separated token is the original path
    let status: GitFileChange["status"];
    if (x === "?" && y === "?") status = "?";
    else if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) status = "U";
    else if (x === "R" || x === "C") status = "R";
    else if (x === "A" || y === "A") status = "A";
    else if (x === "D" || y === "D") status = "D";
    else if (x === "T" || y === "T") status = "T";
    else status = "M";
    out.push({ path: rel(p), status });
  }
  return out;
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/* ---------------- status ---------------- */

export async function gitStatus(deckId: string): Promise<GitStatus> {
  const cwd = deckRoot(deckId);
  let top: string;
  try {
    top = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch (e) {
    if (isGitMissing(e)) return { repo: false, reason: "git-missing", at: new Date().toISOString() };
    return { repo: false, reason: "not-a-repo", at: new Date().toISOString() };
  }
  const subdir = toPosix(path.relative(path.resolve(top), path.resolve(cwd))).replace(/^\.$/, "");
  // a deck folder the repository IGNORES is not connected to git (e.g. a
  // decks/ scratch folder inside an app checkout) — nothing could ever be
  // committed from it, so there is nothing to offer
  if (subdir) {
    try {
      await git(cwd, ["check-ignore", "-q", "--", "."]);
      return { repo: false, reason: "ignored", at: new Date().toISOString() };
    } catch (e) {
      if (!(e instanceof GitExecError && e.code === 1)) return { repo: false, reason: "error", at: new Date().toISOString() };
    }
  }

  const [branchRaw, remotesRaw, upstreamRaw, porcelain, logRaw] = await Promise.all([
    gitOrNull(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]),
    gitOrNull(cwd, ["remote"]),
    gitOrNull(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
    git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."]),
    gitOrNull(cwd, ["log", "-1", "--format=%h%x1f%s%x1f%cI"]),
  ]);

  const branch = branchRaw?.trim() || null;
  const detached = branch === null && Boolean(await gitOrNull(cwd, ["rev-parse", "--verify", "-q", "HEAD"]));

  let remote: GitRemote | null = null;
  const remoteNames = (remotesRaw ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (remoteNames.length) {
    const name = remoteNames.includes("origin") ? "origin" : remoteNames[0];
    const url = await gitOrNull(cwd, ["remote", "get-url", name]);
    if (url) remote = parseRemote(name, url);
  }

  const upstream = upstreamRaw?.trim() || null;
  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const counts = await gitOrNull(cwd, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]);
    const m = counts?.trim().match(/^(\d+)\s+(\d+)$/);
    if (m) {
      behind = Number(m[1]);
      ahead = Number(m[2]);
    }
  } else if (logRaw) {
    // no upstream yet: every local commit is "ahead" of a remote that has nothing
    const n = await gitOrNull(cwd, ["rev-list", "--count", "HEAD"]);
    ahead = n ? Number(n.trim()) || 0 : 0;
  }

  let lastCommit: GitStatus["lastCommit"] = null;
  if (logRaw) {
    const [sha, subject, when] = logRaw.trim().split("\x1f");
    if (sha) lastCommit = { sha, subject: subject ?? "", when: when ?? "" };
  }

  return {
    repo: true,
    subdir,
    branch,
    detached,
    remote,
    upstream,
    ahead,
    behind,
    changes: parsePorcelain(porcelain, subdir),
    lastCommit,
    at: new Date().toISOString(),
  };
}

/* ---------------- commit + push ---------------- */

/** "chasse: update 2026-10-29 17:43:05" — local time, second precision */
export function commitMessageFor(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `chasse: update ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function classifyPushFailure(e: unknown): { code: GitErrorCode; message: string; detail: string } {
  const err = e instanceof GitExecError ? e : null;
  const text = (err?.stderr ?? (e as Error)?.message ?? String(e)).trim();
  const detail = text.split(/\r?\n/).slice(-12).join("\n");
  if (err?.timedOut) return { code: "TIMEOUT", message: "Git did not answer in time. Check the network connection and try again.", detail };
  if (/could not read (Username|Password)|Authentication failed|Permission denied \(publickey\)|403|terminal prompts disabled|Invalid username or (password|token)|HTTP Basic: Access denied|Repository not found/i.test(text)) {
    return { code: "AUTH", message: "The remote refused the credentials. Sign in to Git once in a terminal (credential manager, token or SSH key), then push again.", detail };
  }
  if (/\[rejected\]|non-fast-forward|fetch first|Updates were rejected|failed to push some refs/i.test(text)) {
    return { code: "REJECTED", message: "The remote has commits this folder does not have. Pull (or rebase) in a terminal, resolve anything that conflicts, then push again.", detail };
  }
  if (/Could not resolve host|unable to access|Connection (refused|timed out)|Network is unreachable|ssh: connect to host/i.test(text)) {
    return { code: "TIMEOUT", message: "The remote could not be reached. Check the network connection and the remote URL.", detail };
  }
  return { code: "GIT_ERROR", message: text.split(/\r?\n/)[0] || "git push failed", detail };
}

/**
 * Stage the deck folder, commit with a timestamped message, push to the
 * current branch's upstream (creating it on the remote when it has none).
 * Never throws for git outcomes — every case comes back as a result the UI
 * can explain; only programming errors escape.
 */
export async function gitPublish(deckId: string): Promise<GitPublishResult> {
  const cwd = deckRoot(deckId);
  const fail = (code: GitErrorCode, message: string, extra: Partial<GitPublishResult> = {}, detail?: string): GitPublishResult => ({
    ok: false,
    committed: false,
    pushed: false,
    ...extra,
    error: { code, message, detail },
  });

  const before = await gitStatus(deckId);
  if (!before.repo) {
    return before.reason === "git-missing"
      ? fail("GIT_MISSING", "git is not installed on this machine (or not on PATH).")
      : fail("NOT_A_REPO", "This deck folder is not inside a git repository.");
  }
  if (before.detached) return fail("DETACHED", "HEAD is detached — check out a branch in a terminal first.");
  const branch = before.branch;
  if (!branch) return fail("GIT_ERROR", "Could not determine the current branch.");

  // 1. stage ONLY the deck folder
  try {
    await git(cwd, ["add", "-A", "--", "."]);
  } catch (e) {
    return fail("GIT_ERROR", `git add failed: ${(e as Error).message}`);
  }

  // 2. anything staged? (exit 1 = differences)
  let staged = false;
  try {
    await git(cwd, ["diff", "--cached", "--quiet"]);
  } catch (e) {
    if (e instanceof GitExecError && e.code === 1) staged = true;
    else return fail("GIT_ERROR", `git diff failed: ${(e as Error).message}`);
  }
  if (!staged && before.ahead === 0 && before.upstream) {
    return fail("NOTHING_TO_PUBLISH", "Nothing to commit — the deck matches the last commit and the remote is up to date.", { status: before });
  }

  // 3. commit
  let committed = false;
  let sha: string | undefined;
  let message: string | undefined;
  if (staged) {
    message = commitMessageFor();
    try {
      await git(cwd, ["commit", "-m", message, "--", "."]);
      committed = true;
      sha = (await gitOrNull(cwd, ["rev-parse", "--short", "HEAD"]))?.trim();
    } catch (e) {
      const text = (e as Error).message;
      if (/Please tell me who you are|unable to auto-detect email|user\.(name|email)/i.test(text)) {
        return fail("GIT_ERROR", "Git needs an identity before it can commit. Run `git config --global user.name \"…\"` and `git config --global user.email \"…\"`, then try again.", {}, text);
      }
      return fail("GIT_ERROR", `git commit failed: ${text.split(/\r?\n/)[0]}`, {}, text);
    }
  } else if (!before.upstream && before.ahead === 0) {
    return fail("NOTHING_TO_PUBLISH", "Nothing to commit yet — make a change to the deck first.", { status: before });
  }

  const base = { committed, sha, message, branch };

  // 4. push
  if (!before.remote) {
    return fail(
      "NO_REMOTE",
      committed
        ? `Committed locally as ${sha}, but this repository has no remote to push to. Add one (git remote add origin <url>) and push again.`
        : "This repository has no remote to push to. Add one (git remote add origin <url>) first.",
      { ...base, status: await gitStatus(deckId) },
    );
  }
  const remoteName = before.remote.name;
  try {
    if (before.upstream) await git(cwd, ["push", "--porcelain", remoteName], 90_000);
    else await git(cwd, ["push", "--porcelain", "-u", remoteName, `HEAD:${branch}`], 90_000);
  } catch (e) {
    const c = classifyPushFailure(e);
    const prefix = committed ? `Committed locally as ${sha}. ` : "";
    return fail(c.code, prefix + c.message, { ...base, remote: remoteName, status: await gitStatus(deckId) }, c.detail);
  }

  return { ok: true, ...base, pushed: true, remote: remoteName, status: await gitStatus(deckId) };
}
