import { branchAt, isGit, repoOfWorktree } from "../lib/git.ts";
import { isDir } from "../lib/paths.ts";
import { type AccountChoice, resolveAccount } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { assertWorktreeSession, labelOf } from "../machine/names.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import {
  type Outcome,
  type Planned,
  argvLine,
  done,
  failed,
  paren,
  skipped,
} from "../machine/report.ts";
import {
  type Running,
  continuesByDefault,
  killCheck,
  killSession,
  launch,
  launchArgv,
  moveNotes,
  pidText,
  runningAccount,
  stopSession,
} from "../machine/sessionProcess.ts";
import { hasSession, panePid, sessionPath, tmuxWhy } from "../machine/tmux.ts";
import { type RestartOptions } from "../primary/restart.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { rememberAccount, worktreeAccount } from "./account.ts";
import { hookPlan, runWorktreeCreated } from "./hook.ts";

export function planStopWorktrees({
  context,
  sessions,
  ...options
}: {
  context: Context;
  sessions: string[];
  force: boolean;
  dry: boolean;
}): Planned[] {
  return sessions.map((session) => {
    assertWorktreeSession(session);
    return { session, run: () => stopSession({ context, session, ...options }) };
  });
}

interface Restart {
  context: Context;
  session: string;
  options: RestartOptions;
}

interface Ready extends Restart {
  dir: string;
  account: AccountChoice["account"];
  running: Running;
}

/** Every refusal is found here, before anything is killed. */
function readyToRestart({
  context,
  session,
  options,
}: Restart): Result<Pick<Ready, "dir" | "account" | "running">, Refusal> {
  const { exec } = context;
  const { account: explicit, force } = options;
  if (!hasSession({ exec, name: session })) return refuse({ reason: "NO_SUCH_SESSION" });
  const dir = sessionPath({ exec, target: session });
  // Even with --force: there is no folder to launch in.
  if (!dir || !isDir(dir)) return refuse({ reason: "WORKTREE_GONE", path: dir });
  if (!isGit(dir)) return refuse({ reason: "WORKTREE_IS_RESIDUE", path: dir });
  const pid = panePid({ exec, target: session });
  const running = runningAccount({ context, pid });
  return worktreeAccount({ context, worktree: dir, explicit, running }).andThen(({ account }) =>
    killCheck({ context, session, force, then: " to restart anyway" }).andThen(
      (running): Result<Pick<Ready, "dir" | "account" | "running">, Refusal> =>
        running ? ok({ dir, account, running }) : refuse({ reason: "NO_SUCH_SESSION" })
    )
  );
}

function furnish({ context, session, dir: worktree, account }: Ready) {
  const { exec } = context;
  const repo = repoOfWorktree({ exec, dir: worktree });
  if (!repo) return;
  const at = branchAt({ exec, dir: worktree });
  const branch = at === "HEAD" || at === "?" ? "" : at;
  runWorktreeCreated({ context, worktree, repo, account, label: labelOf(session), branch });
}

function relaunch({
  context,
  session,
  dir,
  account,
  argv,
}: Ready & { argv: string[] }): Outcome | undefined {
  const killed = killSession({ context, session });
  if (killed.isErr() && hasSession({ exec: context.exec, name: session })) {
    const what = describeRefusal(killed.error);
    return failed({
      context,
      session,
      what,
      retry: `sessions restart --label ${labelOf(session)}`,
    });
  }
  context.config.harness.prepareWorktree({ context, worktree: dir, account, session });
  const retry = `sessions resume --path ${dir}`;
  const result = launch({ context, session, dir, argv, retry });
  if (result.code !== 0) {
    const what = `killed, but it did not come back up: ${tmuxWhy(result)}`;
    return failed({ context, session, what, retry });
  }
  rememberAccount({ context, worktree: dir, account });
  return undefined;
}

/** It keeps its own name, whatever label its branch would give now. */
function restartWorktree(ready: Ready): Outcome {
  const { context, session, dir, account, running, options } = ready;
  const { prompt, extra, dry } = options;
  const continueConversation = continuesByDefault(extra);
  const line = { account, dir, name: labelOf(session), continueConversation, extra, prompt };
  const argv = launchArgv({ context, ...line });
  const was = runningAccount({ context, pid: running.pid });
  const moved = moveNotes({ was, to: account, continueConversation });
  const { pid, status } = running;
  if (dry)
    return done({
      context,
      text: `would restart ${session}${paren(pidText(pid), status)}`,
      details: [`in ${dir}`, ...hookPlan({ context, worktree: dir }), ...moved, argvLine(argv)],
    });
  // Before the kill, so a hook that hangs does not leave the session down.
  furnish(ready);
  const text = `restarted ${session}${paren(`was ${pidText(pid)}`, status)}`;
  return relaunch({ ...ready, argv }) ?? done({ context, text, details: moved });
}

const GONE_ADVICE = [
  "recreate it on its branch (git worktree add --lock --reason …), then restart",
  "the transcript survives in projects/ under its account folder; anything uncommitted in the directory does not",
];

function planOne(restart: Restart): Planned {
  const { context, session } = restart;
  assertWorktreeSession(session);
  const dir = sessionPath({ exec: context.exec, target: session });
  return readyToRestart(restart).match<Planned>(
    (ready) => ({ session, dir, run: () => ok(restartWorktree({ ...restart, ...ready })) }),
    (refusal) => {
      const details = refusal.reason === "WORKTREE_GONE" ? GONE_ADVICE : [];
      const reason = describeRefusal(refusal);
      return { session, dir, run: () => ok(skipped({ context, session, reason, details })) };
    }
  );
}

export function planRestartWorktrees({
  context,
  sessions,
  options,
}: {
  context: Context;
  sessions: string[];
  options: RestartOptions;
}): Result<Planned[], Refusal> {
  const { accounts, exec, config } = context;
  if (options.prompt && sessions.length !== 1)
    return refuse({ reason: "RESTART_PROMPT_NEEDS_ONE" });
  return safeTry<Planned[], Refusal>(function* () {
    // A typo in --account must leave every session alone, not only the ones it is tried on.
    if (options.account && sessions.length)
      yield* resolveAccount({ accounts, exec, explicit: options.account, dir: config.home });
    return ok(sessions.map((session) => planOne({ context, session, options })));
  });
}
