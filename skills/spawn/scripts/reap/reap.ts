import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  branchAt,
  branchTip,
  git,
  gitSucceeds,
  isGit,
  isLinkedWorktree,
  lockWorktree,
  repoOfWorktree,
  shortSha,
  unlockWorktree,
  worktreesOf,
} from "../lib/git.ts";
import { resolvedPath } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { assertWorktreeSession, worktreeSessionFor } from "../machine/names.ts";
import { type Refusal, describeRefusal } from "../machine/refusal.ts";
import { occupantAt } from "../machine/registry.ts";
import { info, shQuote, skip, sub } from "../machine/report.ts";
import { killCheck, killSession, pidText } from "../machine/sessionProcess.ts";
import { panes, sessionPath } from "../machine/tmux.ts";
import { type Result, ok } from "../shared/result.ts";
import { labelForWorktree } from "../worktree/labels.ts";
import { pruneResidue } from "../worktree/start.ts";
import {
  type HeldCommit,
  branchVerdict,
  branchWhereabouts,
  detachedHead,
  isReviewBranch,
  noBranch,
  workBesidesBrief,
} from "./branchVerdict.ts";

/** What a person chose for an unmerged branch; without a choice it stays. */
export const BRANCH_CHOICES = ["delete", "keep"] as const;
export type BranchChoice = (typeof BRANCH_CHOICES)[number];

interface ReapOptions {
  context: Context;
  dry: boolean;
  choice?: BranchChoice;
}

interface Removal extends ReapOptions {
  session: string;
  worktree: string;
  branch: string;
}

interface LinkedRemoval extends Removal {
  main: string;
  /** Undefined when git cannot say. */
  work: string[] | undefined;
  /** What holds a detached worktree's commit, or why nothing does. */
  detached?: Result<HeldCommit, Refusal>;
}

function deleteBranch({
  context,
  main,
  branch,
  dry,
  choice,
}: ReapOptions & { main: string; branch: string }) {
  const { exec } = context;
  const say = (text: string) => sub({ context, text });
  const keep = (why: string) => say(`${dry ? "would keep" : "KEPT"} branch ${branch} (${why})`);
  if (isReviewBranch(branch)) return keep("review branches stay local");
  if (choice === "keep") return keep("--keep-branch");
  const verdict = branchVerdict({ context, main, branch });
  if (verdict.isErr() && choice !== "delete") {
    keep(describeRefusal(verdict.error));
    if (!dry) return;
    const where = branchWhereabouts({ context, main, branch });
    return say(`${where}; --delete-branch deletes the local one`);
  }
  // Nothing else will name the commit once an unmerged branch is gone.
  const by = verdict.match(
    (merged) => merged,
    (why) =>
      `--delete-branch: ${describeRefusal(why)}; was ${branchTip({ exec, main, branch }) ?? ""}`
  );
  if (dry) return say(`would delete branch ${branch} (${by})`);
  if (gitSucceeds({ exec, cwd: main, args: ["branch", "-D", branch] }))
    return say(`deleted branch ${branch} (${by})`);
  say(`KEPT branch ${branch} (${by}, but -D failed)`);
}

const workKept = (paths: string[]) => describeRefusal({ reason: "WORK_IN_WORKTREE", paths });

const heldElsewhere = ({ at, by }: HeldCommit) =>
  `detached at ${shortSha(at)}, which ${by} holds — no branch to delete`;

function sayBranchKept({ context, branch, dry }: Removal) {
  if (noBranch(branch)) return;
  const kept = dry ? "would keep" : "KEPT";
  sub({ context, text: `${kept} branch ${branch} (checked out in the kept worktree)` });
}

/** The branch, or for a detached worktree a line on what holds its commit. */
function finishBranch({ detached, ...removal }: LinkedRemoval) {
  if (detached?.isOk())
    return sub({ context: removal.context, text: heldElsewhere(detached.value) });
  deleteBranch(removal);
}

function reportRemoval(removal: LinkedRemoval) {
  const { context, worktree, work, detached } = removal;
  const say = (text: string) => sub({ context, text });
  if (!work) return say(`would try worktree ${worktree} (status unreadable)`);
  if (work.length) {
    say(`would keep worktree ${worktree} (${workKept(work)})`);
    return sayBranchKept(removal);
  }
  if (detached?.isErr())
    return say(`would keep worktree ${worktree} (${describeRefusal(detached.error)})`);
  say(`would remove worktree ${worktree}`);
  finishBranch(removal);
}

/** Locked again: a kept worktree holds unsaved work, and the harness sweeps unlocked ones. */
function keepWorktree({ context, main, worktree, session, why }: LinkedRemoval & { why: string }) {
  const { exec, config } = context;
  const reason = config.harness.lockReason(`${session} (reaped, worktree kept)`);
  lockWorktree({ exec, main, worktree, reason });
  sub({ context, text: `KEPT worktree ${worktree} (${why})` });
}

/** True once git has let the worktree go. */
function removeFromGit({ context: { exec, config }, main, worktree, work }: LinkedRemoval) {
  // The brief is the tool's own copy; with nothing else there, git judges only the session's work.
  if (work && !work.length) rmSync(join(worktree, config.harness.briefPath), { force: true });
  unlockWorktree({ exec, main, worktree });
  // Never --force: git refusing a worktree with unsaved work is the guard.
  // Told to look for untracked files, since the person's config can stop it seeing them.
  const lookForAll = ["-c", "status.showUntrackedFiles=all"];
  git({ exec, cwd: main, args: [...lookForAll, "worktree", "remove", worktree] });
  // Not the exit code: a removal that worked can still fail to delete the folder.
  return !isGit(worktree);
}

function isRunFrom({ context: { cwd }, worktree }: LinkedRemoval): boolean {
  const [here, dir] = [cwd ?? process.cwd(), worktree].map(resolvedPath);
  return here === dir || `${here}`.startsWith(`${dir}/`);
}

function removeLinked(removal: LinkedRemoval) {
  const { context, main, worktree, work, detached } = removal;
  const { exec, roster } = context;
  if (detached?.isErr() && !work?.length) {
    unlockWorktree({ exec, main, worktree });
    return keepWorktree({ ...removal, why: describeRefusal(detached.error) });
  }
  const leavesShellBehind = isRunFrom(removal);
  if (!removeFromGit(removal)) {
    const why = work?.length ? workKept(work) : "uncommitted or untracked work";
    keepWorktree({ ...removal, why });
    return sayBranchKept(removal);
  }
  sub({ context, text: `removed worktree ${worktree}` });
  pruneResidue({ context, dir: worktree });
  if (!worktreesOf({ exec, repo: main }).length) roster.forgetIfOnlyWorktrees(main);
  finishBranch(removal);
  if (leavesShellBehind)
    context.io.out(
      `=> your shell is still in the removed worktree; to leave it:\ncd ${shQuote(main)}\n`
    );
}

function removeWorktree(removal: Omit<Removal, "worktree"> & { worktree?: string }) {
  const { context, worktree, branch } = removal;
  const { exec } = context;
  const say = (text: string) => sub({ context, text });
  if (!worktree || !existsSync(worktree))
    return say(`worktree already gone${worktree ? ` at ${worktree}` : ""} — nothing else touched`);
  // Git run in here answers for the repo above it, so a removal would delete files nobody judged.
  if (!isGit(worktree))
    return say(
      `${worktree} has no .git link — git no longer tracks its files; inspect and remove it by hand, then \`git worktree prune\``
    );
  const main = repoOfWorktree({ exec, dir: worktree });
  if (!main || !isLinkedWorktree({ exec, main, dir: worktree }))
    return say(`${worktree} is not a linked worktree — left alone`);
  const linked: LinkedRemoval = {
    ...removal,
    worktree,
    main,
    work: workBesidesBrief({ context, worktree }),
    detached: noBranch(branch) ? detachedHead({ context, worktree, branch }) : undefined,
  };
  return removal.dry ? reportRemoval(linked) : removeLinked(linked);
}

/** Somebody else's session there is never ours to end, nor to pull the folder from under. */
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
  const { harness } = config;
  const table = panes(exec);
  const occupant = occupantAt({ exec, registry, dir: worktree, harness, table, except });
  if (!occupant) return false;
  const { pid, name, ours } = occupant;
  const who = registry.isRegistered(pid) ? `${pidText(pid)}, ${name}` : `tmux session ${name}`;
  const why = ours
    ? `${ours} has entered it (${pidText(pid)}); leave the worktree in that session first`
    : `${harness.name} is running in it (${who}), not as a wts- session; close it first`;
  skip({ context, text: `${worktree} — ${why}` });
  return true;
}

function reapSession({
  target,
  force,
  ...options
}: ReapOptions & {
  target: { session: string; worktree?: string };
  force: boolean;
}): Result<boolean, Refusal> {
  const { context, dry } = options;
  const { exec } = context;
  const { session } = target;
  assertWorktreeSession(session);
  const check = killCheck({ context, session, force });
  if (check.isErr()) {
    skip({ context, text: `${session} — ${describeRefusal(check.error)}` });
    return ok(false);
  }
  if (!check.value) {
    info({ context, text: `${session} has no session` });
    return ok(true);
  }
  const { pid, status } = check.value;
  const worktree = target.worktree ?? sessionPath({ exec, target: session });
  if (worktree && occupiedBySomeoneElse({ context, worktree, except: session })) return ok(false);
  // Read before the kill: nothing else says which branch it was on.
  const branch = branchAt({ exec, dir: worktree });
  const killed = dry ? ok<void, Refusal>() : killSession({ context, session });
  return killed.map(() => {
    const [did, was] = dry ? ["would reap", ""] : ["reaped", "was "];
    info({ context, text: `${did} ${session} (${was}${pidText(pid)}, ${status})` });
    removeWorktree({ ...options, session, worktree, branch });
    return true;
  });
}

/** After a reboot no worktree has a session. */
function reapEmpty({ worktree, ...options }: ReapOptions & { worktree: string }): boolean {
  const { context, dry } = options;
  const { exec, config } = context;
  if (occupiedBySomeoneElse({ context, worktree })) return false;
  const branch = branchAt({ exec, dir: worktree });
  const label = labelForWorktree({
    exec,
    harness: config.harness,
    dir: worktree,
    branch: noBranch(branch) ? undefined : branch,
  });
  const text = `worktree ${label || worktree} (no session running)`;
  info({ context, text: `${dry ? "would reap" : "reaping"} ${text}` });
  const session = worktreeSessionFor(label || "unnamed");
  removeWorktree({ ...options, session, worktree, branch });
  return true;
}

/** One thing to reap: a live session, a worktree, or both. */
export type ReapTarget =
  { session: string; worktree?: string } | { session?: undefined; worktree: string };

/** Whether it got past the session checks; what a guard then keeps is an answer, not a failure. */
export function reapWorktree({
  target,
  force,
  ...options
}: ReapOptions & { target: ReapTarget; force: boolean }): Result<boolean, Refusal> {
  return target.session === undefined
    ? ok(reapEmpty({ ...options, worktree: target.worktree }))
    : reapSession({ ...options, target, force });
}
