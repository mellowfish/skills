/**
 * The harness seam: everything that depends on which agent CLI runs in a session goes through a
 * `Harness`, so the rest of the tool can stay neutral. Claude Code is the only implementation, and
 * nothing selects one: a second harness would be one more module here, not a hunt through the verbs.
 *
 * What sits behind it: the launch line, continuing a conversation, liveness and version from the
 * process, the session registry, Remote Control state, transcripts and the cleared state,
 * pre-launch preparation, where worktrees go and how they are kept, an account's environment, and
 * the marker that makes a folder one the harness runs in. The account map itself, its parsing and
 * which account a launch picks, stay the tool's (`accounts.ts`); only what an account changes in a
 * process's environment, and the folder the one implicit account uses, are the harness's.
 */
import type { AccountEnv, Accounts } from "../accounts.ts";
import type { Config } from "../config.ts";
import type { Exec } from "../exec.ts";
import type { Agent, Registry } from "../registry.ts";
import { claudeCode } from "./claudeCode.ts";

/**
 * A session's remote-access state, as `list` shows it. `-` for nothing running, `?` for nothing
 * known either way; a harness with no remote access reports `-` throughout.
 */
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

/** What pre-launch preparation needs: the run's machine, settings, accounts and output. */
export interface PreparationContext {
  exec: Exec;
  config: Config;
  accounts: Accounts;
  io: { out(text: string): void; err(text: string): void };
}

/**
 * What a session's turn has done since a mark: still going, over, or followed by another turn (or a
 * message waiting to start one).
 */
export type TurnState = "running" | "ended" | "new-turn";

export interface Harness {
  /** What a person calls the running process, for messages: "claude is running in it". */
  readonly name: string;
  /** The binary a launch runs. */
  readonly bin: string;
  /** A folder holding this file is one the harness can run in, git repo or not. */
  readonly marker: string;
  /** Where `--brief` lands inside a worktree, relative to it. */
  readonly briefPath: string;
  /** Where new worktrees go, relative to the main checkout. */
  readonly worktreeRoot: string;
  /**
   * A branch prefix the harness's own worktree tooling gives branches. Stripped when a label is
   * derived from a branch, and tried when looking for a branch's pushed name.
   */
  readonly branchPrefix: string;

  /** Said once after a restart pass, when the harness's apps lag behind one; undefined for none. */
  readonly restartNote?: string;

  /**
   * A path to the same launcher that survives the skill being updated, when the harness installs
   * skills somewhere that moves with each version; undefined when `launcher` is already stable.
   */
  stablePath?(launcher: string): string | undefined;

  /** Why the binary cannot run, or undefined when it can. Checked before any verb that needs it. */
  notRunnable(): string | undefined;

  /**
   * The lock reason a worktree is created under. Its shape is the harness's concern: it has to be
   * one the harness's own cleanup will never release.
   */
  lockReason(session: string): string;

  /** The config folder of the one implicit account, used when there is no account map. */
  defaultAccountDir(): string;
  /** The environment change that runs a process on the account whose folder is `dir`. */
  accountEnv(dir: string): AccountEnv;

  /** Every session the harness knows, one query per account, each tagged with its account. */
  agents(options: { exec: Exec; accounts: Accounts }): Agent[];
  /** Whether this pid's command line runs the harness. Liveness rests on it. */
  runsIn(options: { exec: Exec; pid: string }): boolean;

  /**
   * The launch line after any account `env` words. `name` is what remote access and the
   * harness's own session list show. The prompt comes last, where no forwarded flag can take it.
   */
  launchArgv(options: {
    name: string;
    continueConversation: boolean;
    extra: string[];
    prompt?: string;
  }): string[];
  /** `want` narrowed to whether a continue in `dir` on `account` has a conversation to pick up. */
  canContinue(options: {
    accounts: Accounts;
    account: string;
    dir: string;
    want: boolean;
  }): boolean;

  /** Whether the session was cleared and has had no prompt since. */
  cleared(options: { accounts: Accounts; registry: Registry; pid: string | undefined }): boolean;
  /**
   * The point in the session's record of its conversation where it last ran a shell command that
   * `matches`, for `turnSince`; undefined when it ran none, or there is no record to read.
   */
  turnMark(options: {
    accounts: Accounts;
    sessionId: string;
    matches: (command: string) => boolean;
  }): number | undefined;
  /**
   * What the turn running at `mark` has done since. Read from the conversation rather than from the
   * session's status, which may go on reading busy after a turn while a background command runs.
   */
  turnSince(options: { accounts: Accounts; sessionId: string; mark: number }): TurnState;
  /** Remote-access state of a live pid; `tmuxSession` when it is a pane of ours. */
  remote(options: {
    exec: Exec;
    accounts: Accounts;
    registry: Registry;
    pid: string | undefined;
    tmuxSession?: string;
  }): RemoteState;
  /** The build a live session runs: null with no pid, "" when unreadable. */
  sessionVersion(options: {
    exec: Exec;
    accounts: Accounts;
    registry: Registry;
    pid: string | undefined;
    tmuxSession?: string;
  }): string | null;
  /** The build a launch would run now, or "-". */
  installedVersion(exec: Exec): string;

  /**
   * The display name last recorded for a primary session in `dir`, from the harness's own
   * records, or "". `prefix` is the tmux prefix that marks the tool's primary sessions.
   */
  recordedName(options: { accounts: Accounts; dir: string; prefix: string }): string;

  /** Before a worktree session launches, new or resumed. Best effort; never throws. */
  prepareWorktree(options: {
    context: PreparationContext;
    worktree: string;
    account: string;
    session: string;
  }): void;
  /**
   * Warn when a launch in `dir` would stop at a prompt nobody is there to answer, such as a trust
   * check. `hint` says what answering it once covers.
   */
  warnUnattended(options: {
    context: PreparationContext;
    dir: string;
    account: string;
    session: string;
    hint?: string;
  }): void;
}

/** The harness this run uses. There is one; nothing selects it. */
export function loadHarness({ env, home }: { env: NodeJS.ProcessEnv; home: string }): Harness {
  return claudeCode({ env, home });
}
