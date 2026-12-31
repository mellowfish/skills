import { worktreesOf } from "../lib/git.ts";
import { isDir, tilde } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { dirFlag, nameFor } from "../machine/folders.ts";
import { isPrimarySession } from "../machine/names.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import {
  type Outcome,
  type Planned,
  argvLine,
  done,
  failed,
  left,
  paren,
  skipped,
} from "../machine/report.ts";
import {
  type Running,
  accountNote,
  continuesByDefault,
  killCheck,
  killSession,
  launch,
  moveNotes,
  pidText,
  runningAccount,
  stopSession,
} from "../machine/sessionProcess.ts";
import { tmuxWhy } from "../machine/tmux.ts";
import { Result, ok } from "../shared/result.ts";
import { type PrimaryLaunch, primaryAccountChoice, primaryLine, sharedCheckout } from "./start.ts";
import { type Named, type Target } from "./targets.ts";

/** Only a stop takes a folder off the roster: a session merely absent is still meant to be there. */
function forgetPrimary({ context: { exec, roster }, dir, session }: { context: Context } & Target) {
  const forgotten = roster.forgetPrimary({ dir, session });
  if (forgotten && worktreesOf({ exec, repo: forgotten }).length)
    roster.keepForWorktrees(forgotten);
}

export function planStop({
  context,
  targets,
  ...options
}: {
  context: Context;
  targets: Named[];
  force: boolean;
  dry: boolean;
}): Result<Planned[], Refusal> {
  const planOne = ({ dir, session }: Named): Result<Planned, Refusal> => {
    if (!session) {
      const shown = tilde({ config: context.config, path: dir });
      const text = `${shown} has no session — nothing to stop`;
      return ok({ session: shown, dir, run: () => ok(left({ context, text })) });
    }
    if (!isPrimarySession(session)) return refuse({ reason: "NOT_A_PRIMARY_SESSION", session });
    const forgotten = () => forgetPrimary({ context, dir, session });
    return ok({ session, run: () => stopSession({ context, session, ...options, forgotten }) });
  };
  return Result.combine(targets.map(planOne));
}

export interface RestartOptions {
  force: boolean;
  dry: boolean;
  account?: string;
  prompt?: string;
  extra: string[];
}

interface Restart extends PrimaryLaunch {
  context: Context;
  target: Target;
  account: string;
  dry: boolean;
  /** What it replaces; absent when nothing is running. */
  running?: Running;
}

type Relaunch = Restart & { line: ReturnType<typeof primaryLine> };

function dryRestart({
  context,
  target,
  account,
  running,
  continueConversation,
  line: { name, argv },
}: Relaunch): Outcome {
  const was = runningAccount({ context, pid: running?.pid });
  return done({
    context,
    text: running
      ? `would restart ${target.session}${paren(pidText(running.pid), running.status)}`
      : `would start ${target.session}${paren(accountNote({ context, account }))}`,
    details: [
      `in ${target.dir}, named "${name}"`,
      ...moveNotes({ was, to: account, continueConversation }),
      argvLine(argv),
    ],
  });
}

function relaunch({
  context,
  target: { dir, session },
  account,
  running,
  continueConversation,
  line: { argv },
}: Relaunch): Outcome {
  const others = context.registry.inCwd({ dir, exceptPid: running?.pid }).length;
  const retry = `sessions resume ${dirFlag({ context, dir })}`;
  const result = launch({ context, session, dir, argv, retry });
  if (result.code !== 0) {
    const how = running ? "killed, but it did not come back up" : "tmux new-session failed";
    return failed({ context, session, what: `${how}: ${tmuxWhy(result)}`, retry });
  }
  if (!context.accounts.implicit) context.roster.setAccount({ dir, account });
  const was = runningAccount({ context, pid: running?.pid });
  return done({
    context,
    text: running
      ? `restarted ${session}${paren(`was ${pidText(running.pid)}`, running.status)}`
      : `started ${session}${paren(accountNote({ context, account }))}`,
    details: [...moveNotes({ was, to: account, continueConversation }), ...sharedCheckout(others)],
  });
}

function restart(options: Restart): Result<Outcome, Refusal> {
  const { dry, running, ...launching } = options;
  const { context, target } = launching;
  // Before the kill: the record holding the session's current name goes with its process.
  const line = primaryLine(launching);
  if (dry) return ok(dryRestart({ ...options, line }));
  const killed = running ? killSession({ context, session: target.session }) : ok<void, Refusal>();
  return killed.map(() => relaunch({ ...options, line }));
}

/** Everything that can refuse is found here, before anything is killed. */
export function planRestart({
  context,
  targets,
  force,
  account: explicit,
  ...options
}: { context: Context; targets: Target[] } & RestartOptions): Result<Planned[], Refusal> {
  const { config } = context;
  const continueConversation = continuesByDefault(options.extra);
  const planOne = (target: Target): Result<Planned, Refusal> => {
    const { dir, session } = target;
    const skipFor =
      ({ refusal, details }: { refusal: Refusal; details?: string[] }): Planned["run"] =>
      () =>
        ok(skipped({ context, session, reason: describeRefusal(refusal), details }));
    // Even with --force: tmux would start it in the home directory and report success.
    if (!isDir(dir)) {
      const refusal: Refusal = { reason: "RESTART_FOLDER_GONE", dir: tilde({ config, path: dir }) };
      const details = ["if it moved, stop this session and start one at the new path"];
      return ok({ session, run: skipFor({ refusal, details }) });
    }
    return primaryAccountChoice({ context, dir, explicit })
      .mapErr((refusal) => ({ ...refusal, folder: nameFor({ context, dir }) }))
      .map(({ account }) => {
        const check = killCheck({ context, session, force, then: " to restart anyway" });
        const run = check.match(
          (running) => () =>
            restart({ context, target, account, running, continueConversation, ...options }),
          (refusal) => skipFor({ refusal })
        );
        return { session, dir, run };
      });
  };
  return Result.combine(targets.map(planOne));
}
