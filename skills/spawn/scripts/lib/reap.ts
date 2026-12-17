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
 *  - The branch goes with `-d`, so one carrying unmerged commits survives. `-D` only once a
 *    freshly fetched `origin/<default>` contains every commit on it (`onDefault`), or
 *    `mergedPrVerdict` shows a merged PR already holds its work. A `-review` branch always stays.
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
 * It reads `origin/<default>` as `onDefault` just fetched it (as last fetched, on a dry run).
 *
 * Returns undefined when the branch may go, else the reason it stays.
 */
export function mergedPrVerdict(
  ctx: Ctx,
  main: string,
  br: string,
  _o: { dry: boolean }
): string | undefined {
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
 * What `git branch -d` checks a branch against: its upstream, or HEAD when it has none. A pushed
 * branch is therefore "merged" into its own remote copy — an open PR's included — and `-d` takes
 * it; nothing is lost, since the remote holds it, but the report must say which it was.
 */
function dashDTarget(exec: Exec, main: string, br: string): string {
  return (
    output(exec, "git", ["rev-parse", "--abbrev-ref", `${br}@{upstream}`], { cwd: main })?.trim() ||
    "HEAD"
  );
}

/** Where `-d` found the branch merged, for the report: its upstream, or the main checkout's HEAD. */
const mergedInto = (target: string) =>
  target === "HEAD" ? "merged into the main checkout's HEAD" : `${target} still holds it`;

/** What `git branch -d` would do, without running it. Only a dry run asks. */
function wouldDashD(exec: Exec, main: string, br: string): string | undefined {
  const target = dashDTarget(exec, main, br);
  const r = git(exec, main, ["merge-base", "--is-ancestor", `refs/heads/${br}`, target]);
  return r.code === 0 ? target : undefined;
}

/**
 * `origin/<default>` when every commit on the branch is already there, else undefined. `-d` checks
 * against the main checkout's HEAD, which is often a stale local `main` or some other feature
 * branch, so a worktree branched off a fresh `origin/main` that never committed reads as unmerged.
 * A dry run fetches nothing and judges against origin as last fetched.
 */
function onDefault(ctx: Ctx, main: string, br: string, dry: boolean): string | undefined {
  const { exec } = ctx;
  const def = defaultBranch(exec, main);
  if (!dry)
    exec.run("git", ["fetch", "--quiet", "origin", def], {
      cwd: main,
      env: { ...ctx.cfg.env, GIT_TERMINAL_PROMPT: "0" },
    });
  const r = git(exec, main, ["merge-base", "--is-ancestor", `refs/heads/${br}`, `origin/${def}`]);
  return r.code === 0 ? `origin/${def}` : undefined;
}

/** A branch reap has no business deleting, with the reason; undefined when it may try. */
function branchKept(br: string): string | undefined {
  if (br.endsWith("-review")) return "review branches stay local";
  return undefined;
}

/** `branchAt` answers `HEAD` for a detached worktree and `?` for an unreadable one. */
const noBranch = (br: string) => !br || br === "?" || br === "HEAD";

/** A kept worktree keeps its branch checked out, so the branch is never tried; say so. */
function keptWith(ctx: Ctx, br: string, dry: boolean) {
  if (!noBranch(br))
    sub(ctx, `${dry ? "would keep" : "KEPT"} branch ${br} (checked out in the kept worktree)`);
}

/** Delete the branch a removed worktree left behind, as far as its guards allow. */
function deleteBranch(ctx: Ctx, main: string, br: string, dry: boolean) {
  const { exec } = ctx;
  const kept = branchKept(br);
  if (kept) return sub(ctx, `${dry ? "would keep" : "KEPT"} branch ${br} (${kept})`);
  if (dry) {
    const target = wouldDashD(exec, main, br);
    if (target) return sub(ctx, `would delete branch ${br} (${mergedInto(target)})`);
    const holder = onDefault(ctx, main, br, dry);
    if (holder) return sub(ctx, `would delete branch ${br} (${holder} holds every commit)`);
    const why = mergedPrVerdict(ctx, main, br, { dry });
    return sub(
      ctx,
      why
        ? `would keep branch ${br} (${why})`
        : `would delete branch ${br} (PR merged; checked against origin as last fetched)`
    );
  }
  // Read before the delete: a deleted branch has no upstream left to name.
  const target = dashDTarget(exec, main, br);
  if (git(exec, main, ["branch", "-d", br]).code === 0)
    return sub(ctx, `deleted branch ${br} (${mergedInto(target)})`);
  const holder = onDefault(ctx, main, br, dry);
  if (holder) {
    if (git(exec, main, ["branch", "-D", br]).code === 0)
      return sub(ctx, `deleted branch ${br} (${holder} holds every commit)`);
    return sub(ctx, `KEPT branch ${br} (${holder} holds it, but -D failed)`);
  }
  const why = mergedPrVerdict(ctx, main, br, { dry });
  if (why) return sub(ctx, `KEPT branch ${br} (${why})`);
  if (git(exec, main, ["branch", "-D", br]).code === 0)
    return sub(ctx, `deleted branch ${br} (PR merged)`);
  sub(ctx, `KEPT branch ${br} (PR merged, but -D failed)`);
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
function workBesidesBrief(ctx: Ctx, wt: string): string[] | undefined {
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
const workKept = (paths: string[]) =>
  `uncommitted or untracked work: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, ${paths.length - 3} more` : ""}`;

function removeWorktree(ctx: Ctx, sess: string, wt: string, br: string, dry: boolean) {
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
  if (dry) {
    if (work === undefined) return sub(ctx, `would try worktree ${wt} (status unreadable)`);
    if (work.length) {
      sub(ctx, `would keep worktree ${wt} (${workKept(work)})`);
      return keptWith(ctx, br, true);
    }
    sub(ctx, `would remove worktree ${wt}`);
    if (noBranch(br)) return sub(ctx, "detached — no branch to delete");
    return deleteBranch(ctx, main, br, dry);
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
    // The unlock was for this removal only, and a kept worktree is precisely the one holding work
    // nobody has saved — leaving it unlocked would hand it to the harness's stale-worktree sweep.
    lockWorktree(exec, main, wt, ctx.cfg.harness.lockReason(`${sess} (reaped, worktree kept)`));
    sub(
      ctx,
      `KEPT worktree ${wt} (${work?.length ? workKept(work) : "uncommitted or untracked work"})`
    );
    return keptWith(ctx, br, false);
  }
  sub(ctx, `removed worktree ${wt}`);
  pruneResidue(ctx, wt);
  if (!worktreesOf(exec, main).length && rosterKeepsOnlyWorktrees(ctx.cfg.rosterFile, main))
    rosterForget(ctx.cfg.rosterFile, main);
  if (noBranch(br)) return sub(ctx, "detached — no branch to delete");
  deleteBranch(ctx, main, br, dry);
}

/**
 * Reap each named session: kill it, remove its worktree, delete its branch, each as far as its
 * guard allows. What a guard keeps is reported as KEPT with the reason, and is not a failure — it
 * is the answer. Returns whether every session got past the kill gate.
 */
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
 * What `--label`, `--dir` and `--path` name, as reap targets.
 *
 * `--path` is the worktree itself, selected exactly as `resume --path` selects it. `--label` is the
 * live `wts-<label>` session when there is one (with `--dir` as a check, as on `stop`); otherwise
 * the worktree that label names, as `resume --dir R --label L` would find it — in the `--dir`s
 * given, or across every repo on the roster or under a root, where more than one match is refused rather
 * than guessed at. A label naming nothing at all is a note, as on `stop`.
 */
export function reapTargets(
  ctx: Ctx,
  sel: { labels: string[]; repos: string[]; paths: string[] },
  cwd?: string
): ReapTarget[] {
  const { exec, cfg } = ctx;
  const out: ReapTarget[] = [];
  if (sel.paths.length) {
    for (const w of selectWorktrees(
      ctx,
      { all: false, repos: sel.repos, labels: [], paths: sel.paths },
      cwd
    ))
      out.push({ wt: w.path, sess: wtSessionAt(ctx, w.path) });
    return out;
  }
  const repos = sel.repos.map((r) => resolveWorktreeRepo(ctx, r, cwd));
  for (const label of sel.labels) {
    const sess = sessionsForLabels(ctx, [label], sel.repos, cwd)[0]!; // refuses a prefixed label
    if (hasSession(exec, sess)) {
      out.push({ sess });
      continue;
    }
    const hits = (repos.length ? repos : gitRepos(cfg)).flatMap((r) =>
      worktreesOf(exec, r).filter((w) => worktreeNamed(ctx, w, label))
    );
    if (hits.length > 1)
      throw new SessionsError(
        `--label ${label} names ${hits.length} worktrees (${hits.map((w) => w.path).join(", ")}) — add --dir, or name one with --path`
      );
    if (!hits.length) {
      if (repos.length)
        throw new SessionsError(
          `no session ${sess} and no worktree '${label}' in ${repos.map((r) => path.basename(r)).join(", ")} — \`sessions list\` shows what is on disk`
        );
      info(
        ctx,
        `nothing to reap for '${label}': no session ${sess}, and no worktree by that label`
      );
      continue;
    }
    out.push({ wt: hits[0]!.path, sess: wtSessionAt(ctx, hits[0]!.path) });
  }
  return out;
}

/**
 * Reap each target: kill its session if one runs, remove its worktree, delete its branch, each as
 * far as its guard allows. What a guard keeps is reported as KEPT with the reason, and is not a
 * failure — it is the answer. Returns whether every target got past the session checks.
 */
export function reapWorktrees(
  ctx: Ctx,
  targets: ReapTarget[],
  o: { force: boolean; dry: boolean }
) {
  const { exec, cfg, reg } = ctx;
  let ok = true;
  for (const t of targets) {
    if (t.sess) {
      const g = killGate(ctx, t.sess, o.force);
      if (g === "skipped") ok = false;
      if (typeof g === "string") continue;
      const { pid, st } = g;
      const wt = t.wt ?? g.wt;
      // Captured before the kill: once the session dies nothing else says which branch it was on.
      const br = branchAt(exec, wt);
      if (o.dry) info(ctx, `would reap ${t.sess} (pid ${pid || "-"}, ${st})`);
      else {
        killWorktreeSession(ctx, t.sess);
        info(ctx, `reaped ${t.sess} (was pid ${pid || "-"}, ${st})`);
      }
      removeWorktree(ctx, t.sess, wt, br, o.dry);
      continue;
    }
    const wt = t.wt!;
    // No wts- session runs here, but a session this tool does not own might: a desktop pane, or a
    // tmux session under some other name. Its work is live, and it is not ours to end.
    const occ = occupantAt(exec, reg, wt, cfg.harness, panes(exec));
    if (occ?.ours) {
      // Ours, but not this worktree's: reaping must not kill a session started for another
      // checkout, and removing the directory from under it would strand it.
      skip(
        ctx,
        `${wt} — ${occ.ours} has entered it (pid ${occ.pid || "-"}); leave the worktree in that session first`
      );
      ok = false;
      continue;
    }
    if (occ) {
      const who = reg.isRegistered(occ.pid)
        ? `pid ${occ.pid}, ${occ.name}`
        : `tmux session ${occ.name}`;
      skip(
        ctx,
        `${wt} — ${cfg.harness.name} is running in it (${who}), not as a wts- session; close it first`
      );
      ok = false;
      continue;
    }
    const br = branchAt(exec, wt);
    const label = labelForWorktree(exec, cfg.harness, wt, noBranch(br) ? "" : br);
    info(ctx, `${o.dry ? "would reap" : "reaping"} worktree ${label || wt} (no session running)`);
    removeWorktree(ctx, wtSessFor(label || "unnamed"), wt, br, o.dry);
  }
  return ok;
}

/** reap names sessions one by one: a sweep that removes worktrees is never what a routine call means. */
export function refuseReapAll(): never {
  throw new SessionsError(
    "reap: takes --label or --path names, not --all — judge each worktree first (`sessions list`); `sessions stop --all` stops every session and keeps the worktrees"
  );
}
