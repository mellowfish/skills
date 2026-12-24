/**
 * The one seam between this package and the machine's other programs.
 *
 * Everything that would run `tmux`, the harness, `git`, `gh` or `ps` goes through an `Exec`, so
 * tests substitute a fake and can never start, kill or inspect a real session. Filesystem reads
 * (transcripts, the roster, the account map) are not behind it: tests point those at temp dirs.
 */
import { spawnSync } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  /** The whole environment for the child, not additions to it. See `applyEnv` in accounts. */
  env?: NodeJS.ProcessEnv;
  input?: string;
}

export interface Exec {
  run(options: { command: string; args: string[] } & RunOptions): RunResult;
}

export const realExec: Exec = {
  run({ command, args, cwd, env, input }) {
    const result = spawnSync(command, args, {
      cwd,
      env,
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    // A missing binary is `error` with no status; report it the way a shell would.
    if (result.error) return { code: 127, stdout: "", stderr: String(result.error.message) };
    return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  },
};

/** stdout when the command succeeded, else undefined — the `$(cmd 2>/dev/null) || x` idiom. */
export function output({
  exec,
  command,
  args,
  ...options
}: { exec: Exec; command: string; args: string[] } & RunOptions) {
  const result = exec.run({ command, args, ...options });
  return result.code === 0 ? result.stdout : undefined;
}

/**
 * The last lines a failed command printed, stdout then stderr, blanks dropped — what a warning
 * shows so the reason is on screen. A shell hook reports with `echo` as often as with `>&2`, and an
 * installer splits progress and error across both, so reading one stream alone loses the reason.
 */
export function outputTail({ result, lines = 5 }: { result: RunResult; lines?: number }): string[] {
  return `${result.stdout}\n${result.stderr}`
    .split("\n")
    .filter((line) => line.trim())
    .slice(-lines);
}
