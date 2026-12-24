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
 * A session reaping itself (`--self`) comes through here too, from outside itself: `selfReap.ts`.
 *
 * --force overrides the first guard only. Nothing here ever passes --force to git.
 */
import { existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { SessionsError, WORKTREE_PREFIX } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import { branchAt, gitRepos } from "./folders.ts";
import type { Context } from "./primary.ts";
import { occupantAt } from "./registry.ts";
import { info, skip } from "./report.ts";
import { rosterForget, rosterKeepsOnlyWorktrees } from "./roster.ts";
import { hasSession, listSessions, panes, sessionPath } from "./tmux.ts";
import {
  killGate,
  killWorktreeSession,
  resolveWorktreeRepo,
  selectWorktrees,
  sessionsForLabels,
  worktreeNamed,
  worktreeSessionFor,
} from "./worktree.ts";
import {
  gitConfig,
  labelForWorktree,
  lockWorktree,
  pruneResidue,
  repoOfWorktree,
  resolvedPath,
  unlockWorktree,
  worktreesOf,
} from "./worktreeSupport.ts";

const sub = ({ context, text }: { context: Context; text: string }) =>
  context.io.out(`     ${text}\n`);

const git = ({ exec, cwd, args }: { exec: Exec; cwd: string; args: string[] }) =>
  exec.run({ command: "git", args, cwd });

/** `origin/HEAD`'s branch, or `main` — the branch a merged PR landed on. */
function defaultBranch({ exec, main }: { exec: Exec; main: string }): string {
  const remote =
    output({
      exec,
      command: "git",
      args: ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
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
export function mergedPrVerdict({
  context,
  main,
  branch,
}: {
  context: Context;
  main: string;
  branch: string;
}): string | undefined {
  const { exec, config } = context;
  const tip = output({
    exec,
    command: "git",
    args: ["rev-parse", "--verify", "-q", `refs/heads/${branch}`],
    cwd: main,
  })?.trim();
  if (!tip) return "branch not found";

  const heads = [branch];
  const own = config.harness.branchPrefix;
  if (own && branch.startsWith(own)) heads.push(branch.slice(own.length));
  const prefix = gitConfig({ exec, dir: main, key: "sessions.branchPrefix" });
  if (prefix && branch.startsWith(prefix)) heads.push(branch.slice(prefix.length));
  let merged: string[] = [];
  for (const head of [...new Set(heads)]) {
    const result = exec.run({
      command: "gh",
      args: [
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
      cwd: main,
    });
    if (result.code === 127) return "unmerged commits; gh unavailable to check for a merged PR";
    if (result.code !== 0) return "unmerged commits; gh pr list failed";
    merged = result.stdout.split("\n").filter(Boolean);
    if (merged.length) break;
  }
  if (!merged.length) return "unmerged commits, no merged PR";
  if (merged.includes(tip)) return undefined;

  // Fetched already: `onDefault` runs first on every path that reaches here.
  const defaultBranchName = defaultBranch({ exec, main });
  const base = output({
    exec,
    command: "git",
    args: ["merge-base", `refs/heads/${branch}`, `origin/${defaultBranchName}`],
    cwd: main,
  })?.trim();
  if (!base) return `PR merged, but no merge base with origin/${defaultBranchName}`;
  const paths = (
    output({
      exec,
      command: "git",
      args: ["diff", "--name-only", base, `refs/heads/${branch}`],
      cwd: main,
    }) ?? ""
  )
    .split("\n")
    .filter(Boolean);
  if (!paths.length) return undefined; // touched nothing, so nothing to lose
  const same = git({
    exec,
    cwd: main,
    args: [
      "diff",
      "--quiet",
      `refs/heads/${branch}`,
      `origin/${defaultBranchName}`,
      "--",
      ...paths,
    ],
  });
  if (same.code === 0) return undefined;
  return `PR merged, but commits after the merge differ from origin/${defaultBranchName}`;
}

/**
 * Whether every commit on the branch is in the main checkout's HEAD. Asked directly rather than
 * through `git branch -d`, which checks a branch with an upstream against that upstream as last
 * fetched — a remote copy that may since have been deleted or rewritten, which would leave the
 * deleted branch's only commits unreachable. A branch is deleted only once it is merged.
 */
function inHead({ exec, main, branch }: { exec: Exec; main: string; branch: string }): boolean {
  return (
    git({ exec, cwd: main, args: ["merge-base", "--is-ancestor", `refs/heads/${branch}`, "HEAD"] })
      .code === 0
  );
}

/**
 * `origin/<default>` when every commit on the branch is already there, else undefined. `-d` checks
 * against the main checkout's HEAD, which is often a stale local `main` or some other feature
 * branch, so a worktree branched off a fresh `origin/main` that never committed reads as unmerged.
 * A dry run fetches too: judged on a stale origin, it calls a branch that just merged unmerged.
 */
function onDefault({
  context,
  main,
  branch,
}: {
  context: Context;
  main: string;
  branch: string;
}): string | undefined {
  const { exec } = context;
  const defaultBranchName = defaultBranch({ exec, main });
  exec.run({
    command: "git",
    args: ["fetch", "--quiet", "origin", defaultBranchName],
    cwd: main,
    env: { ...context.config.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const result = git({
    exec,
    cwd: main,
    args: ["merge-base", "--is-ancestor", `refs/heads/${branch}`, `origin/${defaultBranchName}`],
  });
  return result.code === 0 ? `origin/${defaultBranchName}` : undefined;
}

/** A branch reap has no business deleting, with the reason; undefined when it may try. */
export function branchKept(branch: string): string | undefined {
  if (branch.endsWith("-review")) return "review branches stay local";
  return undefined;
}

/** `branchAt` answers `HEAD` for a detached worktree and `?` for an unreadable one. */
export const noBranch = (branch: string) => !branch || branch === "?" || branch === "HEAD";

/** A detached worktree's commit and the ref that holds it, or why the worktree has to stay. */
export type DetachedHead = { at: string; by: string; kept?: undefined } | { kept: string };

/**
 * What a worktree with no branch (`noBranch`) has checked out. Any branch, tag or remote-tracking
 * ref containing the commit will do, since the question is only whether it can still be found.
 */
export function detachedHead({
  context,
  worktree,
  branch,
}: {
  context: Context;
  worktree: string;
  branch: string;
}): DetachedHead {
  const { exec } = context;
  const at =
    branch === "HEAD"
      ? output({
          exec,
          command: "git",
          args: ["rev-parse", "--verify", "-q", "HEAD"],
          cwd: worktree,
        })?.trim()
      : undefined;
  if (!at) return { kept: "git cannot say what it has checked out" };
  const by = output({
    exec,
    command: "git",
    args: [
      "for-each-ref",
      "--count=1",
      "--format=%(refname:short)",
      `--contains=${at}`,
      "refs/heads",
      "refs/tags",
      "refs/remotes",
    ],
    cwd: worktree,
  })?.trim();
  if (by) return { at, by };
  const sha = at.slice(0, 7);
  return {
    kept: `detached at ${sha}, on no branch — \`git -C ${worktree} branch <name> ${sha}\` first, or its commits are lost`,
  };
}

const heldElsewhere = (holder: { at: string; by: string }) =>
  `detached at ${holder.at.slice(0, 7)}, which ${holder.by} holds — no branch to delete`;

/** A kept worktree keeps its branch checked out, so the branch is never tried; say so. */
function keptWith({ context, branch, dry }: { context: Context; branch: string; dry: boolean }) {
  if (!noBranch(branch))
    sub({
      context,
      text: `${dry ? "would keep" : "KEPT"} branch ${branch} (checked out in the kept worktree)`,
    });
}

/** What a person chose for an unmerged branch; without a choice reap keeps it. */
export const BRANCH_CHOICES = ["delete", "keep"] as const;
export type BranchChoice = (typeof BRANCH_CHOICES)[number];

/** Whether a branch's work is already elsewhere, and what says so or why not. */
export type BranchVerdict = { merged: true; by: string } | { merged: false; why: string };

/** The one judgement of whether a branch is merged. */
export function branchVerdict({
  context,
  main,
  branch,
}: {
  context: Context;
  main: string;
  branch: string;
}): BranchVerdict {
  if (inHead({ exec: context.exec, main, branch }))
    return { merged: true, by: "merged into the main checkout's HEAD" };
  const holder = onDefault({ context, main, branch });
  if (holder) return { merged: true, by: `${holder} holds every commit` };
  const why = mergedPrVerdict({ context, main, branch });
  if (why) return { merged: false, why };
  return { merged: true, by: "PR merged" };
}

/** The commit a local branch is on, or "". */
export const branchTip = ({ exec, main, branch }: { exec: Exec; main: string; branch: string }) =>
  output({
    exec,
    command: "git",
    args: ["rev-parse", "--verify", "-q", `refs/heads/${branch}`],
    cwd: main,
  })?.trim() ?? "";

/**
 * Where an unmerged branch exists, for whoever decides whether to delete the local one. Origin is
 * asked directly; offline it is judged as last fetched.
 */
export function branchWhereabouts({
  context,
  main,
  branch,
}: {
  context: Context;
  main: string;
  branch: string;
}): string {
  const { exec } = context;
  const result = exec.run({
    command: "git",
    args: ["ls-remote", "--heads", "origin", `refs/heads/${branch}`],
    cwd: main,
    env: { ...context.config.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.code !== 0) {
    const ref = `refs/remotes/origin/${branch}`;
    const seen =
      git({ exec, cwd: main, args: ["show-ref", "--verify", "--quiet", ref] }).code === 0;
    return `it exists locally${seen ? " and on origin" : ", not on origin"}, as last fetched`;
  }
  const remote = result.stdout.trim().split(/\s+/)[0] ?? "";
  if (!remote) return "it exists only locally, not on origin";
  return remote === branchTip({ exec, main, branch })
    ? "it exists locally and on origin, at the same commit"
    : "it exists locally and on origin, at different commits";
}

/** Delete the branch a removed worktree left behind, as far as its guards and the choice allow. */
function deleteBranch({
  context,
  main,
  branch,
  dry,
  choice,
}: {
  context: Context;
  main: string;
  branch: string;
  dry: boolean;
  choice?: BranchChoice;
}) {
  const { exec } = context;
  const keep = (why: string) =>
    sub({ context, text: `${dry ? "would keep" : "KEPT"} branch ${branch} (${why})` });
  const kept = branchKept(branch);
  if (kept) return keep(kept);
  if (choice === "keep") return keep("--keep-branch");
  const verdict = branchVerdict({ context, main, branch });
  if (!verdict.merged && choice !== "delete") {
    keep(verdict.why);
    if (dry)
      sub({
        context,
        text: `${branchWhereabouts({ context, main, branch })}; --delete-branch deletes the local one`,
      });
    return;
  }
  // The commit is named because nothing else will once an unmerged branch is gone.
  const by = verdict.merged
    ? verdict.by
    : `--delete-branch: ${verdict.why}; was ${branchTip({ exec, main, branch })}`;
  if (dry) return sub({ context, text: `would delete branch ${branch} (${by})` });
  if (git({ exec, cwd: main, args: ["branch", "-D", branch] }).code === 0)
    return sub({ context, text: `deleted branch ${branch} (${by})` });
  sub({ context, text: `KEPT branch ${branch} (${by}, but -D failed)` });
}

/**
 * Remove the worktree a reaped session ran in, then its branch. `worktree` and `branch` were read before the
 * kill, while the session still said where it was.
 */
/**
 * The uncommitted or untracked paths in a worktree other than the brief `start --brief` copied
 * in; `undefined` when git cannot say. Every untracked file is listed one by one, so a brief alone
 * in an untracked folder is not hidden behind the folder's name.
 */
export function workBesidesBrief({
  context,
  worktree,
}: {
  context: Context;
  worktree: string;
}): string[] | undefined {
  const status = output({
    exec: context.exec,
    command: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd: worktree,
  });
  if (status === undefined) return undefined;
  const brief = `?? ${context.config.harness.briefPath}`;
  return status
    .split("\n")
    .filter((line) => line.trim() !== "" && line !== brief)
    .map((line) => line.slice(3));
}

/** What keeps a worktree, naming the first few paths so a person can judge them. */
export const workKept = (paths: string[]) =>
  `uncommitted or untracked work: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, ${paths.length - 3} more` : ""}`;

function removeWorktree({
  context,
  session,
  worktree,
  branch,
  dry,
  choice,
}: {
  context: Context;
  session: string;
  worktree: string;
  branch: string;
  dry: boolean;
  choice?: BranchChoice;
}) {
  const { exec } = context;
  if (!worktree || !existsSync(worktree)) {
    sub({
      context,
      text: `worktree already gone${worktree ? ` at ${worktree}` : ""} — nothing else touched`,
    });
    return;
  }
  // Without its .git link a directory is no longer a worktree to git, and every git command run in
  // it answers for the repo ABOVE it — for a worktree inside the repo, the main checkout. A
  // removal would then "succeed" (no .git left to find) and the residue sweep would delete the
  // directory with whatever sits in it. Nothing can vouch for those files, so a person looks.
  if (!existsSync(join(worktree, ".git"))) {
    sub({
      context,
      text: `${worktree} has no .git link — git no longer tracks its files; inspect and remove it by hand, then \`git worktree prune\``,
    });
    return;
  }
  const main = repoOfWorktree({ exec, dir: worktree });
  // A wts- session can run anywhere it was started — the main checkout included. Only a LINKED
  // worktree is reap's to remove; git would refuse the main one anyway, but saying so is clearer.
  if (
    !main ||
    !worktreesOf({ exec, repo: main }).some(
      (linked) => resolvedPath(linked.path) === resolvedPath(worktree)
    )
  ) {
    sub({ context, text: `${worktree} is not a linked worktree — left alone` });
    return;
  }

  const work = workBesidesBrief({ context, worktree });
  const detached = noBranch(branch) ? detachedHead({ context, worktree, branch }) : undefined;
  if (dry) {
    if (work === undefined)
      return sub({ context, text: `would try worktree ${worktree} (status unreadable)` });
    if (work.length) {
      sub({ context, text: `would keep worktree ${worktree} (${workKept(work)})` });
      return keptWith({ context, branch, dry: true });
    }
    if (detached?.kept !== undefined)
      return sub({ context, text: `would keep worktree ${worktree} (${detached.kept})` });
    sub({ context, text: `would remove worktree ${worktree}` });
    if (detached) return sub({ context, text: heldElsewhere(detached) });
    return deleteBranch({ context, main, branch, dry, choice });
  }

  // The unlock below is for the removal only, and a kept worktree is precisely the one holding work
  // nobody has saved — leaving it unlocked would hand it to the harness's stale-worktree sweep.
  const keep = (why: string) => {
    lockWorktree({
      exec,
      main,
      worktree,
      reason: context.config.harness.lockReason(`${session} (reaped, worktree kept)`),
    });
    sub({ context, text: `KEPT worktree ${worktree} (${why})` });
  };
  if (detached?.kept !== undefined && !work?.length) {
    unlockWorktree({ exec, main, worktree });
    return keep(detached.kept);
  }

  // The brief is the tool's own copy, not work: with nothing else uncommitted it goes first, so
  // git's guard below judges only what the session made.
  if (work && !work.length)
    rmSync(join(worktree, context.config.harness.briefPath), { force: true });
  unlockWorktree({ exec, main, worktree });
  // No --force: git refuses a worktree holding uncommitted or untracked work, which is the guard.
  git({ exec, cwd: main, args: ["worktree", "remove", worktree] });
  // Judge by whether the .git link survives, NOT by the exit code: a removal that worked still
  // exits non-zero when it cannot rmdir a directory holding ignored files (the harness's own).
  if (existsSync(join(worktree, ".git"))) {
    keep(work?.length ? workKept(work) : "uncommitted or untracked work");
    return keptWith({ context, branch, dry: false });
  }
  sub({ context, text: `removed worktree ${worktree}` });
  pruneResidue({ context, dir: worktree });
  if (
    !worktreesOf({ exec, repo: main }).length &&
    rosterKeepsOnlyWorktrees({ file: context.config.rosterFile, dir: main })
  )
    rosterForget({ file: context.config.rosterFile, dir: main });
  if (detached && detached.kept === undefined)
    return sub({ context, text: heldElsewhere(detached) });
  deleteBranch({ context, main, branch, dry, choice });
}

/** One thing to reap: a live `wts-` session, a worktree, or both (the session running in it). */
export interface ReapTarget {
  session?: string;
  worktree?: string;
}

/** The `wts-` session running in a directory, whatever it is named. */
function worktreeSessionAt({
  context,
  dir,
}: {
  context: Context;
  dir: string;
}): string | undefined {
  return listSessions({ exec: context.exec, prefix: WORKTREE_PREFIX }).find((session) => {
    const at = sessionPath({ exec: context.exec, target: session });
    return at !== undefined && at !== "" && resolvedPath(at) === resolvedPath(dir);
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
export function reapTarget({
  context,
  selection,
  cwd,
}: {
  context: Context;
  selection: { label: string; repos: string[] } | { path: string; repos: string[] };
  cwd?: string;
}): ReapTarget | undefined {
  const { exec, config } = context;
  if ("path" in selection) {
    const linked = selectWorktrees({
      context,
      selection: { all: false, repos: selection.repos, labels: [], paths: [selection.path] },
      cwd,
    })[0]!; // throws when the path is no linked worktree
    return { worktree: linked.path, session: worktreeSessionAt({ context, dir: linked.path }) };
  }
  const { label } = selection;
  const repos = selection.repos.map((repo) => resolveWorktreeRepo({ context, typed: repo, cwd }));
  const session = sessionsForLabels({ context, labels: [label], repos: selection.repos, cwd })[0]!; // refuses a prefixed label
  if (hasSession({ exec, name: session })) return { session };
  const hits = (repos.length ? repos : gitRepos(config)).flatMap((repo) =>
    worktreesOf({ exec, repo }).filter((linked) =>
      worktreeNamed({ context, worktree: linked, typed: label })
    )
  );
  if (hits.length > 1)
    throw new SessionsError(
      `--label ${label} names ${hits.length} worktrees (${hits.map((linked) => linked.path).join(", ")}) — add --dir, or name one with --path`
    );
  const hit = hits[0];
  if (hit) return { worktree: hit.path, session: worktreeSessionAt({ context, dir: hit.path }) };
  if (repos.length)
    throw new SessionsError(
      `no session ${session} and no worktree '${label}' in ${repos.map((repo) => basename(repo)).join(", ")} — \`sessions list\` shows what is on disk`
    );
  info({
    context,
    text: `nothing to reap for '${label}': no session ${session}, and no worktree by that label`,
  });
  return undefined;
}

/**
 * Whether a session other than `except` runs in `worktree`, reported as a SKIP when one does. A session
 * this tool does not own — a desktop pane, or a tmux session under some other name — has live work
 * that is not ours to end; one of ours started for another checkout that entered this one would be
 * stranded by removing the directory from under it.
 */
export function occupiedBySomeoneElse({
  context,
  worktree,
  except,
}: {
  context: Context;
  worktree: string;
  except?: string;
}): boolean {
  const { exec, config, registry } = context;
  const occupant = occupantAt({
    exec,
    registry,
    dir: worktree,
    harness: config.harness,
    table: panes(exec),
    except,
  });
  if (!occupant) return false;
  if (occupant.ours) {
    skip({
      context,
      text: `${worktree} — ${occupant.ours} has entered it (pid ${occupant.pid || "-"}); leave the worktree in that session first`,
    });
    return true;
  }
  const who = registry.isRegistered(occupant.pid)
    ? `pid ${occupant.pid}, ${occupant.name}`
    : `tmux session ${occupant.name}`;
  skip({
    context,
    text: `${worktree} — ${config.harness.name} is running in it (${who}), not as a wts- session; close it first`,
  });
  return true;
}

/**
 * Reap one target: kill its session if one runs, remove its worktree, delete its branch, each as
 * far as its guard allows. What a guard keeps is reported as KEPT with the reason, and is not a
 * failure — it is the answer. Returns whether it got past the session checks.
 */
export function reapWorktree({
  context,
  target,
  ...options
}: {
  context: Context;
  target: ReapTarget;
  force: boolean;
  dry: boolean;
  branch?: BranchChoice;
}): boolean {
  const { exec, config } = context;
  if (target.session) {
    const gate = killGate({ context, session: target.session, force: options.force });
    if (typeof gate === "string") return gate !== "skipped";
    const { pid, status } = gate;
    const worktree = target.worktree ?? gate.worktree;
    // Killing our own session is the gate's call; pulling the directory out from under another
    // one is not, whatever --force says.
    if (occupiedBySomeoneElse({ context, worktree, except: target.session })) return false;
    // Captured before the kill: once the session dies nothing else says which branch it was on.
    const branch = branchAt({ exec, dir: worktree });
    if (options.dry)
      info({ context, text: `would reap ${target.session} (pid ${pid || "-"}, ${status})` });
    else {
      killWorktreeSession({ context, session: target.session });
      info({ context, text: `reaped ${target.session} (was pid ${pid || "-"}, ${status})` });
    }
    removeWorktree({
      context,
      session: target.session,
      worktree,
      branch,
      dry: options.dry,
      choice: options.branch,
    });
    return true;
  }
  const worktree = target.worktree!;
  if (occupiedBySomeoneElse({ context, worktree })) return false;
  const branch = branchAt({ exec, dir: worktree });
  const label = labelForWorktree({
    exec,
    harness: config.harness,
    dir: worktree,
    branch: noBranch(branch) ? "" : branch,
  });
  info({
    context,
    text: `${options.dry ? "would reap" : "reaping"} worktree ${label || worktree} (no session running)`,
  });
  removeWorktree({
    context,
    session: worktreeSessionFor(label || "unnamed"),
    worktree,
    branch,
    dry: options.dry,
    choice: options.branch,
  });
  return true;
}

/** reap names one worktree at a time: a sweep that removes worktrees is never what a routine call means. */
export function refuseReapAll(): never {
  throw new SessionsError(
    "reap: takes one --label or --path, not --all — judge each worktree first (`sessions list`); `sessions stop --all` stops every session and keeps the worktrees"
  );
}
