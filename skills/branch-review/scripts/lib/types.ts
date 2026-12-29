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
  outFile?: string;
  append?: boolean;
  env?: Record<string, string>;
}

export type Exec = (options: { command: string; args: string[] } & ExecOptions) => ExecResult;

export interface Deps {
  cwd: string;
  exec: Exec;
  now: () => Date;
  out: (line: string) => void;
  err: (line: string) => void;
}

const COULD_NOT_START = 127;
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

export const realExec: Exec = ({ command, args, outFile, append, cwd, input, env }) => {
  let fileDescriptor: number | undefined;
  try {
    if (outFile) fileDescriptor = openSync(outFile, append ? "a" : "w");
    const result = spawnSync(command, args, {
      cwd,
      input,
      encoding: "utf8",
      maxBuffer: MAX_OUTPUT_BYTES,
      // Nothing here can answer a prompt, so git has to fail instead of waiting on credentials.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
      stdio: [input !== undefined ? "pipe" : "ignore", fileDescriptor ?? "pipe", "pipe"],
    });
    if (result.error) return { code: COULD_NOT_START, stdout: "", stderr: result.error.message };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- null when written to a file, whatever Node's types say
    return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr };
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

export function failureDetail({ code, stderr }: ExecResult): string {
  return stderr.trim() || `exit ${code}`;
}
