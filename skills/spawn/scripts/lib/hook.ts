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
import fs from "node:fs";
import { type Accounts, accountEnv, applyEnv } from "./accounts.ts";
import type { Config } from "./config.ts";
import { type Exec, output, outputTail } from "./exec.ts";
import { tilde } from "./folders.ts";
import { rootOf } from "./roots.ts";

export type HookState = "ready" | "not-executable" | "absent";

export function hookState(file: string): HookState {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile() ? "ready" : "not-executable";
  } catch {
    return fs.existsSync(file) ? "not-executable" : "absent";
  }
}

export interface HookCtx {
  exec: Exec;
  cfg: Config;
  accts: Accounts;
  io: { err(s: string): void };
}

/**
 * The context the hook gets: the worktree and the main checkout as arguments, the rest in its
 * environment. `SESSIONS_ACCOUNT` only with an account map, and `SESSIONS_ROOT` only when the main
 * checkout is under a root, so a hook can tell "none" from a value.
 */
export function hookEnv(
  h: Pick<HookCtx, "cfg" | "accts">,
  o: { repo: string; account: string; label: string; branch: string }
): NodeJS.ProcessEnv {
  const env = applyEnv(h.cfg.env, accountEnv(h.accts, o.account, h.cfg.harness));
  for (const k of ["SESSIONS_ACCOUNT", "SESSIONS_ROOT"]) delete env[k];
  const root = rootOf(h.cfg, o.repo)?.root.name;
  return {
    ...env,
    SESSIONS_LABEL: o.label,
    SESSIONS_BRANCH: o.branch,
    SESSIONS_HARNESS: h.cfg.harness.name,
    ...(h.accts.implicit ? {} : { SESSIONS_ACCOUNT: o.account }),
    ...(root ? { SESSIONS_ROOT: root } : {}),
  };
}

/**
 * The mark that a worktree has had the hook, in its own git dir: never tracked, and removed with
 * the worktree, so one recreated at the same path is new again.
 */
const RAN_GITPATH = "sessions-hook-ran";

const ranFile = (exec: Exec, wt: string) =>
  output(exec, "git", ["rev-parse", "--path-format=absolute", "--git-path", RAN_GITPATH], {
    cwd: wt,
  })?.trim();

function hasRun(exec: Exec, wt: string): boolean {
  const f = ranFile(exec, wt);
  return !!f && fs.existsSync(f);
}

/** The line a dry run adds for a launch that would run the hook, or none. */
export function hookPlan(h: Pick<HookCtx, "exec" | "cfg">, wt: string): string[] {
  const file = h.cfg.worktreeCreatedHook;
  if (hookState(file) !== "ready" || hasRun(h.exec, wt)) return [];
  return [`would run ${tilde(h.cfg, file)} first`];
}

/** Run the hook in a worktree that has not had it, if there is one; a failure is a warning. */
export function runWorktreeCreated(
  h: HookCtx,
  o: { wt: string; repo: string; account: string; label: string; branch: string }
): void {
  const file = h.cfg.worktreeCreatedHook;
  const state = hookState(file);
  if (state === "absent" || hasRun(h.exec, o.wt)) return;
  const shown = tilde(h.cfg, file);
  if (state === "not-executable") {
    h.io.err(`sessions: ${shown} is not executable, so it was skipped — chmod +x it to run it\n`);
    return;
  }
  h.io.err(`sessions: running ${shown}\n`);
  const r = h.exec.run(file, [o.wt, o.repo], { cwd: o.wt, env: hookEnv(h, o), input: "" });
  // Marked even on a failure, which may have come after files were laid down.
  try {
    fs.writeFileSync(ranFile(h.exec, o.wt) ?? "", "");
  } catch {
    h.io.err(
      `sessions: could not record that ${shown} ran in ${o.wt}, so it may run there again\n`
    );
  }
  if (r.code === 0) return;
  h.io.err(`sessions: ${shown} failed (exit ${r.code}) — launching anyway\n`);
  for (const line of outputTail(r)) h.io.err(`          ${line}\n`);
}
