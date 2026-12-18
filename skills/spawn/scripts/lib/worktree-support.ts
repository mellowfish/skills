/**
 * Plumbing only worktree sessions need: label sanitizing, `git worktree` parsing, locking, the
 * per-worktree account file, the launch line, and the rollback of a start that failed halfway.
 * The verbs that use it are in `worktree.ts`; what the harness needs before a launch is the
 * harness's (`prepareWorktree`).
 */
import fs from "node:fs";
import path from "node:path";
import { type Accounts, accountEnv, envWords } from "./accounts.ts";
import { type Config } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import type { Harness } from "./harness/index.ts";
import type { Ctx } from "./primary.ts";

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
export const ACCT_GITPATH = "sessions-account";
export const ACCT_SRC = "the worktree's remembered account";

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
export function sanitizeLabel(s: string, max = LABEL_MAX): string {
  let t = s
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (max > 0 && t.length > max) t = t.slice(0, max).replace(/-[^-]*$/, "");
  return t.replace(/-+$/, "");
}

/** The timestamp a label falls back to, `YYYYMMDD-HHMMSS` in local time. */
export function timestampLabel(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ── git worktrees ───────────────────────────────────────────────────────────

export interface Wt {
  path: string;
  /** Empty when the worktree is detached. */
  branch: string;
  head: string;
}

/** A path with symlinks resolved when it exists, as typed otherwise — for comparing, not showing. */
export function norm(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * The LINKED worktrees of a repo. The main checkout is excluded on purpose: it is a primary
 * session's business, and every guarantee a worktree verb makes rests on it only ever touching
 * linked worktrees and `wts-` sessions. Git always lists the main worktree first.
 */
export function worktreesOf(exec: Exec, repo: string): Wt[] {
  const out = output(exec, "git", ["worktree", "list", "--porcelain"], { cwd: repo }) ?? "";
  const all: Wt[] = [];
  let cur: Wt | undefined;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice(9), branch: "", head: "" };
      all.push(cur);
    } else if (cur && line.startsWith("HEAD ")) cur.head = line.slice(5);
    else if (cur && line.startsWith("branch "))
      cur.branch = line.slice(7).replace(/^refs\/heads\//, "");
  }
  const main = norm(repo);
  return all.slice(1).filter((w) => norm(w.path) !== main);
}

/** The main checkout a worktree (or any directory inside a repo) belongs to. */
export function repoOfWorktree(exec: Exec, dir: string): string | undefined {
  const common = output(exec, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: dir,
  })?.trim();
  if (!common) return undefined;
  return common.replace(/\/\.git\/?$/, "");
}

/** A branch already pointing at this worktree's HEAD — the shape a cleared Desktop pane leaves. */
export function branchPointingAt(exec: Exec, dir: string): string {
  const out =
    output(
      exec,
      "git",
      ["for-each-ref", "--format=%(refname:short)", "--points-at", "HEAD", "refs/heads"],
      { cwd: dir }
    ) ?? "";
  return out.split("\n")[0] ?? "";
}

/** `git config --get`: the value, or undefined when unset (set-to-empty is the empty string). */
export function gitConfig(exec: Exec, dir: string, key: string): string | undefined {
  const out = output(exec, "git", ["config", "--get", key], { cwd: dir });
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
export function labelForWorktree(
  exec: Exec,
  harness: Harness,
  dir: string,
  branch: string
): string {
  if (!branch) return sanitizeLabel(path.basename(dir));
  const pre = gitConfig(exec, dir, "sessions.branchPrefix");
  if (pre) branch = branch.startsWith(pre) ? branch.slice(pre.length) : branch;
  const own = harness.branchPrefix;
  return sanitizeLabel(own && branch.startsWith(own) ? branch.slice(own.length) : branch);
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
export function resolveBase(ctx: Ctx, repo: string, o: { noFetch: boolean; dry: boolean }): string {
  const { exec, cfg, io } = ctx;
  const remote =
    output(exec, "git", ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], {
      cwd: repo,
    })?.trim() ?? "";
  const def = remote.replace(/^origin\//, "") || "main";
  if (o.noFetch) return def;
  if (o.dry) return `origin/${def}`;
  const r = exec.run("git", ["fetch", "--quiet", "origin", def], {
    cwd: repo,
    env: { ...cfg.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (r.code === 0) return `origin/${def}`;
  io.err(`sessions: fetch failed; basing on local ${def}\n`);
  return def;
}

/**
 * A repo's name for session labels. `git config sessions.shortName` names one clone outright;
 * otherwise the first `sessions.stripPrefix` it starts with comes off — a multi-valued key, set
 * globally for prefixes every repo of an org shares (`git config --global --add
 * sessions.stripPrefix acme-`), since such a prefix is the least informative part of a label. A
 * name that is only the prefix stays whole. None is stripped unless one is set.
 */
export function repoShortName(exec: Exec, repo: string): string {
  const short = gitConfig(exec, repo, "sessions.shortName");
  if (short) return short;
  const name = path.basename(repo);
  const prefixes = (
    output(exec, "git", ["config", "--get-all", "sessions.stripPrefix"], { cwd: repo }) ?? ""
  )
    .split("\n")
    .filter(Boolean);
  for (const p of prefixes)
    if (name.startsWith(p) && name.length > p.length) return name.slice(p.length);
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
export function unlockWorktree(exec: Exec, main: string, wt: string) {
  exec.run("git", ["worktree", "unlock", wt], { cwd: main });
}

/** Put the lock back on a worktree an unlock-then-remove did not actually remove. */
export function lockWorktree(exec: Exec, main: string, wt: string, reason: string) {
  exec.run("git", ["worktree", "lock", "--reason", reason, wt], { cwd: main });
}

/**
 * `git worktree remove` deletes the tracked files and the `.git` link, then still fails to rmdir
 * the directory whenever ignored state sits inside it — the harness writes its own folder there,
 * so this is the normal case. Clear that residue, but only for a path that still looks like ours
 * (under the harness's worktree root), and only once the `.git` link is gone (proof git no longer
 * owns it).
 */
export function pruneResidue(ctx: Ctx, d: string) {
  if (!fs.existsSync(d) || fs.existsSync(path.join(d, ".git"))) return;
  if (!d.includes(`/${ctx.cfg.harness.worktreeRoot}/`)) {
    ctx.io.out(`     leftover dir ${d} (unexpected shape, left alone)\n`);
    return;
  }
  fs.rmSync(d, { recursive: true, force: true });
  ctx.io.out(`     cleared leftover ${d}\n`);
}

/**
 * Undo a worktree a start created seconds ago, so a failure between `git worktree add` and a
 * running session leaves no debris for the retry to collide with.
 *
 * `--force` and an unconditional `-D` are correct HERE and nowhere else: the worktree is seconds
 * old, so the only thing it can hold is what was just put there, and the branch has no commits of
 * its own. A removal of real work keeps its no-force discipline.
 */
export function rollbackStart(ctx: Ctx, repo: string, wt: string, branch: string) {
  const { exec } = ctx;
  // The worktree was created --lock, and a lock outranks --force, so without this the rollback
  // silently leaves behind the exact debris it exists to clear.
  unlockWorktree(exec, repo, wt);
  exec.run("git", ["worktree", "remove", "--force", wt], { cwd: repo });
  pruneResidue(ctx, wt);
  if (branch) exec.run("git", ["branch", "-D", branch], { cwd: repo });
}

// ── accounts, per worktree ──────────────────────────────────────────────────

const acctFile = (exec: Exec, wt: string) =>
  output(exec, "git", ["rev-parse", "--path-format=absolute", "--git-path", ACCT_GITPATH], {
    cwd: wt,
  })?.trim();

/** The account remembered in a worktree, or "". */
export function worktreeAccount(exec: Exec, wt: string): string {
  const f = acctFile(exec, wt);
  if (!f) return "";
  try {
    return (fs.readFileSync(f, "utf8").split("\n")[0] ?? "").replace(/\s+/g, "");
  } catch {
    return "";
  }
}

/**
 * Tolerates failure: a session that is up but whose account could not be written down comes back
 * on the repo default after a reboot, which beats failing a launch that already succeeded.
 */
export function rememberAccount(ctx: Ctx, wt: string, account: string) {
  if (ctx.accts.implicit) return;
  const f = acctFile(ctx.exec, wt);
  try {
    if (!f) throw new Error("no git dir");
    fs.writeFileSync(f, `${account}\n`);
  } catch {
    ctx.io.err(`sessions: could not record account ${account} for ${wt}\n`);
  }
}

// ── launch ──────────────────────────────────────────────────────────────────

/** The argv for a worktree launch: the account's `env` words, absent with no map, then the harness's line. */
export function wtLaunch(
  cfg: Config,
  accts: Accounts,
  account: string,
  name: string,
  o: { cont: boolean; extra: string[]; prompt?: string }
): string[] {
  return [
    ...envWords(accountEnv(accts, account, cfg.harness)),
    ...cfg.harness.launchArgv({ name, ...o }),
  ];
}
