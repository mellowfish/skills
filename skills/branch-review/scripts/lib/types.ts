import { spawnSync } from "node:child_process";
import fs from "node:fs";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOpts {
  cwd?: string;
  input?: string;
  /** Send stdout to this file instead of capturing it (large diffs never sit in memory). */
  outFile?: string;
  /** Append to `outFile` instead of truncating it. */
  append?: boolean;
  env?: Record<string, string>;
}

/** Runs a command (git, gh) to completion. Never throws; a spawn failure is code 127. */
export type Exec = (cmd: string, args: string[], opts?: ExecOpts) => ExecResult;

export interface Deps {
  cwd: string;
  exec: Exec;
  now: () => Date;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** A reason the command cannot proceed. The CLI prints it to stderr and exits non-zero. */
export class Refusal extends Error {}

export const realExec: Exec = (cmd, args, opts = {}) => {
  let fd: number | undefined;
  try {
    if (opts.outFile) fd = fs.openSync(opts.outFile, opts.append ? "a" : "w");
    const r = spawnSync(cmd, args, {
      cwd: opts.cwd,
      input: opts.input,
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
      // Nothing here can answer a prompt, so git fails fast instead of waiting on credentials;
      // the best-effort fetches rely on it to fall back to the local copy of a ref.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...opts.env },
      stdio: [opts.input !== undefined ? "pipe" : "ignore", fd ?? "pipe", "pipe"],
    });
    if (r.error) return { code: 127, stdout: "", stderr: String(r.error.message) };
    return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
};

export function realDeps(): Deps {
  return {
    cwd: process.cwd(),
    exec: realExec,
    now: () => new Date(),
    out: (s) => process.stdout.write(s + "\n"),
    err: (s) => process.stderr.write(s + "\n"),
  };
}

/** Run git in `cwd`; returns trimmed stdout, or throws a Refusal carrying git's own message. */
export function git(deps: Deps, cwd: string, args: string[]): string {
  const r = deps.exec("git", args, { cwd });
  if (r.code !== 0) {
    throw new Refusal(`git ${args.join(" ")} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  return r.stdout.trim();
}

/** True when `ref` resolves to a commit in `cwd`. */
export function resolves(deps: Deps, cwd: string, ref: string): boolean {
  return (
    deps.exec("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd }).code === 0
  );
}
