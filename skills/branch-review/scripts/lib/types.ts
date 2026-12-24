import { spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  input?: string;
  /** Send stdout to this file instead of capturing it (large diffs never sit in memory). */
  outFile?: string;
  /** Append to `outFile` instead of truncating it. */
  append?: boolean;
  env?: Record<string, string>;
}

/** Runs a command (git, gh) to completion. Never throws; a spawn failure is code 127. */
export type Exec = (options: { command: string; args: string[] } & ExecOptions) => ExecResult;

export interface Deps {
  cwd: string;
  exec: Exec;
  now: () => Date;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** A reason the command cannot proceed. The CLI prints it to stderr and exits non-zero. */
export class Refusal extends Error {}

export const realExec: Exec = ({ command, args, outFile, append, cwd, input, env }) => {
  let fileDescriptor: number | undefined;
  try {
    if (outFile) fileDescriptor = openSync(outFile, append ? "a" : "w");
    const result = spawnSync(command, args, {
      cwd,
      input,
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
      // Nothing here can answer a prompt, so git fails fast instead of waiting on credentials;
      // the best-effort fetches rely on it to fall back to the local copy of a ref.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
      stdio: [input !== undefined ? "pipe" : "ignore", fileDescriptor ?? "pipe", "pipe"],
    });
    if (result.error) return { code: 127, stdout: "", stderr: String(result.error.message) };
    return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  } finally {
    if (fileDescriptor !== undefined) closeSync(fileDescriptor);
  }
};

export function realDeps(): Deps {
  return {
    cwd: process.cwd(),
    exec: realExec,
    now: () => new Date(),
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
  };
}

/** Run git in `cwd`; returns trimmed stdout, or throws a Refusal carrying git's own message. */
export function git({ deps, cwd, args }: { deps: Deps; cwd: string; args: string[] }): string {
  const result = deps.exec({ command: "git", args, cwd });
  if (result.code !== 0) {
    throw new Refusal(
      `git ${args.join(" ")} failed: ${result.stderr.trim() || `exit ${result.code}`}`
    );
  }
  return result.stdout.trim();
}

/** True when `ref` resolves to a commit in `cwd`. */
export function resolves({ deps, cwd, ref }: { deps: Deps; cwd: string; ref: string }): boolean {
  return (
    deps.exec({
      command: "git",
      args: ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
      cwd,
    }).code === 0
  );
}
