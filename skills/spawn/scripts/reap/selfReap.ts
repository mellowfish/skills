import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Context } from "../machine/context.ts";
import { detach } from "../machine/detach.ts";
import { isWorktreeSession, sanitize } from "../machine/names.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import { info, skip } from "../machine/report.ts";
import { hasSession, ownSessionOf, panePid, sessionPath, tmuxWhy } from "../machine/tmux.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type BranchChoice, reapWorktree } from "./reap.ts";
import { type Doomed, checkSelf } from "./selfReapCheck.ts";
import { type Job, jobAnswer, writeJob } from "./selfReapJob.ts";

/** How long the reaper waits for the session's turn to end before giving up. */
export const LIMIT_MS = 5 * 60_000;
export const POLL_MS = 1000;
/** How much longer the command listens, for a last check that is still running. */
const GRACE_MS = 60_000;

/** Internal: the help leaves it out. */
export const REAPER_VERB = "self-reaper";

export interface Clock {
  now(): number;
  sleep(milliseconds: number): void;
}

/** Whether a shell command holds a self-reap that is not a dry run. */
export const runsSelfReap = (command: string) =>
  command.split(/[;|&\n]/).some((part) => {
    const words = part.split(/[\s"'`()]+/);
    const has = (word: string) => words.includes(word);
    return has("reap") && has("--self") && !has("-n") && !has("--dry-run");
  });

/** For a self-reap that was anything but a clean one of merged work. */
export function logSelfReap({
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

export interface SelfReapOptions {
  dry: boolean;
  choice?: BranchChoice;
  /** The process asking, which its session is found from. */
  pid: string;
  clock: Clock;
}

interface Asked {
  context: Context;
  options: SelfReapOptions;
  session: string;
}

interface Handoff {
  file: string;
  reaper: string;
}

function ownSession({ context: { exec }, pid }: { context: Context; pid: string }) {
  const session = ownSessionOf({ exec, pid });
  if (!session) return refuse({ reason: "NOT_IN_A_SESSION" });
  return isWorktreeSession(session)
    ? ok<string, Refusal>(session)
    : refuse({ reason: "SELF_IS_PRIMARY", session });
}

function makeJob({
  context,
  options: { choice },
  session,
  doomed,
}: Asked & { doomed: Doomed & { worktree: string } }): Result<Job, Refusal> {
  const { exec, config, accounts, registry } = context;
  const pid = panePid({ exec, target: session }) ?? "";
  const { sessionId = "" } = registry.sessionRecord(pid);
  // From the call that ran this command: by now its turn may be over, or another one started.
  const mark = config.harness.turnMark({ accounts, sessionId, matches: runsSelfReap });
  if (mark === undefined) return refuse({ reason: "NO_TURN_TO_WAIT_FOR" });
  const { worktree, branch, tip: branchTip, detachedAt } = doomed;
  return ok({ session, pid, sessionId, mark, worktree, branch, branchTip, detachedAt, choice });
}

function handOff({
  context,
  options: { clock },
  session,
  job,
  main,
}: Asked & { job: Job; main: string }): Result<Handoff, Refusal> {
  const { exec, config } = context;
  const reaper = `sessions-reaper-${sanitize(session)}`;
  if (hasSession({ exec, name: reaper }))
    return refuse({ reason: "REAPER_ALREADY_WAITING", reaper });
  const file = join(config.selfReapDir, `${session}.json`);
  writeJob({ file, job });
  const started = detach({ context, name: reaper, cwd: main, args: [REAPER_VERB, file] });
  if (started.code === 0) return ok({ file, reaper });
  rmSync(file, { force: true });
  const refusal: Refusal = { reason: "REAPER_DID_NOT_START", detail: tmuxWhy(started) };
  logSelfReap({ context, clock, session, what: `not reaped: ${describeRefusal(refusal)}` });
  return refuse(refusal);
}

/** Dies with the session when the reap happens; its exit is what wakes the session when not. */
function waitForWord({
  context,
  options: { clock },
  session,
  file,
  reaper,
}: Asked & Handoff): number {
  const until = clock.now() + LIMIT_MS + GRACE_MS;
  for (;;) {
    // Asked before the job is read, so what the job says once the reaper is gone is its last word.
    const stopped = !hasSession({ exec: context.exec, name: reaper }) || clock.now() > until;
    const { cleared, notReaped } = jobAnswer(file);
    if (cleared) return 0;
    if (stopped || notReaped !== undefined) {
      const why = notReaped ?? "the reaper stopped without saying why";
      if (notReaped === undefined)
        logSelfReap({ context, clock, session, what: `not reaped: ${why}` });
      rmSync(file, { force: true });
      context.io.out(`NOT REAPED ${session} — ${why}\n`);
      return 1;
    }
    clock.sleep(POLL_MS);
  }
}

function askReaper(asked: Asked): Result<number, Refusal> {
  const { context, options, session } = asked;
  const { dry, choice } = options;
  return safeTry<number, Refusal>(function* () {
    const at = sessionPath({ exec: context.exec, target: session });
    const doomed = yield* checkSelf({ context, session, worktree: at, choice });
    const { worktree, main } = doomed;
    if (dry) {
      const target = { session, worktree };
      const reaped = yield* reapWorktree({ context, target, force: true, dry, choice });
      return ok(reaped ? 0 : 1);
    }
    const job = yield* makeJob({ ...asked, doomed });
    const handoff = yield* handOff({ ...asked, job, main });
    const when = "once this turn ends; any new turn before then cancels it";
    info({ context, text: `${session} will be reaped ${when}` });
    return ok(waitForWord({ ...asked, ...handoff }));
  });
}

/** The command's half: check, hand off to the reaper, and wait to hear that it did not happen. */
export function reapSelf({
  context,
  options,
}: {
  context: Context;
  options: SelfReapOptions;
}): Result<number, Refusal> {
  return ownSession({ context, pid: options.pid }).map((session) =>
    askReaper({ context, options, session }).match(
      (exitCode) => exitCode,
      (refusal) => {
        skip({ context, text: `${session} — ${describeRefusal(refusal)}` });
        context.io.err("     nothing was killed or removed\n");
        return 1;
      }
    )
  );
}
