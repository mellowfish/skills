import { rmSync } from "node:fs";
import { type TurnState } from "../harness/index.ts";
import { branchTip, isGit } from "../lib/git.ts";
import { type Context, type Io } from "../machine/context.ts";
import { type Refusal, describeRefusal } from "../machine/refusal.ts";
import { hasSession, panePid } from "../machine/tmux.ts";
import { type Result, err, ok, safeTry } from "../shared/result.ts";
import { isReviewBranch } from "./branchVerdict.ts";
import { reapWorktree } from "./reap.ts";
import { type Clock, LIMIT_MS, POLL_MS, logSelfReap } from "./selfReap.ts";
import { type Doomed, checkSelf } from "./selfReapCheck.ts";
import { type Job, jobSession, readJob, writeNotReaped } from "./selfReapJob.ts";

/** Covers a queued message starting the next turn, and the last reply reaching the app. */
const QUIET_MS = 3000;

type FreshContext = (io: Io) => Result<Context, Refusal>;

/** Why a reap was called off, in the words the session is told. */
interface CalledOff {
  reason: "CALLED_OFF";
  why: string;
}

const callOff = (why: string) => err<never, CalledOff>({ reason: "CALLED_OFF", why });
const NEW_TURN = "cancelled: a new turn started before the reap";

interface Reaping {
  job: Job;
  session: string;
  clock: Clock;
  /** What the reap has said so far, as the only one there to hear it. */
  heard: { said: string };
}

interface InContext extends Reaping {
  context: Context;
}

const turnOf = ({ context: { accounts, config }, job }: InContext): TurnState =>
  config.harness.turnSince({ accounts, sessionId: job.sessionId, mark: job.mark });

function waitForTurnEnd(reaping: InContext): Result<void, CalledOff> {
  const { context, session, clock } = reaping;
  const until = clock.now() + LIMIT_MS;
  let endedAt: number | undefined;
  for (;;) {
    const state = turnOf(reaping);
    if (state === "new-turn") return callOff(NEW_TURN);
    endedAt = state === "ended" ? (endedAt ?? clock.now()) : undefined;
    if (endedAt !== undefined && clock.now() - endedAt >= QUIET_MS) return ok();
    if (clock.now() >= until)
      return callOff(`timed out: the turn did not end within ${LIMIT_MS / 60_000} minutes`);
    if (!hasSession({ exec: context.exec, name: session }))
      return callOff("its session ended by itself");
    clock.sleep(POLL_MS);
  }
}

/** The checks that count, made just before the kill. */
function lastCheck(reaping: InContext): Result<Doomed, CalledOff> {
  const { context, job, session } = reaping;
  const pid = panePid({ exec: context.exec, target: session });
  // A restart or a /clear since is somebody using it.
  if (pid !== job.pid || context.registry.sessionRecord(pid).sessionId !== job.sessionId)
    return callOff("cancelled: the session was restarted or cleared before the reap");
  const { worktree, choice } = job;
  return checkSelf({ context, session, worktree, choice })
    .orElse((refusal) => callOff(`refused at the last check: ${describeRefusal(refusal)}`))
    .andThen((doomed): Result<Doomed, CalledOff> => {
      const { branch, detachedAt, unmerged, tip } = doomed;
      const changed =
        branch !== job.branch ||
        detachedAt !== job.detachedAt ||
        (unmerged && tip !== job.branchTip);
      if (changed)
        return callOff(
          "refused at the last check: its branch or commit changed since the reap was asked for"
        );
      return turnOf(reaping) === "ended" ? ok(doomed) : callOff(NEW_TURN);
    });
}

const noteOf = ({ job: { choice }, doomed }: InContext & { doomed: Doomed }) =>
  `reaping with branch ${doomed.branch} unmerged (${doomed.unmerged}): ${choice === "delete" ? "deleting" : "keeping"} it, last commit ${doomed.tip ?? ""}, repo ${doomed.main}`;

function whatStayed({ context, job, doomed }: InContext & { doomed: Doomed }): string[] {
  const { main, branch } = doomed;
  const branchDue = branch && !isReviewBranch(branch) && job.choice !== "keep";
  const branchStayed = branchDue && branchTip({ exec: context.exec, main, branch });
  return [
    ...(isGit(job.worktree) ? ["its worktree"] : []),
    ...(branchStayed ? [`branch ${branch}`] : []),
  ];
}

function reapNow(reaping: InContext & { doomed: Doomed }): Result<number, CalledOff> {
  const { context, job, session, clock, heard, doomed } = reaping;
  if (doomed.unmerged) logSelfReap({ context, clock, session, what: noteOf(reaping) });
  heard.said = "";
  const { worktree, choice } = job;
  // Forced past `busy` only: the waiting command keeps it busy, and its turn has just ended.
  const target = { session, worktree };
  const reaped = reapWorktree({ context, target, force: true, dry: false, choice });
  if (reaped.isErr()) throw new Error(describeRefusal(reaped.error));
  if (hasSession({ exec: context.exec, name: session }))
    return callOff(`reap refused: ${heard.said.trim()}`);
  const stayed = whatStayed(reaping);
  if (!stayed.length) return ok(0);
  const what = `reaped, but ${stayed.join(" and ")} stayed: ${heard.said}`;
  logSelfReap({ context, clock, session, what });
  return ok(1);
}

/** Reads the machine again after the wait: the registry is a snapshot. */
function reapJob({ fresh, ...reaping }: InContext & { fresh: () => Context }) {
  return safeTry<number, CalledOff>(function* () {
    yield* waitForTurnEnd(reaping);
    const now = { ...reaping, context: fresh() };
    const doomed = yield* lastCheck(now);
    return reapNow({ ...now, doomed });
  });
}

/** Says why in the job, for the waiting command to pass on. */
function giveUp({
  file,
  why,
  ...log
}: { file: string; why: string } & Omit<Parameters<typeof logSelfReap>[0], "what">): number {
  logSelfReap({ ...log, what: `not reaped: ${why}` });
  writeNotReaped({ file, why: why.trim() });
  return 1;
}

function orThrow<T>(result: Result<T, Refusal>): T {
  if (result.isErr()) throw new Error(describeRefusal(result.error));
  return result.value;
}

/** The reaper's half, in a tmux session of its own. */
export function selfReaper({
  file,
  fresh,
  clock,
}: {
  file: string;
  fresh: FreshContext;
  clock: Clock;
}): Result<number, Refusal> {
  const read = readJob(file);
  const session = jobSession(file);
  const heard = { said: "" };
  const hear = (text: string) => void (heard.said += text);
  const io: Io = { out: hear, err: hear };
  return fresh(io).map((context) => {
    const stop = (why: string) => giveUp({ file, why, context, clock, session });
    if (read.isErr()) return stop(`refused: ${describeRefusal(read.error)}`);
    const reaping = { context, session, clock, heard, job: read.value };
    // Nobody is there to see it fail, so anything at all that goes wrong is said in the session.
    try {
      const reaped = reapJob({ ...reaping, fresh: () => orThrow(fresh(io)) });
      if (reaped.isErr()) return stop(reaped.error.why);
      rmSync(file, { force: true });
      return reaped.value;
    } catch (error) {
      const why = `failed: ${error instanceof Error ? error.message : String(error)}`;
      if (hasSession({ exec: context.exec, name: session })) return stop(why);
      logSelfReap({ context, clock, session, what: `the session is gone, but its reap ${why}` });
      rmSync(file, { force: true });
      return 1;
    }
  });
}
