/**
 * `reap`: the one verb that destroys work-holding state. It kills a worktree session, removes its
 * worktree and deletes its branch — each step behind its own guard, and each refusal reported
 * rather than overridden. Ported from `worktree-session.sh reap --worktrees`; `reap` without
 * `--worktrees` is `stop`.
 *
 * What it removes is the WORKTREE; a session is only something to clear out of it first. So a
 * worktree with no session — every one, after a reboot — is reaped directly: anything `resume`
 * could find is reapable. The one thing it will not do is pull a worktree out from under a session
 * it does not own (a desktop pane, a stranger's tmux session); that is refused, not killed.
 *
 * The guards, in the order they bite:
 *  - `killGate`: never a `busy` session or an unregistered one without --force (shared with stop).
 *  - The worktree is removed WITHOUT --force, so git refuses one holding uncommitted or untracked
 *    work. The lock comes off explicitly first, because a lock outranks a single --force and
 *    doubling it would also override that refusal; a worktree git then keeps is locked again.
 *  - A DETACHED worktree goes only when some ref holds its commit (`detachedHead`). Git does not
 *    refuse a clean one, and removing it drops the last thing naming commits made there.
 *  - The branch goes only once it is merged: the main checkout's HEAD holds every commit on it
 *    (`inHead`), a freshly fetched `origin/<default>` does (`onDefault`), or `mergedPrVerdict`
 *    shows a merged PR already holds its work. A pushed copy is not enough — it may since have
 *    been deleted or rewritten — so a pushed, unmerged branch stays. A `-review` branch always stays.
 *    --delete-branch is a person's word that an unmerged one may go; --keep-branch keeps any.
 *
 * A session reaping itself (`--self`) comes through here too, from outside itself: `self-reap.ts`.
 *
 * --force overrides the first guard only. Nothing here ever passes --force to git.
 */
import fs from "node:fs";
import path from "node:path";
import { SessionsError, WORKTREE_PREFIX } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import { branchAt, gitRepos } from "./folders.ts";
import type { Ctx } from "./primary.ts";
import { occupantAt } from "./registry.ts";
import { info, skip } from "./report.ts";
import { rosterForget, rosterKeepsOnlyWorktrees } from "./roster.ts";
import { hasSession, listSessions, panes, sessionPath } from "./tmux.ts";
import {
  gitConfig,
  labelForWorktree,
  lockWorktree,
  norm,
  pruneResidue,
  repoOfWorktree,
  unlockWorktree,
  worktreesOf,
} from "./worktree-support.ts";
import {
  killGate,
  killWorktreeSession,
  resolveWorktreeRepo,
  selectWorktrees,
  sessionsForLabels,
  worktreeNamed,
  wtSessFor,
} from "./worktree.ts";

const sub = (ctx: Ctx, s: string) => ctx.io.out(`     ${s}\n`);

const git = (exec: Exec, cwd: string, args: string[]) => exec.run("git", args, { cwd });

/** `origin/HEAD`'s branch, or `main` — the branch a merged PR landed on. */
function defaultBranch(exec: Exec, main: string): string {
  const remote =
    output(exec, "git", ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], {
      cwd: main,
    })?.trim() ?? "";
  return remote.replace(/^origin\//, "") || "main";
}

/**
 * Decide whether a branch that `git branch -d` refused is safe to `-D` because its PR merged.
 * Every GitHub merge method, "Rebase and merge" included, lands new shas, so `-d` refuses every
 * merged PR's branch; without this each one needed a hand-run diff and `-D`.
 *
 * Two gates, both required. A PR for this head must be MERGED. And either its merged head is
 * exactly the branch tip (nothing was committed after the merge), or the branch's content has
 * landed: over every path the branch touched since its merge base, it matches a freshly fetched
 * `origin/<default>`. The path-scoped diff is what lets a branch pass after main has moved on
 * elsewhere; a later edit to the same files on main fails it, which keeps the branch — the safe
 * direction to be wrong in.
 *
 * A branch under the repo's `sessions.branchPrefix`, or the harness's own branch prefix every
 * worktree branch carried under an older default, may have been pushed without it, so its PR's head is the bare name — that
 * is looked up too. Safety is unchanged; the tip and content gates still decide.
 *
 * It reads `origin/<default>` as `onDefault` just fetched it.
 *
 * Returns undefined when the branch may go, else the reason it stays.
 */
export function mergedPrVerdict(ctx: Ctx, main: string, br: string): string | undefined {
  const { exec, cfg } = ctx;
  const tip = output(exec, "git", ["rev-parse", "--verify", "-q", `refs/heads/${br}`], {
    cwd: main,
  })?.trim();
  if (!tip) return "branch not found";

  const heads = [br];
  const own = cfg.harness.branchPrefix;
  if (own && br.startsWith(own)) heads.push(br.slice(own.length));
  const pre = gitConfig(exec, main, "sessions.branchPrefix");
  if (pre && br.startsWith(pre)) heads.push(br.slice(pre.length));
  let merged: string[] = [];
  for (const head of [...new Set(heads)]) {
    const r = exec.run(
      "gh",
      [
        "pr",
        "list",
        "--head",
        head,
        "--state",
        "merged",
        "--json",
        "headRefOid",
        "--jq",
        ".[].headRefOid",
      ],
      { cwd: main }
    );
    if (r.code === 127) return "unmerged commits; gh unavailable to check for a merged PR";
    if (r.code !== 0) return "unmerged commits; gh pr list failed";
    merged = r.stdout.split("\n").filter(Boolean);
    if (merged.length) break;
  }
  if (!merged.length) return "unmerged commits, no merged PR";
  if (merged.includes(tip)) return undefined;

  // Fetched already: `onDefault` runs first on every path that reaches here.
  const def = defaultBranch(exec, main);
  const base = output(exec, "git", ["merge-base", `refs/heads/${br}`, `origin/${def}`], {
    cwd: main,
  })?.trim();
  if (!base) return `PR merged, but no merge base with origin/${def}`;
  const paths = (
    output(exec, "git", ["diff", "--name-only", base, `refs/heads/${br}`], { cwd: main }) ?? ""
  )
    .split("\n")
    .filter(Boolean);
  if (!paths.length) return undefined; // touched nothing, so nothing to lose
  const same = git(exec, main, [
    "diff",
    "--quiet",
    `refs/heads/${br}`,
    `origin/${def}`,
    "--",
    ...paths,
  ]);
  if (same.code === 0) return undefined;
  return `PR merged, but commits after the merge differ from origin/${def}`;
}

/**
 * Whether every commit on the branch is in the main checkout's HEAD. Asked directly rather than
 * through `git branch -d`, which checks a branch with an upstream against that upstream as last
 * fetched — a remote copy that may since have been deleted or rewritten, which would leave the
 * deleted branch's only commits unreachable. A branch is deleted only once it is merged.
 */
function inHead(exec: Exec, main: string, br: string): boolean {
  return git(exec, main, ["merge-base", "--is-ancestor", `refs/heads/${br}`, "HEAD"]).code === 0;
}

/**
 * `origin/<default>` when every commit on the branch is already there, else undefined. `-d` checks
 * against the main checkout's HEAD, which is often a stale local `main` or some other feature
 * branch, so a worktree branched off a fresh `origin/main` that never committed reads as unmerged.
 * A dry run fetches too: judged on a stale origin, it calls a branch that just merged unmerged.
 */
function onDefault(ctx: Ctx, main: string, br: string): string | undefined {
  const { exec } = ctx;
  const def = defaultBranch(exec, main);
  exec.run("git", ["fetch", "--quiet", "origin", def], {
    cwd: main,
    env: { ...ctx.cfg.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const r = git(exec, main, ["merge-base", "--is-ancestor", `refs/heads/${br}`, `origin/${def}`]);
  return r.code === 0 ? `origin/${def}` : undefined;
}

/** A branch reap has no business deleting, with the reason; undefined when it may try. */
export function branchKept(br: string): string | undefined {
  if (br.endsWith("-review")) return "review branches stay local";
  return undefined;
}

/** `branchAt` answers `HEAD` for a detached worktree and `?` for an unreadable one. */
export const noBranch = (br: string) => !br || br === "?" || br === "HEAD";

/** A detached worktree's commit and the ref that holds it, or why the worktree has to stay. */
export type DetachedHead = { at: string; by: string; kept?: undefined } | { kept: string };

/**
 * What a worktree with no branch (`noBranch`) has checked out. Any branch, tag or remote-tracking
 * ref containing the commit will do, since the question is only whether it can still be found.
 */
export function detachedHead(ctx: Ctx, wt: string, br: string): DetachedHead {
  const { exec } = ctx;
  const at =
    br === "HEAD"
      ? output(exec, "git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: wt })?.trim()
      : undefined;
  if (!at) return { kept: "git cannot say what it has checked out" };
  const by = output(
    exec,
    "git",
    [
      "for-each-ref",
      "--count=1",
      "--format=%(refname:short)",
      `--contains=${at}`,
      "refs/heads",
      "refs/tags",
      "refs/remotes",
    ],
    { cwd: wt }
  )?.trim();
  if (by) return { at, by };
  const sha = at.slice(0, 7);
  return {
    kept: `detached at ${sha}, on no branch — \`git -C ${wt} branch <name> ${sha}\` first, or its commits are lost`,
  };
}

const heldElsewhere = (h: { at: string; by: string }) =>
  `detached at ${h.at.slice(0, 7)}, which ${h.by} holds — no branch to delete`;

/** A kept worktree keeps its branch checked out, so the branch is never tried; say so. */
function keptWith(ctx: Ctx, br: string, dry: boolean) {
  if (!noBranch(br))
    sub(ctx, `${dry ? "would keep" : "KEPT"} branch ${br} (checked out in the kept worktree)`);
}

/** What a person chose for an unmerged branch; without a choice reap keeps it. */
export type BranchChoice = "delete" | "keep";

/** Whether a branch's work is already elsewhere, and what says so or why not. */
export type BranchVerdict = { merged: true; by: string } | { merged: false; why: string };

/** The one judgement of whether a branch is merged. */
export function branchVerdict(ctx: Ctx, main: string, br: string): BranchVerdict {
  if (inHead(ctx.exec, main, br))
    return { merged: true, by: "merged into the main checkout's HEAD" };
  const holder = onDefault(ctx, main, br);
  if (holder) return { merged: true, by: `${holder} holds every commit` };
  const why = mergedPrVerdict(ctx, main, br);
  if (why) return { merged: false, why };
  return { merged: true, by: "PR merged" };
}

/** The commit a local branch is on, or "". */
export const branchTip = (exec: Exec, main: string, br: string) =>
  output(exec, "git", ["rev-parse", "--verify", "-q", `refs/heads/${br}`], { cwd: main })?.trim() ??
  "";

/**
 * Where an unmerged branch exists, for whoever decides whether to delete the local one. Origin is
 * asked directly; offline it is judged as last fetched.
 */
export function branchWhereabouts(ctx: Ctx, main: string, br: string): string {
  const { exec } = ctx;
  const r = exec.run("git", ["ls-remote", "--heads", "origin", `refs/heads/${br}`], {
    cwd: main,
    env: { ...ctx.cfg.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (r.code !== 0) {
    const ref = `refs/remotes/origin/${br}`;
    const seen = git(exec, main, ["show-ref", "--verify", "--quiet", ref]).code === 0;
    return `it exists locally${seen ? " and on origin" : ", not on origin"}, as last fetched`;
  }
  const remote = r.stdout.trim().split(/\s+/)[0] ?? "";
  if (!remote) return "it exists only locally, not on origin";
  return remote === branchTip(exec, main, br)
    ? "it exists locally and on origin, at the same commit"
    : "it exists locally and on origin, at different commits";
}

/** Delete the branch a removed worktree left behind, as far as its guards and the choice allow. */
function deleteBranch(ctx: Ctx, main: string, br: string, dry: boolean, choice?: BranchChoice) {
  const { exec } = ctx;
  const keep = (why: string) => sub(ctx, `${dry ? "would keep" : "KEPT"} branch ${br} (${why})`);
  const kept = branchKept(br);
  if (kept) return keep(kept);
  if (choice === "keep") return keep("--keep-branch");
  const v = branchVerdict(ctx, main, br);
  if (!v.merged && choice !== "delete") {
    keep(v.why);
    if (dry) sub(ctx, `${branchWhereabouts(ctx, main, br)}; --delete-branch deletes the local one`);
    return;
  }
  // The commit is named because nothing else will once an unmerged branch is gone.
  const by = v.merged ? v.by : `--delete-branch: ${v.why}; was ${branchTip(exec, main, br)}`;
  if (dry) return sub(ctx, `would delete branch ${br} (${by})`);
  if (git(exec, main, ["branch", "-D", br]).code === 0)
    return sub(ctx, `deleted branch ${br} (${by})`);
  sub(ctx, `KEPT branch ${br} (${by}, but -D failed)`);
}

/**
 * Remove the worktree a reaped session ran in, then its branch. `wt` and `br` were read before the
 * kill, while the session still said where it was.
 */
/**
 * The uncommitted or untracked paths in a worktree other than the brief `start --brief` copied
 * in; `undefined` when git cannot say. Every untracked file is listed one by one, so a brief alone
 * in an untracked folder is not hidden behind the folder's name.
 */
export function workBesidesBrief(ctx: Ctx, wt: string): string[] | undefined {
  const status = output(ctx.exec, "git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd: wt,
  });
  if (status === undefined) return undefined;
  const brief = `?? ${ctx.cfg.harness.briefPath}`;
  return status
    .split("\n")
    .filter((l) => l.trim() !== "" && l !== brief)
    .map((l) => l.slice(3));
}

/** What keeps a worktree, naming the first few paths so a person can judge them. */
export const workKept = (paths: string[]) =>
  `uncommitted or untracked work: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, ${paths.length - 3} more` : ""}`;

function removeWorktree(
  ctx: Ctx,
  sess: string,
  wt: string,
  br: string,
  dry: boolean,
  choice?: BranchChoice
) {
  const { exec } = ctx;
  if (!wt || !fs.existsSync(wt)) {
    sub(ctx, `worktree already gone${wt ? ` at ${wt}` : ""} — nothing else touched`);
    return;
  }
  // Without its .git link a directory is no longer a worktree to git, and every git command run in
  // it answers for the repo ABOVE it — for a worktree inside the repo, the main checkout. A
  // removal would then "succeed" (no .git left to find) and the residue sweep would delete the
  // directory with whatever sits in it. Nothing can vouch for those files, so a person looks.
  if (!fs.existsSync(path.join(wt, ".git"))) {
    sub(
      ctx,
      `${wt} has no .git link — git no longer tracks its files; inspect and remove it by hand, then \`git worktree prune\``
    );
    return;
  }
  const main = repoOfWorktree(exec, wt);
  // A wts- session can run anywhere it was started — the main checkout included. Only a LINKED
  // worktree is reap's to remove; git would refuse the main one anyway, but saying so is clearer.
  if (!main || !worktreesOf(exec, main).some((w) => norm(w.path) === norm(wt))) {
    sub(ctx, `${wt} is not a linked worktree — left alone`);
    return;
  }

  const work = workBesidesBrief(ctx, wt);
  const detached = noBranch(br) ? detachedHead(ctx, wt, br) : undefined;
  if (dry) {
    if (work === undefined) return sub(ctx, `would try worktree ${wt} (status unreadable)`);
    if (work.length) {
      sub(ctx, `would keep worktree ${wt} (${workKept(work)})`);
      return keptWith(ctx, br, true);
    }
    if (detached?.kept !== undefined)
      return sub(ctx, `would keep worktree ${wt} (${detached.kept})`);
    sub(ctx, `would remove worktree ${wt}`);
    if (detached) return sub(ctx, heldElsewhere(detached));
    return deleteBranch(ctx, main, br, dry, choice);
  }

  // The unlock below is for the removal only, and a kept worktree is precisely the one holding work
  // nobody has saved — leaving it unlocked would hand it to the harness's stale-worktree sweep.
  const keep = (why: string) => {
    lockWorktree(exec, main, wt, ctx.cfg.harness.lockReason(`${sess} (reaped, worktree kept)`));
    sub(ctx, `KEPT worktree ${wt} (${why})`);
  };
  if (detached?.kept !== undefined && !work?.length) {
    unlockWorktree(exec, main, wt);
    return keep(detached.kept);
  }

  // The brief is the tool's own copy, not work: with nothing else uncommitted it goes first, so
  // git's guard below judges only what the session made.
  if (work && !work.length) fs.rmSync(path.join(wt, ctx.cfg.harness.briefPath), { force: true });
  unlockWorktree(exec, main, wt);
  // No --force: git refuses a worktree holding uncommitted or untracked work, which is the guard.
  git(exec, main, ["worktree", "remove", wt]);
  // Judge by whether the .git link survives, NOT by the exit code: a removal that worked still
  // exits non-zero when it cannot rmdir a directory holding ignored files (the harness's own).
  if (fs.existsSync(path.join(wt, ".git"))) {
    keep(work?.length ? workKept(work) : "uncommitted or untracked work");
    return keptWith(ctx, br, false);
  }
  sub(ctx, `removed worktree ${wt}`);
  pruneResidue(ctx, wt);
  if (!worktreesOf(exec, main).length && rosterKeepsOnlyWorktrees(ctx.cfg.rosterFile, main))
    rosterForget(ctx.cfg.rosterFile, main);
  if (detached && detached.kept === undefined) return sub(ctx, heldElsewhere(detached));
  deleteBranch(ctx, main, br, dry, choice);
}

/** One thing to reap: a live `wts-` session, a worktree, or both (the session running in it). */
export interface ReapTarget {
  sess?: string;
  wt?: string;
}

/** The `wts-` session running in a directory, whatever it is named. */
function wtSessionAt(ctx: Ctx, dir: string): string | undefined {
  return listSessions(ctx.exec, WORKTREE_PREFIX).find((s) => {
    const at = sessionPath(ctx.exec, s);
    return at !== undefined && at !== "" && norm(at) === norm(dir);
  });
}

/**
 * What `--label`, `--dir` and `--path` name, as the one thing to reap.
 *
 * `--path` is the worktree itself, selected exactly as `resume --path` selects it. `--label` is the
 * live `wts-<label>` session when there is one (with `--dir` as a check, as on `stop`); otherwise
 * the worktree that label names, as `resume --dir R --label L` would find it — in the `--dir`s
 * given, or across every repo on the roster or under a root, where more than one match is refused rather
 * than guessed at. A label naming nothing at all is a note, as on `stop`, and undefined.
 */
export function reapTarget(
  ctx: Ctx,
  sel: { label: string; repos: string[] } | { path: string; repos: string[] },
  cwd?: string
): ReapTarget | undefined {
  const { exec, cfg } = ctx;
  if ("path" in sel) {
    const w = selectWorktrees(
      ctx,
      { all: false, repos: sel.repos, labels: [], paths: [sel.path] },
      cwd
    )[0]!; // throws when the path is no linked worktree
    return { wt: w.path, sess: wtSessionAt(ctx, w.path) };
  }
  const { label } = sel;
  const repos = sel.repos.map((r) => resolveWorktreeRepo(ctx, r, cwd));
  const sess = sessionsForLabels(ctx, [label], sel.repos, cwd)[0]!; // refuses a prefixed label
  if (hasSession(exec, sess)) return { sess };
  const hits = (repos.length ? repos : gitRepos(cfg)).flatMap((r) =>
    worktreesOf(exec, r).filter((w) => worktreeNamed(ctx, w, label))
  );
  if (hits.length > 1)
    throw new SessionsError(
      `--label ${label} names ${hits.length} worktrees (${hits.map((w) => w.path).join(", ")}) — add --dir, or name one with --path`
    );
  const hit = hits[0];
  if (hit) return { wt: hit.path, sess: wtSessionAt(ctx, hit.path) };
  if (repos.length)
    throw new SessionsError(
      `no session ${sess} and no worktree '${label}' in ${repos.map((r) => path.basename(r)).join(", ")} — \`sessions list\` shows what is on disk`
    );
  info(ctx, `nothing to reap for '${label}': no session ${sess}, and no worktree by that label`);
  return undefined;
}

/**
 * Whether a session other than `except` runs in `wt`, reported as a SKIP when one does. A session
 * this tool does not own — a desktop pane, or a tmux session under some other name — has live work
 * that is not ours to end; one of ours started for another checkout that entered this one would be
 * stranded by removing the directory from under it.
 */
export function occupiedBySomeoneElse(ctx: Ctx, wt: string, except?: string): boolean {
  const { exec, cfg, reg } = ctx;
  const occ = occupantAt(exec, reg, wt, cfg.harness, panes(exec), except);
  if (!occ) return false;
  if (occ.ours) {
    skip(
      ctx,
      `${wt} — ${occ.ours} has entered it (pid ${occ.pid || "-"}); leave the worktree in that session first`
    );
    return true;
  }
  const who = reg.isRegistered(occ.pid)
    ? `pid ${occ.pid}, ${occ.name}`
    : `tmux session ${occ.name}`;
  skip(
    ctx,
    `${wt} — ${cfg.harness.name} is running in it (${who}), not as a wts- session; close it first`
  );
  return true;
}

/**
 * Reap one target: kill its session if one runs, remove its worktree, delete its branch, each as
 * far as its guard allows. What a guard keeps is reported as KEPT with the reason, and is not a
 * failure — it is the answer. Returns whether it got past the session checks.
 */
export function reapWorktree(
  ctx: Ctx,
  t: ReapTarget,
  o: { force: boolean; dry: boolean; branch?: BranchChoice }
): boolean {
  const { exec, cfg } = ctx;
  if (t.sess) {
    const g = killGate(ctx, t.sess, o.force);
    if (typeof g === "string") return g !== "skipped";
    const { pid, st } = g;
    const wt = t.wt ?? g.wt;
    // Killing our own session is the gate's call; pulling the directory out from under another
    // one is not, whatever --force says.
    if (occupiedBySomeoneElse(ctx, wt, t.sess)) return false;
    // Captured before the kill: once the session dies nothing else says which branch it was on.
    const br = branchAt(exec, wt);
    if (o.dry) info(ctx, `would reap ${t.sess} (pid ${pid || "-"}, ${st})`);
    else {
      killWorktreeSession(ctx, t.sess);
      info(ctx, `reaped ${t.sess} (was pid ${pid || "-"}, ${st})`);
    }
    removeWorktree(ctx, t.sess, wt, br, o.dry, o.branch);
    return true;
  }
  const wt = t.wt!;
  if (occupiedBySomeoneElse(ctx, wt)) return false;
  const br = branchAt(exec, wt);
  const label = labelForWorktree(exec, cfg.harness, wt, noBranch(br) ? "" : br);
  info(ctx, `${o.dry ? "would reap" : "reaping"} worktree ${label || wt} (no session running)`);
  removeWorktree(ctx, wtSessFor(label || "unnamed"), wt, br, o.dry, o.branch);
  return true;
}

/** reap names one worktree at a time: a sweep that removes worktrees is never what a routine call means. */
export function refuseReapAll(): never {
  throw new SessionsError(
    "reap: takes one --label or --path, not --all — judge each worktree first (`sessions list`); `sessions stop --all` stops every session and keeps the worktrees"
  );
}
