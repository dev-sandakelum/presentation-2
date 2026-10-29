/**
 * Git integration — shared (isomorphic) types. The implementation that runs
 * `git` lives in `git.ts` (server only); the client talks to it through
 * `/api/decks/<id>/git` via `api.gitStatus` / `api.gitPublish`.
 */

/** one changed path inside the deck folder (porcelain XY code collapsed) */
export interface GitFileChange {
  /** deck-relative path */
  path: string;
  /** "M" modified · "A" added · "D" deleted · "R" renamed · "?" untracked · "U" conflict · "T" type change */
  status: "M" | "A" | "D" | "R" | "?" | "U" | "T";
}

export interface GitRemote {
  name: string;
  url: string;
  /** host of the remote URL (github.com, gitlab.com, …) or null when unparsable */
  host: string | null;
  /** owner/repo for the common hosts, for display */
  slug: string | null;
  github: boolean;
}

export interface GitStatus {
  /** the deck folder is inside a git work tree AND git is available */
  repo: boolean;
  /** why not, when repo is false */
  reason?: "not-a-repo" | "ignored" | "git-missing" | "store" | "error";
  /** deck folder relative to the repository root ("" = the deck IS the repo) */
  subdir?: string;
  branch?: string | null;
  detached?: boolean;
  remote?: GitRemote | null;
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  changes?: GitFileChange[];
  lastCommit?: { sha: string; subject: string; when: string } | null;
  /** ISO time the status was computed */
  at?: string;
}

export type GitErrorCode =
  | "NOT_A_REPO"
  | "GIT_MISSING"
  | "DETACHED"
  | "NOTHING_TO_PUBLISH"
  | "NO_REMOTE"
  | "AUTH"
  | "REJECTED"
  | "CONFLICT"
  | "TIMEOUT"
  | "GIT_ERROR";

export interface GitPublishResult {
  ok: boolean;
  /** a commit was created in this run */
  committed: boolean;
  sha?: string;
  message?: string;
  /** the push reached the remote */
  pushed: boolean;
  remote?: string;
  branch?: string;
  error?: { code: GitErrorCode; message: string; detail?: string };
  /** status after the run (when it could be read) */
  status?: GitStatus;
}
