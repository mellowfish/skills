/**
 * `reap --self`: a finished worktree session removes its own worktree, branch and session.
 *
 * It cannot do that from inside. `reap` kills the session before it touches the worktree, the
 * command is a descendant of the session it would kill, and whatever a guard then kept would be
 * reported to nobody. So it is two processes, with one job file
 * between them: the reaper deletes it once the session is gone, or writes in it why it is not.
 *
 *  - The COMMAND, run by the session, makes every check while the session can still report a refusal.
 *    Then it starts the reaper and stays running, as a background command of the session, for one
 *    reason: if the reap does not happen it exits, which wakes the session to say so. When the reap
 *    does happen it dies with the session.
 *  - The REAPER, in a tmux session of its own outside the worktree, waits for the session's turn to
 *    end, checks everything again and runs the ordinary `reap`. Any new turn before the kill cancels
 *    it, and it gives up after `LIMIT_MS`.
 *
 * The reaper never waits for the command: reporting back must not hold up the reap.
 */
import { appendFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PRIMARY_PREFIX, SessionsError, WORKTREE_PREFIX, sanitize } from "./config.ts";
import { detach } from "./detach.ts";
import { branchAt } from "./folders.ts";
import type { Context, Io } from "./primary.ts";
import {
  type BranchChoice,
  branchKept,
  branchTip,
  branchVerdict,
  branchWhereabouts,
  detachedHead,
  noBranch,
  occupiedBySomeoneElse,
  reapWorktree,
  workBesidesBrief,
  workKept,
} from "./reap.ts";
import { info, skip, tmuxWhy } from "./report.ts";
import {
  type Job,
  jobAnswer,
  jobSession,
  readJob,
  writeJob,
  writeNotReaped,
} from "./selfReapJob.ts";
import { hasSession, ownSessionOf, panePid, sessionPath } from "./tmux.ts";
import { repoOfWorktree, resolvedPath, worktreesOf } from "./worktreeSupport.ts";

/** How long the reaper waits for the session's turn to end before giving up. */
export const LIMIT_MS = 5 * 60_000;
const POLL_MS = 1000;
/**
 * How long a turn stays over before it counts as over. It covers a queued message starting the next
 * turn, and gives the last reply time to reach the app before its connection goes.
 */
const QUIET_MS = 3000;
/** How long past the limit the command goes on listening, for a last check that is still running. */
const GRACE_MS = 60_000;

/** The verb the reaper runs under. Internal: the help leaves it out. */
export const REAPER_VERB = "self-reaper";

export interface Clock {
  now(): number;
  sleep(milliseconds: number): void;
}

const reaperSession = (session: string) => `sessions-reaper-${sanitize(session)}`;
const jobFile = ({ context, session }: { context: Context; session: string }) =>
  join(context.config.selfReapDir, `${session}.json`);

/** Whether a shell command holds a self-reap that is not a dry run. */
export const runsSelfReap = (command: string) =>
  command.split(/[;|&\n]/).some((part) => {
    const words = part.split(/[\s"'`()]+/);
    return (
      words.includes("reap") &&
      words.includes("--self") &&
      !words.includes("-n") &&
      !words.includes("--dry-run")
    );
  });

/** The `wts-` session this process runs under; refused anywhere else. */
function ownSession({ context, pid }: { context: Context; pid: string }): string {
  const session = ownSessionOf({
    exec: context.exec,
    pid,
    prefixes: [PRIMARY_PREFIX, WORKTREE_PREFIX],
  });
  if (!session)
    throw new SessionsError(
      "reap: --self is for a session this tool started, and this is not running in one — name the worktree with --label or --path"
    );
  if (!session.startsWith(`${WORKTREE_PREFIX}-`))
    throw new SessionsError(
      `reap: --self is for a worktree session, and this is ${session}, a folder's primary — \`sessions stop\` ends one`
    );
  return session;
}

/** What the checks found: a reason to leave everything alone, or what is about to go. */
type Check =
  | { stop: string }
  | {
      stop?: undefined;
      main: string;
      branch: string;
      tip: string;
      unmerged?: string;
      detachedAt?: undefined;
    }
  /** No branch, but a commit some ref holds; one nothing holds is a `stop`. */
  | {
      stop?: undefined;
      main: string;
      detachedAt: string;
      branch?: undefined;
      tip?: undefined;
      unmerged?: undefined;
    };

/**
 * Every guard `reap` has, asked before anything is killed. `reap` itself kills first and judges the
 * work second, which is fine from another session and would leave nobody to tell from inside.
 */
function check({
  context,
  session,
  worktree,
  choice,
}: {
  context: Context;
  session: string;
  worktree: string;
  choice?: BranchChoice;
}): Check {
  const { exec, registry } = context;
  if (!registry.isRegistered(panePid({ exec, target: session })))
    return { stop: "not registered yet; wait a few seconds and retry" };
  if (!worktree || !existsSync(join(worktree, ".git")))
    return { stop: `${worktree || "?"} is no worktree` };
  const main = repoOfWorktree({ exec, dir: worktree });
  if (
    !main ||
    !worktreesOf({ exec, repo: main }).some(
      (linked) => resolvedPath(linked.path) === resolvedPath(worktree)
    )
  )
    return { stop: `${worktree} is not a linked worktree` };
  if (occupiedBySomeoneElse({ context, worktree, except: session }))
    return { stop: "another session is in its worktree" };
  const work = workBesidesBrief({ context, worktree });
  if (!work) return { stop: `git status is unreadable in ${worktree}` };
  if (work.length) return { stop: workKept(work) };
  const branch = branchAt({ exec, dir: worktree });
  if (noBranch(branch)) {
    const detached = detachedHead({ context, worktree, branch });
    return detached.kept !== undefined
      ? { stop: detached.kept }
      : { main, detachedAt: detached.at };
  }
  const tip = branchTip({ exec, main, branch });
  if (branchKept(branch)) return { main, branch, tip };
  const verdict = branchVerdict({ context, main, branch });
  if (verdict.merged) return { main, branch, tip };
  if (!choice)
    return {
      stop: `branch ${branch} is not merged (${verdict.why}); ${branchWhereabouts({ context, main, branch })} — ask, then pass --delete-branch to delete the local one too, or --keep-branch`,
    };
  return { main, branch, tip, unmerged: verdict.why };
}

const refuse = ({ context, session, why }: { context: Context; session: string; why: string }) => {
  skip({ context, text: `${session} — ${why}` });
  context.io.err("     nothing was killed or removed\n");
  return 1;
};

/** The command half: check, hand off, then wait for word that the reap did not happen. */
export function reapSelf({
  context,
  ...options
}: {
  context: Context;
  dry: boolean;
  choice?: BranchChoice;
  pid: string;
  clock: Clock;
}): number {
  const { exec, config, registry, accounts } = context;
  const session = ownSession({ context, pid: options.pid });
  const pid = panePid({ exec, target: session });
  const { sessionId } = registry.sessionRecord(pid);
  const worktree = sessionPath({ exec, target: session });
  const checked = check({ context, session, worktree, choice: options.choice });
  if (checked.stop !== undefined) return refuse({ context, session, why: checked.stop });
  if (options.dry)
    return reapWorktree({
      context,
      target: { session, worktree },
      force: true,
      dry: true,
      branch: options.choice,
    })
      ? 0
      : 1;

  // From the call that ran this command, since by now its turn may be over or another one started.
  const mark = config.harness.turnMark({ accounts, sessionId, matches: runsSelfReap });
  if (mark === undefined)
    return refuse({
      context,
      session,
      why: "its transcript shows no call of its own that ran this, so nothing can tell which turn to wait for — ask the session to reap itself rather than typing the command",
    });
  const reaper = reaperSession(session);
  if (hasSession({ exec, name: reaper }))
    return refuse({ context, session, why: `${reaper} is already waiting to reap it` });
  const job: Job = {
    session,
    pid,
    sessionId,
    mark,
    worktree,
    branch: checked.branch,
    branchTip: checked.tip,
    detachedAt: checked.detachedAt,
    choice: options.choice,
  };
  const file = jobFile({ context, session });
  writeJob({ file, job });
  const result = detach({ context, name: reaper, cwd: checked.main, args: [REAPER_VERB, file] });
  if (result.code !== 0) {
    rmSync(file, { force: true });
    const why = `the reaper did not start: ${tmuxWhy(result)}`;
    log({ context, clock: options.clock, session, what: `not reaped: ${why}` });
    return refuse({ context, session, why });
  }
  info({
    context,
    text: `${session} will be reaped once this turn ends; any new turn before then cancels it`,
  });

  const until = options.clock.now() + LIMIT_MS + GRACE_MS;
  for (;;) {
    // Asked before the job is read, so what the job says once the reaper is gone is its last word.
    const stopped = !hasSession({ exec, name: reaper }) || options.clock.now() > until;
    const answer = jobAnswer(file);
    // The session is killed and this process is only outliving it.
    if (answer.cleared) return 0;
    if (stopped || answer.notReaped !== undefined) {
      const why = answer.notReaped ?? "the reaper stopped without saying why";
      if (answer.notReaped === undefined)
        log({ context, clock: options.clock, session, what: `not reaped: ${why}` });
      rmSync(file, { force: true });
      context.io.out(`NOT REAPED ${session} — ${why}\n`);
      return 1;
    }
    options.clock.sleep(POLL_MS);
  }
}

/** One line in the log, for a self-reap that was anything but a clean one of merged work. */
function log({
  context,
  clock,
  session,
  what,
}: {
  context: Context;
  clock: Clock;
  session: string;
  what: string;
}) {
  const line = `${new Date(clock.now()).toISOString()} ${session} ${what.replace(/\s*\n\s*/g, "; ")}\n`;
  try {
    appendFileSync(context.config.selfReapLog, line);
  } catch {
    // An unwritable log is no reason to leave the reap half done.
  }
}

/**
 * The reaper half. `fresh` reads the machine again, since the registry is a snapshot and the checks
 * that count are the ones made just before the kill.
 */
export function selfReaper({
  file,
  fresh,
  clock,
}: {
  file: string;
  fresh: (io: Io) => Context;
  clock: Clock;
}): number {
  const read = readJob(file);
  const session = jobSession(file);
  let said = "";
  const io: Io = { out: (text) => void (said += text), err: (text) => void (said += text) };
  let context = fresh(io);
  const { harness } = context.config;
  const giveUp = (why: string) => {
    log({ context, clock, session, what: `not reaped: ${why}` });
    writeNotReaped({ file, why: why.trim() });
    return 1;
  };
  if (!read.job) return giveUp(`refused: ${read.unreadable}`);
  const { job } = read;
  const turn = () =>
    harness.turnSince({ accounts: context.accounts, sessionId: job.sessionId, mark: job.mark });
  const cancelled = "cancelled: a new turn started before the reap";
  try {
    const until = clock.now() + LIMIT_MS;
    let endedAt: number | undefined;
    for (;;) {
      const state = turn();
      if (state === "new-turn") return giveUp(cancelled);
      if (state === "ended") {
        endedAt ??= clock.now();
        if (clock.now() - endedAt >= QUIET_MS) break;
      } else endedAt = undefined;
      if (clock.now() >= until)
        return giveUp(`timed out: the turn did not end within ${LIMIT_MS / 60_000} minutes`);
      if (!hasSession({ exec: context.exec, name: session }))
        return giveUp("its session ended by itself");
      clock.sleep(POLL_MS);
    }

    context = fresh(io);
    // The same process on the same conversation: a restart or a /clear since is somebody using it.
    const pid = panePid({ exec: context.exec, target: session });
    if (pid !== job.pid || context.registry.sessionRecord(pid).sessionId !== job.sessionId)
      return giveUp("cancelled: the session was restarted or cleared before the reap");
    const checked = check({ context, session, worktree: job.worktree, choice: job.choice });
    if (checked.stop !== undefined) return giveUp(`refused at the last check: ${checked.stop}`);
    if (
      checked.branch !== job.branch ||
      checked.detachedAt !== job.detachedAt ||
      (checked.unmerged && checked.tip !== job.branchTip)
    )
      return giveUp(
        "refused at the last check: its branch or commit changed since the reap was asked for"
      );
    if (turn() !== "ended") return giveUp(cancelled);

    if (checked.unmerged)
      log({
        context,
        clock,
        session,
        what: `reaping with branch ${checked.branch} unmerged (${checked.unmerged}): ${job.choice === "delete" ? "deleting" : "keeping"} it, last commit ${checked.tip}, repo ${checked.main}`,
      });
    said = "";
    // `force` answers the busy check only: the session reads busy because the command half is a
    // background command of its own, and the transcript has just said its turn is over.
    reapWorktree({
      context,
      target: { session, worktree: job.worktree },
      force: true,
      dry: false,
      branch: job.choice,
    });
    if (hasSession({ exec: context.exec, name: session }))
      return giveUp(`reap refused: ${said.trim()}`);
    const left = [
      existsSync(join(job.worktree, ".git")) && "its worktree",
      checked.branch &&
        !branchKept(checked.branch) &&
        job.choice !== "keep" &&
        branchTip({ exec: context.exec, main: checked.main, branch: checked.branch }) &&
        `branch ${checked.branch}`,
    ].filter(Boolean);
    if (left.length)
      log({ context, clock, session, what: `reaped, but ${left.join(" and ")} stayed: ${said}` });
    rmSync(file, { force: true });
    return left.length ? 1 : 0;
  } catch (error) {
    const why = `failed: ${error instanceof Error ? error.message : String(error)}`;
    if (!hasSession({ exec: context.exec, name: session })) {
      log({ context, clock, session, what: `the session is gone, but its reap ${why}` });
      rmSync(file, { force: true });
      return 1;
    }
    return giveUp(why);
  }
}
