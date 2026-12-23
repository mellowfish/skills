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
import fs from "node:fs";
import path from "node:path";
import { envWords } from "./accounts.ts";
import { PRIMARY_PREFIX, SessionsError, WORKTREE_PREFIX, sanitize } from "./config.ts";
import { branchAt } from "./folders.ts";
import type { Ctx, Io } from "./primary.ts";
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
import { hasSession, ownSessionOf, panePid, sessionPath } from "./tmux.ts";
import { norm, repoOfWorktree, worktreesOf } from "./worktree-support.ts";
import { writeFileAtomic } from "./write-file.ts";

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

/** What `reap --self` hands the reaper. */
interface Job {
  sess: string;
  pid: string;
  sessionId: string;
  /** Where the transcript records this command being run; anything after it is judged. */
  mark: number;
  wt: string;
  /** The branch and its tip; or, detached, the commit alone. */
  br?: string;
  tip?: string;
  detachedAt?: string;
  choice?: BranchChoice;
  /** Why the reap did not happen, written by the reaper as its last word. */
  notReaped?: string;
}

export interface Clock {
  now(): number;
  sleep(ms: number): void;
}

const reaperSession = (sess: string) => `sessions-reaper-${sanitize(sess)}`;
const jobFile = (ctx: Ctx, sess: string) => path.join(ctx.cfg.selfReapDir, `${sess}.json`);

/** The job as it stands, or undefined once the reaper has cleared it. */
function readJob(file: string): Job | undefined {
  if (!fs.existsSync(file)) return undefined;
  return JSON.parse(fs.readFileSync(file, "utf8")) as Job;
}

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
function ownSession(ctx: Ctx, pid: string): string {
  const sess = ownSessionOf(ctx.exec, pid, [PRIMARY_PREFIX, WORKTREE_PREFIX]);
  if (!sess)
    throw new SessionsError(
      "reap: --self is for a session this tool started, and this is not running in one — name the worktree with --label or --path"
    );
  if (!sess.startsWith(`${WORKTREE_PREFIX}-`))
    throw new SessionsError(
      `reap: --self is for a worktree session, and this is ${sess}, a folder's primary — \`sessions stop\` ends one`
    );
  return sess;
}

/** What the checks found: a reason to leave everything alone, or what is about to go. */
type Check =
  | { stop: string }
  | {
      stop?: undefined;
      main: string;
      br: string;
      tip: string;
      unmerged?: string;
      detachedAt?: undefined;
    }
  /** No branch, but a commit some ref holds; one nothing holds is a `stop`. */
  | {
      stop?: undefined;
      main: string;
      detachedAt: string;
      br?: undefined;
      tip?: undefined;
      unmerged?: undefined;
    };

/**
 * Every guard `reap` has, asked before anything is killed. `reap` itself kills first and judges the
 * work second, which is fine from another session and would leave nobody to tell from inside.
 */
function check(ctx: Ctx, sess: string, wt: string, choice?: BranchChoice): Check {
  const { exec, reg } = ctx;
  if (!reg.isRegistered(panePid(exec, sess)))
    return { stop: "not registered yet; wait a few seconds and retry" };
  if (!wt || !fs.existsSync(path.join(wt, ".git"))) return { stop: `${wt || "?"} is no worktree` };
  const main = repoOfWorktree(exec, wt);
  if (!main || !worktreesOf(exec, main).some((w) => norm(w.path) === norm(wt)))
    return { stop: `${wt} is not a linked worktree` };
  if (occupiedBySomeoneElse(ctx, wt, sess)) return { stop: "another session is in its worktree" };
  const work = workBesidesBrief(ctx, wt);
  if (!work) return { stop: `git status is unreadable in ${wt}` };
  if (work.length) return { stop: workKept(work) };
  const br = branchAt(exec, wt);
  if (noBranch(br)) {
    const h = detachedHead(ctx, wt, br);
    return h.kept !== undefined ? { stop: h.kept } : { main, detachedAt: h.at };
  }
  const tip = branchTip(exec, main, br);
  if (branchKept(br)) return { main, br, tip };
  const v = branchVerdict(ctx, main, br);
  if (v.merged) return { main, br, tip };
  if (!choice)
    return {
      stop: `branch ${br} is not merged (${v.why}); ${branchWhereabouts(ctx, main, br)} — ask, then pass --delete-branch to delete the local one too, or --keep-branch`,
    };
  return { main, br, tip, unmerged: v.why };
}

const refuse = (ctx: Ctx, sess: string, why: string) => {
  skip(ctx, `${sess} — ${why}`);
  ctx.io.err("     nothing was killed or removed\n");
  return 1;
};

/** The command half: check, hand off, then wait for word that the reap did not happen. */
export function reapSelf(
  ctx: Ctx,
  o: { dry: boolean; choice?: BranchChoice; pid: string; clock: Clock }
): number {
  const { exec, cfg, reg, accts } = ctx;
  const sess = ownSession(ctx, o.pid);
  const pid = panePid(exec, sess);
  const { sessionId } = reg.sessionRec(pid);
  const wt = sessionPath(exec, sess);
  const c = check(ctx, sess, wt, o.choice);
  if (c.stop !== undefined) return refuse(ctx, sess, c.stop);
  if (o.dry)
    return reapWorktree(ctx, { sess, wt }, { force: true, dry: true, branch: o.choice }) ? 0 : 1;

  // From the call that ran this command, since by now its turn may be over or another one started.
  const mark = cfg.harness.turnMark(accts, sessionId, runsSelfReap);
  if (mark === undefined)
    return refuse(
      ctx,
      sess,
      "its transcript shows no call of its own that ran this, so nothing can tell which turn to wait for — ask the session to reap itself rather than typing the command"
    );
  const reaper = reaperSession(sess);
  if (hasSession(exec, reaper)) return refuse(ctx, sess, `${reaper} is already waiting to reap it`);
  const job: Job = {
    sess,
    pid,
    sessionId,
    mark,
    wt,
    br: c.br,
    tip: c.tip,
    detachedAt: c.detachedAt,
    choice: o.choice,
  };
  const file = jobFile(ctx, sess);
  fs.mkdirSync(cfg.selfReapDir, { recursive: true });
  writeFileAtomic(file, `${JSON.stringify(job)}\n`);
  // The tmux server's environment is whatever first started it, so what the checks above relied on
  // goes along: a PATH that finds git, gh and node, where this tool's files are, and the account.
  const { unset, set } = cfg.harness.accountEnv(cfg.harness.defaultAccountDir());
  const own = Object.entries(cfg.env).flatMap(([k, v]) =>
    v && (k === "PATH" || k.startsWith("SESSIONS_")) ? [[k, v]] : []
  );
  const words = envWords({ unset, set: { ...set, ...Object.fromEntries(own) } });
  const r = exec.run("tmux", [
    "new-session",
    "-d",
    "-s",
    reaper,
    "-c",
    c.main,
    ...words,
    cfg.launcher,
    REAPER_VERB,
    file,
  ]);
  if (r.code !== 0) {
    fs.rmSync(file, { force: true });
    const why = `the reaper did not start: ${tmuxWhy(r)}`;
    log(ctx, o.clock, sess, `not reaped: ${why}`);
    return refuse(ctx, sess, why);
  }
  info(ctx, `${sess} will be reaped once this turn ends; any new turn before then cancels it`);

  const until = o.clock.now() + LIMIT_MS + GRACE_MS;
  for (;;) {
    // Asked before the job is read, so what the job says once the reaper is gone is its last word.
    const stopped = !hasSession(exec, reaper) || o.clock.now() > until;
    const left = readJob(file);
    // The session is killed and this process is only outliving it.
    if (!left) return 0;
    if (stopped || left.notReaped !== undefined) {
      const why = left.notReaped ?? "the reaper stopped without saying why";
      if (left.notReaped === undefined) log(ctx, o.clock, sess, `not reaped: ${why}`);
      fs.rmSync(file, { force: true });
      ctx.io.out(`NOT REAPED ${sess} — ${why}\n`);
      return 1;
    }
    o.clock.sleep(POLL_MS);
  }
}

/** One line in the log, for a self-reap that was anything but a clean one of merged work. */
function log(ctx: Ctx, clock: Clock, sess: string, what: string) {
  const line = `${new Date(clock.now()).toISOString()} ${sess} ${what.replace(/\s*\n\s*/g, "; ")}\n`;
  try {
    fs.appendFileSync(ctx.cfg.selfReapLog, line);
  } catch {
    // An unwritable log is no reason to leave the reap half done.
  }
}

/**
 * The reaper half. `fresh` reads the machine again, since the registry is a snapshot and the checks
 * that count are the ones made just before the kill.
 */
export function selfReaper(file: string, fresh: (io: Io) => Ctx, clock: Clock): number {
  const job = JSON.parse(fs.readFileSync(file, "utf8")) as Job;
  const { sess } = job;
  let said = "";
  const io: Io = { out: (s) => void (said += s), err: (s) => void (said += s) };
  let ctx = fresh(io);
  const { harness } = ctx.cfg;
  const giveUp = (why: string) => {
    log(ctx, clock, sess, `not reaped: ${why}`);
    writeFileAtomic(file, `${JSON.stringify({ ...job, notReaped: why.trim() })}\n`);
    return 1;
  };
  const turn = () => harness.turnSince(ctx.accts, job.sessionId, job.mark);
  const cancelled = "cancelled: a new turn started before the reap";
  try {
    const until = clock.now() + LIMIT_MS;
    let endedAt: number | undefined;
    for (;;) {
      const t = turn();
      if (t === "new-turn") return giveUp(cancelled);
      if (t === "ended") {
        endedAt ??= clock.now();
        if (clock.now() - endedAt >= QUIET_MS) break;
      } else endedAt = undefined;
      if (clock.now() >= until)
        return giveUp(`timed out: the turn did not end within ${LIMIT_MS / 60_000} minutes`);
      if (!hasSession(ctx.exec, sess)) return giveUp("its session ended by itself");
      clock.sleep(POLL_MS);
    }

    ctx = fresh(io);
    // The same process on the same conversation: a restart or a /clear since is somebody using it.
    const pid = panePid(ctx.exec, sess);
    if (pid !== job.pid || ctx.reg.sessionRec(pid).sessionId !== job.sessionId)
      return giveUp("cancelled: the session was restarted or cleared before the reap");
    const c = check(ctx, sess, job.wt, job.choice);
    if (c.stop !== undefined) return giveUp(`refused at the last check: ${c.stop}`);
    if (c.br !== job.br || c.detachedAt !== job.detachedAt || (c.unmerged && c.tip !== job.tip))
      return giveUp(
        "refused at the last check: its branch or commit changed since the reap was asked for"
      );
    if (turn() !== "ended") return giveUp(cancelled);

    if (c.unmerged)
      log(
        ctx,
        clock,
        sess,
        `reaping with branch ${c.br} unmerged (${c.unmerged}): ${job.choice === "delete" ? "deleting" : "keeping"} it, last commit ${c.tip}, repo ${c.main}`
      );
    said = "";
    // `force` answers the busy check only: the session reads busy because the command half is a
    // background command of its own, and the transcript has just said its turn is over.
    reapWorktree(ctx, { sess, wt: job.wt }, { force: true, dry: false, branch: job.choice });
    if (hasSession(ctx.exec, sess)) return giveUp(`reap refused: ${said.trim()}`);
    const left = [
      fs.existsSync(path.join(job.wt, ".git")) && "its worktree",
      c.br &&
        !branchKept(c.br) &&
        job.choice !== "keep" &&
        branchTip(ctx.exec, c.main, c.br) &&
        `branch ${c.br}`,
    ].filter(Boolean);
    if (left.length) log(ctx, clock, sess, `reaped, but ${left.join(" and ")} stayed: ${said}`);
    fs.rmSync(file, { force: true });
    return left.length ? 1 : 0;
  } catch (e) {
    const why = `failed: ${e instanceof Error ? e.message : String(e)}`;
    if (!hasSession(ctx.exec, sess)) {
      log(ctx, clock, sess, `the session is gone, but its reap ${why}`);
      fs.rmSync(file, { force: true });
      return 1;
    }
    return giveUp(why);
  }
}
