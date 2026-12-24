/**
 * Plumbing only worktree sessions need: label sanitizing, `git worktree` parsing, locking, the
 * per-worktree account file, the launch line, and the rollback of a start that failed halfway.
 * The verbs that use it are in `worktree.ts`; what the harness needs before a launch is the
 * harness's (`prepareWorktree`).
 */
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { type Accounts, accountEnv, envWords } from "./accounts.ts";
import { type Config } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import type { Harness } from "./harness/index.ts";
import type { Context } from "./primary.ts";

/**
 * The account a worktree's session runs on, so a `resume --all` after a reboot brings each one back
 * where it was. Written only when there is an account map.
 *
 * In the worktree's own git dir (`git rev-parse --git-path`, for a linked worktree
 * `.git/worktrees/<id>/`), NOT beside the brief in the worktree: many repos do not ignore the
 * harness's folder, so a file there is untracked work — a removal would keep every worktree for
 * it, and a session running `git add -A` would commit it. The git dir is never tracked, and git
 * removes it with the worktree.
 */
export const ACCOUNT_GIT_PATH = "sessions-account";
export const ACCOUNT_SOURCE = "the worktree's remembered account";

/**
 * The cap guards a free-typed label from turning into a sentence; no consumer imposes it — git and
 * tmux take far longer names. It was 48 until a PR head branch lost a word to it.
 */
export const LABEL_MAX = 80;

/**
 * Reduce a label to the character set git branches and tmux session names share. Case is
 * preserved — a ticket id is `PROJ-210`, not `proj-210`. Whitespace, newlines included,
 * becomes a dash first, so a label can never yield a multiline name that tmux rejects.
 *
 * `max` of 0 disables the cap, for a name a person already chose (a PR's head branch). Truncation
 * backs up to the last `-` rather than cutting mid-word, so an over-long label degrades to a
 * shorter whole name instead of a torn one.
 */
export function sanitizeLabel({ text, max = LABEL_MAX }: { text: string; max?: number }): string {
  let label = text
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (max > 0 && label.length > max) label = label.slice(0, max).replace(/-[^-]*$/, "");
  return label.replace(/-+$/, "");
}

/** The timestamp a label falls back to, `YYYYMMDD-HHMMSS` in local time. */
export function timestampLabel(date: Date): string {
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}-${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())}`;
}

// ── git worktrees ───────────────────────────────────────────────────────────

export interface Worktree {
  path: string;
  /** Empty when the worktree is detached. */
  branch: string;
  head: string;
}

/** A path with symlinks resolved when it exists, as typed otherwise — for comparing, not showing. */
export function resolvedPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The LINKED worktrees of a repo. The main checkout is excluded on purpose: it is a primary
 * session's business, and every guarantee a worktree verb makes rests on it only ever touching
 * linked worktrees and `wts-` sessions. Git always lists the main worktree first.
 */
export function worktreesOf({ exec, repo }: { exec: Exec; repo: string }): Worktree[] {
  const out =
    output({ exec, command: "git", args: ["worktree", "list", "--porcelain"], cwd: repo }) ?? "";
  const all: Worktree[] = [];
  let current: Worktree | undefined;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice(9), branch: "", head: "" };
      all.push(current);
    } else if (current && line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (current && line.startsWith("branch "))
      current.branch = line.slice(7).replace(/^refs\/heads\//, "");
  }
  const main = resolvedPath(repo);
  return all.slice(1).filter((worktree) => resolvedPath(worktree.path) !== main);
}

/** The main checkout a worktree (or any directory inside a repo) belongs to. */
export function repoOfWorktree({ exec, dir }: { exec: Exec; dir: string }): string | undefined {
  const common = output({
    exec,
    command: "git",
    args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    cwd: dir,
  })?.trim();
  if (!common) return undefined;
  return common.replace(/\/\.git\/?$/, "");
}

/** A branch already pointing at this worktree's HEAD — the shape a cleared Desktop pane leaves. */
export function branchPointingAt({ exec, dir }: { exec: Exec; dir: string }): string {
  const out =
    output({
      exec,
      command: "git",
      args: ["for-each-ref", "--format=%(refname:short)", "--points-at", "HEAD", "refs/heads"],
      cwd: dir,
    }) ?? "";
  return out.split("\n")[0] ?? "";
}

/** `git config --get`: the value, or undefined when unset (set-to-empty is the empty string). */
export function gitConfig({
  exec,
  dir,
  key,
}: {
  exec: Exec;
  dir: string;
  key: string;
}): string | undefined {
  const out = output({ exec, command: "git", args: ["config", "--get", key], cwd: dir });
  return out === undefined ? undefined : out.replace(/\n$/, "");
}

/**
 * The label a worktree resumes under: its BRANCH, minus the repo's `sessions.branchPrefix` and the
 * harness's own branch prefix (an older default, kept so those worktrees resume under their
 * label). The branch, not the directory, because a directory name is only as good as whatever
 * created it — a desktop app generates `awesome-matsumoto-fd81fb` — and the branch is the one name
 * a person chose on purpose; if it was renamed to its ticket mid-work, that ticket id is the right
 * name. The directory is a last resort, for a worktree with no branch at all.
 */
export function labelForWorktree({
  exec,
  harness,
  dir,
  branch,
}: {
  exec: Exec;
  harness: Harness;
  dir: string;
  branch: string;
}): string {
  if (!branch) return sanitizeLabel({ text: basename(dir) });
  const prefix = gitConfig({ exec, dir, key: "sessions.branchPrefix" });
  if (prefix) branch = branch.startsWith(prefix) ? branch.slice(prefix.length) : branch;
  const own = harness.branchPrefix;
  return sanitizeLabel({ text: own && branch.startsWith(own) ? branch.slice(own.length) : branch });
}

/**
 * Where `start` puts a branch's remote default: a freshly fetched `origin/<default>`, NOT the
 * current HEAD. A worktree session is usually independent work, and HEAD is often a half-finished
 * feature branch. The default branch comes from origin/HEAD rather than being assumed `main`.
 *
 * `GIT_TERMINAL_PROMPT=0` so a credential problem fails fast rather than hanging a launch meant to
 * run unattended; falling back to the local branch beats refusing to start. A dry run fetches
 * nothing — it names the ref it would use.
 */
export function resolveBase({
  context,
  repo,
  noFetch,
  dry,
}: {
  context: Context;
  repo: string;
  noFetch: boolean;
  dry: boolean;
}): string {
  const { exec, config, io } = context;
  const remote =
    output({
      exec,
      command: "git",
      args: ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
      cwd: repo,
    })?.trim() ?? "";
  const defaultBranch = remote.replace(/^origin\//, "") || "main";
  if (noFetch) return defaultBranch;
  if (dry) return `origin/${defaultBranch}`;
  const result = exec.run({
    command: "git",
    args: ["fetch", "--quiet", "origin", defaultBranch],
    cwd: repo,
    env: { ...config.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.code === 0) return `origin/${defaultBranch}`;
  io.err(`sessions: fetch failed; basing on local ${defaultBranch}\n`);
  return defaultBranch;
}

/**
 * A repo's name for session labels. `git config sessions.shortName` names one clone outright;
 * otherwise the first `sessions.stripPrefix` it starts with comes off — a multi-valued key, set
 * globally for prefixes every repo of an org shares (`git config --global --add
 * sessions.stripPrefix acme-`), since such a prefix is the least informative part of a label. A
 * name that is only the prefix stays whole. None is stripped unless one is set.
 */
export function repoShortName({ exec, repo }: { exec: Exec; repo: string }): string {
  const short = gitConfig({ exec, dir: repo, key: "sessions.shortName" });
  if (short) return short;
  const name = basename(repo);
  const prefixes = (
    output({
      exec,
      command: "git",
      args: ["config", "--get-all", "sessions.stripPrefix"],
      cwd: repo,
    }) ?? ""
  )
    .split("\n")
    .filter(Boolean);
  for (const prefix of prefixes)
    if (name.startsWith(prefix) && name.length > prefix.length) return name.slice(prefix.length);
  return name;
}

// ── locks ───────────────────────────────────────────────────────────────────

/**
 * Locks written by the harness's `lockReason` are never released by the harness, so every removal
 * path has to take the lock off first. `git worktree remove --force` does NOT override a lock (git wants
 * `--force` twice), and doubling it would also override the uncommitted-work refusal that a
 * removal's whole no-force discipline rests on — so unlock explicitly, keeping the two guards
 * independent. Tolerates "not locked".
 */
export function unlockWorktree({
  exec,
  main,
  worktree,
}: {
  exec: Exec;
  main: string;
  worktree: string;
}) {
  exec.run({ command: "git", args: ["worktree", "unlock", worktree], cwd: main });
}

/** Put the lock back on a worktree an unlock-then-remove did not actually remove. */
export function lockWorktree({
  exec,
  main,
  worktree,
  reason,
}: {
  exec: Exec;
  main: string;
  worktree: string;
  reason: string;
}) {
  exec.run({ command: "git", args: ["worktree", "lock", "--reason", reason, worktree], cwd: main });
}

/**
 * `git worktree remove` deletes the tracked files and the `.git` link, then still fails to rmdir
 * the directory whenever ignored state sits inside it — the harness writes its own folder there,
 * so this is the normal case. Clear that residue, but only for a path that still looks like ours
 * (under the harness's worktree root), and only once the `.git` link is gone (proof git no longer
 * owns it).
 */
export function pruneResidue({ context, dir }: { context: Context; dir: string }) {
  if (!existsSync(dir) || existsSync(join(dir, ".git"))) return;
  if (!dir.includes(`/${context.config.harness.worktreeRoot}/`)) {
    context.io.out(`     leftover dir ${dir} (unexpected shape, left alone)\n`);
    return;
  }
  rmSync(dir, { recursive: true, force: true });
  context.io.out(`     cleared leftover ${dir}\n`);
}

/**
 * Undo a worktree a start created seconds ago, so a failure between `git worktree add` and a
 * running session leaves no debris for the retry to collide with.
 *
 * `--force` and an unconditional `-D` are correct HERE and nowhere else: the worktree is seconds
 * old, so the only thing it can hold is what was just put there, and the branch has no commits of
 * its own. A removal of real work keeps its no-force discipline.
 */
export function rollbackStart({
  context,
  repo,
  worktree,
  branch,
}: {
  context: Context;
  repo: string;
  worktree: string;
  branch: string;
}) {
  const { exec } = context;
  // The worktree was created --lock, and a lock outranks --force, so without this the rollback
  // silently leaves behind the exact debris it exists to clear.
  unlockWorktree({ exec, main: repo, worktree });
  exec.run({ command: "git", args: ["worktree", "remove", "--force", worktree], cwd: repo });
  pruneResidue({ context, dir: worktree });
  if (branch) exec.run({ command: "git", args: ["branch", "-D", branch], cwd: repo });
}

// ── accounts, per worktree ──────────────────────────────────────────────────

const accountFile = ({ exec, worktree }: { exec: Exec; worktree: string }) =>
  output({
    exec,
    command: "git",
    args: ["rev-parse", "--path-format=absolute", "--git-path", ACCOUNT_GIT_PATH],
    cwd: worktree,
  })?.trim();

/** The account remembered in a worktree, or "". */
export function worktreeAccount({ exec, worktree }: { exec: Exec; worktree: string }): string {
  const file = accountFile({ exec, worktree });
  if (!file) return "";
  try {
    return (readFileSync(file, "utf8").split("\n")[0] ?? "").replace(/\s+/g, "");
  } catch {
    return "";
  }
}

/**
 * Tolerates failure: a session that is up but whose account could not be written down comes back
 * on the repo default after a reboot, which beats failing a launch that already succeeded.
 */
export function rememberAccount({
  context,
  worktree,
  account,
}: {
  context: Context;
  worktree: string;
  account: string;
}) {
  if (context.accounts.implicit) return;
  const file = accountFile({ exec: context.exec, worktree });
  try {
    if (!file) throw new Error("no git dir");
    writeFileSync(file, `${account}\n`);
  } catch {
    context.io.err(`sessions: could not record account ${account} for ${worktree}\n`);
  }
}

// ── launch ──────────────────────────────────────────────────────────────────

/** The argv for a worktree launch: the account's `env` words, absent with no map, then the harness's line. */
export function worktreeLaunch({
  config,
  accounts,
  account,
  name,
  ...options
}: {
  config: Config;
  accounts: Accounts;
  account: string;
  name: string;
  continueConversation: boolean;
  extra: string[];
  prompt?: string;
}): string[] {
  return [
    ...envWords(accountEnv({ accounts, name: account, harness: config.harness })),
    ...config.harness.launchArgv({ name, ...options }),
  ];
}
