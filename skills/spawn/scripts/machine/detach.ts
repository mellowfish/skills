import { type RunResult } from "../lib/exec.ts";
import { envWords } from "./accounts.ts";
import { type Context } from "./context.ts";
import { newSession } from "./tmux.ts";

/** Run this tool again in a tmux session of its own, which outlives the command that asks. */
export function detach({
  context: { exec, config },
  name,
  cwd,
  args,
}: {
  context: Context;
  name: string;
  cwd: string;
  args: string[];
}): RunResult {
  const { env, harness, launcher } = config;
  // The tmux server's environment is whatever first started it, so what this run needs goes along.
  const own = Object.entries(env).flatMap(([variable, value]) =>
    value && (variable === "PATH" || variable.startsWith("SESSIONS_")) ? [[variable, value]] : []
  );
  const { unset, set } = harness.accountEnv(harness.defaultAccountDir());
  const words = envWords({ unset, set: { ...set, ...Object.fromEntries(own) } });
  return newSession({ exec, session: name, dir: cwd, argv: [...words, launcher, ...args] });
}
