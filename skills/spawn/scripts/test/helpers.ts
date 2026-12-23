import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Config, loadConfig } from "../lib/config.ts";
import type { Exec, RunOpts, RunResult } from "../lib/exec.ts";

export function tempHome(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sessions-")));
}

export function write(file: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return file;
}

let transcripts = 0;

/**
 * A transcript for `dir` under a config dir's `projects/`, so `claude --continue` there has something
 * to pick up. `sdk-cli` is what a `claude -p` run leaves, which --continue ignores.
 */
export function conversation(configDir: string, dir: string, entrypoint = "cli") {
  const slug = dir.replace(/[^A-Za-z0-9]/g, "-");
  return write(
    path.join(configDir, "projects", slug, `t${transcripts++}.jsonl`),
    `${JSON.stringify({ type: "user", entrypoint, cwd: dir, message: { content: "hi" } })}\n`
  );
}

export function cfgFor(home: string, env: NodeJS.ProcessEnv = {}): Config {
  // No real wait in tests: the survival check still runs, against the fake tmux. The watch after a
  // bulk pass is off unless a test turns it on.
  return loadConfig({ SESSIONS_SETTLE_MS: "0", SESSIONS_WATCH_MS: "0", ...env }, home);
}

export interface Call {
  cmd: string;
  args: string[];
  opts?: RunOpts;
}

export interface FakeExec extends Exec {
  calls: Call[];
}

type Reply = RunResult | string | undefined;

/**
 * A fake machine. The handler answers a call with stdout (exit 0), a full result, or undefined
 * (exit 1, as a missing session or failed command would). Every call is recorded.
 */
export function fakeExec(handler: (c: Call) => Reply = () => undefined): FakeExec {
  const calls: Call[] = [];
  return {
    calls,
    run(cmd, args, opts) {
      const c = { cmd, args, opts };
      calls.push(c);
      const r = handler(c);
      if (r === undefined) return { code: 1, stdout: "", stderr: "" };
      if (typeof r === "string") return { code: 0, stdout: r, stderr: "" };
      return r;
    },
  };
}

export const jsonl = (...recs: object[]) => recs.map((r) => JSON.stringify(r)).join("\n") + "\n";

/**
 * A roster file's text from `folder<TAB>display name[<TAB>account]` lines, each folder under
 * `root`, so a test states its roster as briefly as the old two-column file did.
 */
export function rosterText(root: string, spec: string): string {
  return spec
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => {
      const [folder, name, account] = l.split("\t");
      const dir = path.join(root, folder!);
      const session = `ps-${path
        .basename(dir)
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")}`;
      return `${JSON.stringify({ dir, session, ...(name ? { name } : {}), ...(account ? { account } : {}) })}\n`;
    })
    .join("");
}

/** The roster as `{folder, session, name, account}`, folders relative to `root`, for assertions. */
export function rosterView(file: string, root: string) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const { dir, ...rest } = JSON.parse(l) as {
        dir: string;
        session: string;
        name?: string;
        account?: string;
      };
      return { folder: path.relative(root, dir), ...rest };
    });
}
