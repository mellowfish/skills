import { type Exec } from "../lib/exec.ts";
import { type AccountEnv, type Accounts } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { type Agent, type Registry } from "../machine/registry.ts";
import { claudeCode } from "./claudeCode.ts";

/** `-` for nothing running or no remote access, `?` for nothing known either way. */
export type RemoteState =
  | "archived"
  | "archived?"
  | "auth"
  | "failed"
  | "reconnecting"
  | "connecting"
  | "active"
  | "?"
  | "-";

/** What a turn has done since a mark: still going, over, or followed by another. */
export type TurnState = "running" | "ended" | "new-turn";

export type PreparationContext = Pick<Context, "config" | "accounts" | "io">;

/** A live session to read; `tmuxSession` when it is a pane of ours. */
export interface LiveSession {
  exec: Exec;
  accounts: Accounts;
  registry: Registry;
  pid: string | undefined;
  tmuxSession?: string;
}

export interface LaunchLine {
  name: string;
  continueConversation: boolean;
  extra: string[];
  prompt?: string;
}

/** Everything that depends on which agent CLI runs in a session. */
export interface Harness {
  /** What a person calls the running process. */
  readonly name: string;
  readonly bin: string;
  /** A folder holding this file is one the harness can run in, git repo or not. */
  readonly marker: string;
  /** Where `--brief` lands inside a worktree. */
  readonly briefPath: string;
  /** Where new worktrees go, relative to the main checkout. */
  readonly worktreeRoot: string;
  /** What the harness's own worktree tooling puts before a branch's name. */
  readonly branchPrefix: string;
  /** Said once after a restart pass. */
  readonly restartNote?: string;

  /** A path to the same launcher that survives an update, when this one would not. */
  stablePath?(launcher: string): string | undefined;
  /** Why the binary cannot run, or undefined when it can. */
  notRunnable(): string | undefined;
  /** Its shape matters: it has to be one the harness's own cleanup never releases. */
  lockReason(session: string): string;

  /** The config folder used when there is no account map. */
  defaultAccountDir(): string;
  accountEnv(dir: string): AccountEnv;

  agents(options: { exec: Exec; accounts: Accounts }): Agent[];
  /** Whether this process is the harness. */
  runsIn(options: { exec: Exec; pid: string | undefined }): boolean;

  launchArgv(options: LaunchLine): string[];
  /** `want`, narrowed to whether there is a conversation in `dir` to pick up. */
  canContinue(options: {
    accounts: Accounts;
    account: string;
    dir: string;
    want: boolean;
  }): boolean;

  /** Whether the session was cleared and has had no prompt since. */
  cleared(options: Pick<LiveSession, "accounts" | "registry" | "pid">): boolean;
  /** Where the conversation last ran a shell command that `matches`, for `turnSince`. */
  turnMark(options: {
    accounts: Accounts;
    sessionId: string;
    matches: (command: string) => boolean;
  }): number | undefined;
  /** What the turn running at `mark` has done since. */
  turnSince(options: { accounts: Accounts; sessionId: string; mark: number }): TurnState;
  remote(session: LiveSession): RemoteState;
  /** The build it runs: null with nothing running, "" when unreadable. */
  sessionVersion(session: LiveSession): string | null;
  /** The build a launch would run now, or `-`. */
  installedVersion(exec: Exec): string;

  /** The display name last recorded for a session in `dir` whose tmux name has `prefix`. */
  recordedName(options: { accounts: Accounts; dir: string; prefix: string }): string | undefined;

  /** Before a worktree session launches. Best effort; never throws. */
  prepareWorktree(options: {
    context: PreparationContext;
    worktree: string;
    account: string;
    session: string;
  }): void;
  /** Warn when a launch would stop at a prompt; `hint` says what answering it once covers. */
  warnUnattended(options: {
    context: PreparationContext;
    dir: string;
    account: string;
    session: string;
    hint?: string;
  }): void;
}

export const loadHarness = (options: { env: NodeJS.ProcessEnv; home: string }): Harness =>
  claudeCode(options);
