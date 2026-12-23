/**
 * Work that outlives the command that asked for it: this tool run again, under an internal verb, in
 * a tmux session of its own. The session goes when the work ends.
 */
import { envWords } from "./accounts.ts";
import type { RunResult } from "./exec.ts";
import type { Ctx } from "./primary.ts";

/** Start `sessions <args>` in the detached tmux session `name`. */
export function detach(ctx: Ctx, name: string, cwd: string, args: string[]): RunResult {
  const { exec, cfg } = ctx;
  // The tmux server's environment is whatever first started it, so what this run relies on goes
  // along: a PATH that finds git, gh and node, where this tool's files are, and the account.
  const { unset, set } = cfg.harness.accountEnv(cfg.harness.defaultAccountDir());
  const own = Object.entries(cfg.env).flatMap(([k, v]) =>
    v && (k === "PATH" || k.startsWith("SESSIONS_")) ? [[k, v]] : []
  );
  const words = envWords({ unset, set: { ...set, ...Object.fromEntries(own) } });
  return exec.run("tmux", [
    "new-session",
    "-d",
    "-s",
    name,
    "-c",
    cwd,
    ...words,
    cfg.launcher,
    ...args,
  ]);
}
