import { type AccountChoice, accountEnv, envWords } from "./accounts.ts";
import { type Context } from "./context.ts";
import { type RunResult } from "./exec.ts";
import { type Refusal, describeRefusal, refuse } from "./refusal.ts";
import { type Occupant, statusDetail } from "./registry.ts";
import { type Launch, type Outcome, done, left, paren, skipped } from "./report.ts";
import { type Result, ok } from "./result.ts";
import { hasSession, newSession, panePid, tmuxWhy } from "./tmux.ts";

export interface Running {
  pid?: string;
  status: string;
}

export const pidText = (pid: string | undefined) => `pid ${pid ?? "-"}`;

/** What a kill would end, or nothing with no such session; `then` finishes the busy advice. */
export function killCheck({
  context: { exec, registry },
  session,
  force,
  then,
}: {
  context: Context;
  session: string;
  force: boolean;
  then?: string;
}): Result<Running | undefined, Refusal> {
  if (!hasSession({ exec, name: session })) return ok(undefined);
  const pid = panePid({ exec, target: session });
  const status = registry.status(pid);
  if (!force && status === "busy") return refuse({ reason: "BUSY", then });
  if (!force && !registry.isRegistered(pid)) return refuse({ reason: "NOT_REGISTERED" });
  return ok({ pid, status });
}

export const tmuxKill = ({ context, session }: { context: Context; session: string }): RunResult =>
  context.exec.run({ command: "tmux", args: ["kill-session", "-t", `=${session}`] });

export function killSession(target: { context: Context; session: string }): Result<void, Refusal> {
  const result = tmuxKill(target);
  return result.code === 0
    ? ok()
    : refuse({ reason: "KILL_FAILED", session: target.session, detail: tmuxWhy(result) });
}

/** `forgotten` runs only once the session is gone, or was never there. */
export function stopSession({
  context,
  session,
  force,
  dry,
  forgotten = () => {},
}: {
  context: Context;
  session: string;
  force: boolean;
  dry: boolean;
  forgotten?: () => void;
}): Result<Outcome, Refusal> {
  const check = killCheck({ context, session, force });
  if (check.isErr()) return ok(skipped({ context, session, reason: describeRefusal(check.error) }));
  const running = check.value;
  if (!running) {
    if (!dry) forgotten();
    return ok(left({ context, text: `${session} is not running — nothing to stop` }));
  }
  const { pid, status } = running;
  if (dry)
    return ok(done({ context, text: `would stop ${session}${paren(pidText(pid), status)}` }));
  return killSession({ context, session }).map(() => {
    forgotten();
    return done({ context, text: `stopped ${session}${paren(`was ${pidText(pid)}`, status)}` });
  });
}

/** Start a session, recorded for the survival check that closes the pass. */
export function launch({ context, ...session }: { context: Context } & Launch): RunResult {
  const result = newSession({ exec: context.exec, ...session });
  if (result.code === 0) context.launched.push(session);
  return result;
}

/** The status `list` shows, for a line about one session. */
export function liveStatus({
  context: { accounts, config, registry },
  pid,
}: {
  context: Context;
  pid: Occupant["pid"];
}): string {
  return statusDetail({
    status: registry.status(pid),
    agent: registry.byPid(pid),
    cleared: config.harness.cleared({ accounts, registry, pid }),
  });
}

export interface LaunchLine {
  account: string;
  dir: string;
  name: string;
  continueConversation: boolean;
  extra: string[];
  prompt?: string;
}

/** What tmux runs. It continues only where there is a conversation, or the session exits at once. */
export function launchArgv({
  context: { accounts, config },
  account,
  dir,
  continueConversation: want,
  ...line
}: { context: Context } & LaunchLine): string[] {
  const { harness } = config;
  const continueConversation = harness.canContinue({ accounts, account, dir, want });
  return [
    ...envWords(accountEnv({ accounts, name: account, harness })),
    ...harness.launchArgv({ ...line, continueConversation }),
  ];
}

/** An explicit --resume names the conversation itself, and conflicts with --continue. */
export const continuesByDefault = (extra: string[]) =>
  !extra.some((arg) => arg === "--resume" || arg === "-r");

export const accountNote = ({
  context,
  account,
}: {
  context: Context;
  account: AccountChoice["account"];
}) => (context.accounts.implicit ? "" : `account ${account}`);

/** The account a running session is on, when there is a map to say. */
export const runningAccount = ({
  context: { accounts, registry },
  pid,
}: {
  context: Context;
  pid: string | undefined;
}) => (accounts.implicit ? undefined : registry.accountOf(pid));

/** The sub-line for a restart that puts a session on another account. */
export function moveNotes({
  was,
  to,
  continueConversation,
}: {
  was: string | undefined;
  to: string;
  continueConversation: boolean;
}): string[] {
  if (!was || was === to) return [];
  const lost = continueConversation ? "; --continue finds no conversation there" : "";
  return [`account ${was} -> ${to} — shows in that account's Remote Control${lost}`];
}
