/**
 * Work that outlives the command that asked for it: this tool run again, under an internal verb, in
 * a tmux session of its own. The session goes when the work ends.
 */
import { envWords } from "./accounts.ts";
import type { RunResult } from "./exec.ts";
import type { Context } from "./primary.ts";

/** Start `sessions <args>` in the detached tmux session `name`. */
export function detach({
  context,
  name,
  cwd,
  args,
}: {
  context: Context;
  name: string;
  cwd: string;
  args: string[];
}): RunResult {
  const { exec, config } = context;
  // The tmux server's environment is whatever first started it, so what this run relies on goes
  // along: a PATH that finds git, gh and node, where this tool's files are, and the account.
  const { unset, set } = config.harness.accountEnv(config.harness.defaultAccountDir());
  const own = Object.entries(config.env).flatMap(([name, value]) =>
    value && (name === "PATH" || name.startsWith("SESSIONS_")) ? [[name, value]] : []
  );
  const words = envWords({ unset, set: { ...set, ...Object.fromEntries(own) } });
  return exec.run({
    command: "tmux",
    args: ["new-session", "-d", "-s", name, "-c", cwd, ...words, config.launcher, ...args],
  });
}
