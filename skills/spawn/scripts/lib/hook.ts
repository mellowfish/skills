/**
 * The `worktree-created` hook: a script of the user's own, run once per worktree, before the first
 * session this tool launches there, to fill in what git leaves out of a fresh checkout — local config, symlinks,
 * `.env` files. What it does, and for which repos, accounts or roots, is the script's to decide
 * from the context it is given; the tool carries no per-target configuration for it.
 *
 * Once, whoever made the worktree: `start` runs it on the one it creates, `resume` and `restart` on
 * one made by hand or by a desktop app that has not had it. Never again after that, since a script
 * that copies an `.env` would overwrite what the session has since changed in it.
 *
 * It never stops a launch: a session that starts without its local files beats one that never
 * starts, and the warning says what failed.
 */
import { accessSync, constants, existsSync, statSync, writeFileSync } from "node:fs";
import { type Accounts, accountEnv, applyEnv } from "./accounts.ts";
import type { Config } from "./config.ts";
import { type Exec, output, outputTail } from "./exec.ts";
import { tilde } from "./folders.ts";
import { rootOf } from "./roots.ts";

export type HookState = "ready" | "not-executable" | "absent";

export function hookState(file: string): HookState {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile() ? "ready" : "not-executable";
  } catch {
    return existsSync(file) ? "not-executable" : "absent";
  }
}

export interface HookContext {
  exec: Exec;
  config: Config;
  accounts: Accounts;
  io: { err(text: string): void };
}

/**
 * The context the hook gets: the worktree and the main checkout as arguments, the rest in its
 * environment. `SESSIONS_ACCOUNT` only with an account map, and `SESSIONS_ROOT` only when the main
 * checkout is under a root, so a hook can tell "none" from a value.
 */
export function hookEnv({
  context,
  account,
  repo,
  label,
  branch,
}: {
  context: Omit<HookContext, "exec" | "io">;
  repo: string;
  account: string;
  label: string;
  branch: string;
}): NodeJS.ProcessEnv {
  const env = applyEnv({
    base: context.config.env,
    change: accountEnv({
      accounts: context.accounts,
      name: account,
      harness: context.config.harness,
    }),
  });
  for (const name of ["SESSIONS_ACCOUNT", "SESSIONS_ROOT"]) delete env[name];
  const root = rootOf({ config: context.config, dir: repo })?.root.name;
  return {
    ...env,
    SESSIONS_LABEL: label,
    SESSIONS_BRANCH: branch,
    SESSIONS_HARNESS: context.config.harness.name,
    ...(context.accounts.implicit ? {} : { SESSIONS_ACCOUNT: account }),
    ...(root ? { SESSIONS_ROOT: root } : {}),
  };
}

/**
 * The mark that a worktree has had the hook, in its own git dir: never tracked, and removed with
 * the worktree, so one recreated at the same path is new again.
 */
const RAN_GIT_PATH = "sessions-hook-ran";

const ranFile = ({ exec, worktree }: { exec: Exec; worktree: string }) =>
  output({
    exec,
    command: "git",
    args: ["rev-parse", "--path-format=absolute", "--git-path", RAN_GIT_PATH],
    cwd: worktree,
  })?.trim();

function hasRun({ exec, worktree }: { exec: Exec; worktree: string }): boolean {
  const file = ranFile({ exec, worktree });
  return !!file && existsSync(file);
}

/** The line a dry run adds for a launch that would run the hook, or none. */
export function hookPlan({
  context,
  worktree,
}: {
  context: { exec: Exec; config: Config };
  worktree: string;
}): string[] {
  const file = context.config.worktreeCreatedHook;
  if (hookState(file) !== "ready" || hasRun({ exec: context.exec, worktree })) return [];
  return [`would run ${tilde({ config: context.config, path: file })} first`];
}

/** Run the hook in a worktree that has not had it, if there is one; a failure is a warning. */
export function runWorktreeCreated({
  context,
  ...options
}: {
  context: HookContext;
  worktree: string;
  repo: string;
  account: string;
  label: string;
  branch: string;
}): void {
  const file = context.config.worktreeCreatedHook;
  const state = hookState(file);
  if (state === "absent" || hasRun({ exec: context.exec, worktree: options.worktree })) return;
  const shown = tilde({ config: context.config, path: file });
  if (state === "not-executable") {
    context.io.err(
      `sessions: ${shown} is not executable, so it was skipped — chmod +x it to run it\n`
    );
    return;
  }
  context.io.err(`sessions: running ${shown}\n`);
  const result = context.exec.run({
    command: file,
    args: [options.worktree, options.repo],
    cwd: options.worktree,
    env: hookEnv({ context, ...options }),
    input: "",
  });
  // Marked even on a failure, which may have come after files were laid down.
  try {
    writeFileSync(ranFile({ exec: context.exec, worktree: options.worktree }) ?? "", "");
  } catch {
    context.io.err(
      `sessions: could not record that ${shown} ran in ${options.worktree}, so it may run there again\n`
    );
  }
  if (result.code === 0) return;
  context.io.err(`sessions: ${shown} failed (exit ${result.code}) — launching anyway\n`);
  for (const line of outputTail({ result })) context.io.err(`          ${line}\n`);
}
