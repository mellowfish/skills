import { type Context } from "./context.ts";
import { dirFlag, nameFor } from "./folders.ts";
import { worktreesOf } from "./git.ts";
import { isPrimarySession } from "./names.ts";
import { isDir, tilde } from "./paths.ts";
import {
  type PrimaryLaunch,
  primaryAccountChoice,
  primaryLine,
  sharedCheckout,
} from "./primaryStart.ts";
import { type Named, type Target } from "./primaryTargets.ts";
import { type Refusal, describeRefusal, refuse } from "./refusal.ts";
import {
  type Outcome,
  type Planned,
  argvLine,
  done,
  failed,
  left,
  paren,
  skipped,
} from "./report.ts";
import { Result, ok } from "./result.ts";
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
} from "./sessionProcess.ts";
import { tmuxWhy } from "./tmux.ts";

/** Only a stop takes a folder off the roster: a session merely absent is still meant to be there. */
function forgetPrimary({ context: { exec, roster }, dir, session }: { context: Context } & Target) {
  const entry = roster.byDir(dir) ?? roster.bySession(session);
  if (!entry) return;
  roster.forget(entry.dir);
  if (worktreesOf({ exec, repo: entry.dir }).length) roster.keepForWorktrees(entry.dir);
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

function dryRestart({ context, target, account, running, ...options }: Restart): Outcome {
  const { name, argv } = primaryLine({ context, target, account, ...options });
  const was = runningAccount({ context, pid: running?.pid });
  const { continueConversation } = options;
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

function relaunch({ context, target, account, running, ...options }: Restart): Outcome {
  const { dir, session } = target;
  const { argv } = primaryLine({ context, target, account, ...options });
  const others = context.registry.inCwd({ dir, exceptPid: running?.pid }).length;
  const retry = `sessions resume ${dirFlag({ context, dir })}`;
  const result = launch({ context, session, dir, argv, retry });
  if (result.code !== 0) {
    const how = running ? "killed, but it did not come back up" : "tmux new-session failed";
    return failed({ context, session, what: `${how}: ${tmuxWhy(result)}`, retry });
  }
  const entry = context.roster.byDir(dir);
  if (!context.accounts.implicit && entry && entry.account !== account)
    context.roster.upsert({ dir, account });
  const was = runningAccount({ context, pid: running?.pid });
  const { continueConversation } = options;
  return done({
    context,
    text: running
      ? `restarted ${session}${paren(`was ${pidText(running.pid)}`, running.status)}`
      : `started ${session}${paren(accountNote({ context, account }))}`,
    details: [...moveNotes({ was, to: account, continueConversation }), ...sharedCheckout(others)],
  });
}

function restart(options: Restart): Result<Outcome, Refusal> {
  if (options.dry) return ok(dryRestart(options));
  const { context, running, target } = options;
  const killed = running ? killSession({ context, session: target.session }) : ok<void, Refusal>();
  return killed.map(() => relaunch(options));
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
