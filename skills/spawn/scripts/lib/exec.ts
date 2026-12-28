import { spawnSync } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  /** The child's whole environment, not additions to it. */
  env?: NodeJS.ProcessEnv;
  input?: string;
}

/** Every other program runs through this, so tests can never touch a real session. */
export interface Exec {
  run(options: { command: string; args: string[] } & RunOptions): RunResult;
}

const NOT_FOUND = 127;

export const realExec: Exec = {
  run({ command, args, cwd, env, input }) {
    const result = spawnSync(command, args, {
      cwd,
      env,
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) return { code: NOT_FOUND, stdout: "", stderr: result.error.message };
    return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  },
};

export const isMissing = (result: RunResult) => result.code === NOT_FOUND;

/** What the command printed, or undefined when it failed. */
export function output({
  exec,
  ...call
}: { exec: Exec; command: string; args: string[] } & RunOptions): string | undefined {
  const result = exec.run(call);
  return result.code === 0 ? result.stdout : undefined;
}

export const linesOf = (text: string | undefined) => (text ?? "").split("\n").filter(Boolean);

/** Both streams, since a hook or an installer may give its reason on either. */
export function outputTail({ result, lines = 5 }: { result: RunResult; lines?: number }): string[] {
  return `${result.stdout}\n${result.stderr}`
    .split("\n")
    .filter((line) => line.trim())
    .slice(-lines);
}
