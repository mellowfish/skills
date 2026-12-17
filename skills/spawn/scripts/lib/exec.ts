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

export interface RunOpts {
  cwd?: string;
  /** The whole environment for the child, not additions to it. See `applyEnv` in accounts. */
  env?: NodeJS.ProcessEnv;
  input?: string;
}

export interface Exec {
  run(cmd: string, args: string[], opts?: RunOpts): RunResult;
}

export const realExec: Exec = {
  run(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      input: opts.input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    // A missing binary is `error` with no status; report it the way a shell would.
    if (r.error) return { code: 127, stdout: "", stderr: String(r.error.message) };
    return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  },
};

/** stdout when the command succeeded, else undefined — the `$(cmd 2>/dev/null) || x` idiom. */
export function output(exec: Exec, cmd: string, args: string[], opts?: RunOpts) {
  const r = exec.run(cmd, args, opts);
  return r.code === 0 ? r.stdout : undefined;
}
