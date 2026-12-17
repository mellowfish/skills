/**
 * The `worktree-created` hook: a script of the user's own, run once before a new worktree's
 * session launches, to fill in what git leaves out of a fresh checkout — local config, symlinks,
 * `.env` files. What it does, and for which repos, accounts or roots, is the script's to decide
 * from the context it is given; the tool carries no per-target configuration for it.
 *
 * It never stops a launch: a session that starts without its local files beats one that never
 * starts, and the warning says what failed.
 */
import fs from "node:fs";
import { type Accounts, accountEnv, applyEnv } from "./accounts.ts";
import type { Config } from "./config.ts";
import type { Exec } from "./exec.ts";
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

/** Run the hook in the new worktree, if there is one; a failure is a warning. */
export function runWorktreeCreated(
  h: HookCtx,
  o: { wt: string; repo: string; account: string; label: string; branch: string }
): void {
  const file = h.cfg.worktreeCreatedHook;
  const state = hookState(file);
  if (state === "absent") return;
  const shown = tilde(h.cfg, file);
  if (state === "not-executable") {
    h.io.err(`sessions: ${shown} is not executable, so it was skipped — chmod +x it to run it\n`);
    return;
  }
  h.io.err(`sessions: running ${shown}\n`);
  const r = h.exec.run(file, [o.wt, o.repo], { cwd: o.wt, env: hookEnv(h, o), input: "" });
  if (r.code === 0) return;
  h.io.err(`sessions: ${shown} failed (exit ${r.code}) — launching anyway\n`);
  for (const line of r.stderr.trimEnd().split("\n").filter(Boolean).slice(-5))
    h.io.err(`          ${line}\n`);
}
