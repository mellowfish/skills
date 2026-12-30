import { existsSync, writeFileSync } from "node:fs";
import { type Exec, outputTail } from "../lib/exec.ts";
import { gitPath } from "../lib/git.ts";
import { isExecutable, isFile, tilde } from "../lib/paths.ts";
import { accountEnv, applyEnv } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { rootOf } from "../machine/roots.ts";

export type HookState = "ready" | "not-executable" | "absent";

export function hookState(file: string): HookState {
  if (isExecutable(file) && isFile(file)) return "ready";
  return existsSync(file) ? "not-executable" : "absent";
}

export interface HookRun {
  worktree: string;
  repo: string;
  account: string;
  label: string;
  /** Empty when the worktree is detached. */
  branch: string;
}

/** The account and the root are left out where there is none, so a hook can tell. */
function hookEnv({
  context: { accounts, config, roots },
  account,
  repo,
  label,
  branch,
}: { context: Context } & HookRun): NodeJS.ProcessEnv {
  const { harness } = config;
  const change = accountEnv({ accounts, name: account, harness });
  const env = applyEnv({ base: config.env, change });
  delete env.SESSIONS_ACCOUNT;
  delete env.SESSIONS_ROOT;
  const root = rootOf({ roots, dir: repo })?.root.name;
  return {
    ...env,
    SESSIONS_LABEL: label,
    SESSIONS_BRANCH: branch,
    SESSIONS_HARNESS: harness.name,
    ...(!accounts.implicit && { SESSIONS_ACCOUNT: account }),
    ...(root && { SESSIONS_ROOT: root }),
  };
}

/** In the worktree's git dir, so one recreated at the same path is new again. */
const ranFile = (place: { exec: Exec; worktree: string }) =>
  gitPath({ ...place, name: "sessions-hook-ran" });

function hasRun(place: { exec: Exec; worktree: string }): boolean {
  const file = ranFile(place);
  return file !== undefined && existsSync(file);
}

export function hookPlan({
  context: { exec, config },
  worktree,
}: {
  context: Context;
  worktree: string;
}): string[] {
  const file = config.worktreeCreatedHook;
  if (hookState(file) !== "ready" || hasRun({ exec, worktree })) return [];
  return [`would run ${tilde({ config, path: file })} first`];
}

function markRun({
  context: { exec, io },
  worktree,
  shown,
}: {
  context: Context;
  worktree: string;
  shown: string;
}) {
  const file = ranFile({ exec, worktree });
  try {
    if (!file) throw new Error("no git dir");
    writeFileSync(file, "");
  } catch {
    io.err(
      `sessions: could not record that ${shown} ran in ${worktree}, so it may run there again\n`
    );
  }
}

/** Once per worktree, and a failure only warns: a session without its local files beats none. */
export function runWorktreeCreated({ context, ...run }: { context: Context } & HookRun) {
  const { exec, config, io } = context;
  const { worktree, repo } = run;
  const file = config.worktreeCreatedHook;
  const state = hookState(file);
  if (state === "absent" || hasRun({ exec, worktree })) return;
  const shown = tilde({ config, path: file });
  if (state === "not-executable")
    return io.err(
      `sessions: ${shown} is not executable, so it was skipped — chmod +x it to run it\n`
    );
  io.err(`sessions: running ${shown}\n`);
  const env = hookEnv({ context, ...run });
  const result = exec.run({ command: file, args: [worktree, repo], cwd: worktree, env, input: "" });
  // Marked even on a failure, which may have come after files were laid down.
  markRun({ context, worktree, shown });
  if (result.code === 0) return;
  io.err(`sessions: ${shown} failed (exit ${result.code}) — launching anyway\n`);
  for (const line of outputTail({ result })) io.err(`          ${line}\n`);
}
