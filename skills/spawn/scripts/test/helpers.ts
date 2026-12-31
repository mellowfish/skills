import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type { Exec, RunOptions, RunResult } from "../lib/exec.ts";
import { type Config, loadConfig } from "../machine/config.ts";
import { type Places } from "../machine/context.ts";
import { type Refusal, describeRefusal } from "../machine/refusal.ts";
import { readRoots } from "../machine/roots.ts";
import { Roster } from "../machine/roster.ts";
import { type Result } from "../shared/result.ts";

export function succeed<T>(result: Result<T, Refusal>): T {
  if (result.isErr()) throw new Error(`refused: ${describeRefusal(result.error)}`);
  return result.value;
}

export function refusalOf(result: Result<unknown, Refusal>): string {
  if (result.isOk()) throw new Error("expected a refusal");
  return describeRefusal(result.error);
}

export const openRoster = (file: string) => succeed(Roster.open(file));
export const readRoster = (file: string) => openRoster(file).primaries();

/** The roots and the roster as they are on disk now. */
export const placesFor = (config: Config): Places => ({
  config,
  roots: succeed(readRoots(config)),
  roster: openRoster(config.rosterFile),
});

export function tempHome(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "sessions-")));
}

export function write({ file, body }: { file: string; body: string }) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  return file;
}

let transcripts = 0;

/**
 * A transcript for `dir` under a config dir's `projects/`, so `claude --continue` there has something
 * to pick up. `sdk-cli` is what a `claude -p` run leaves, which --continue ignores.
 */
export function conversation({
  configDir,
  dir,
  entrypoint = "cli",
}: {
  configDir: string;
  dir: string;
  entrypoint?: string;
}) {
  const slug = dir.replace(/[^A-Za-z0-9]/g, "-");
  return write({
    file: join(configDir, "projects", slug, `t${transcripts++}.jsonl`),
    body: `${JSON.stringify({ type: "user", entrypoint, cwd: dir, message: { content: "hi" } })}\n`,
  });
}

export function configFor({ home, env = {} }: { home: string; env?: NodeJS.ProcessEnv }): Config {
  // No real wait in tests: the survival check still runs, against the fake tmux. The watch after a
  // bulk pass is off unless a test turns it on.
  return loadConfig({ env: { SESSIONS_SETTLE_MS: "0", SESSIONS_WATCH_MS: "0", ...env }, home });
}

export interface Call {
  command: string;
  args: string[];
  options?: RunOptions;
}

export interface FakeExec extends Exec {
  calls: Call[];
}

type Reply = RunResult | string | undefined;

/**
 * A fake machine. The handler answers a call with stdout (exit 0), a full result, or undefined
 * (exit 1, as a missing session or failed command would). Every call is recorded.
 */
export function fakeExec(handler: (call: Call) => Reply = () => undefined): FakeExec {
  const calls: Call[] = [];
  return {
    calls,
    run({ command, args, ...options }) {
      const call: Call = { command, args, options };
      calls.push(call);
      const reply = handler(call);
      if (reply === undefined) return { code: 1, stdout: "", stderr: "" };
      if (typeof reply === "string") return { code: 0, stdout: reply, stderr: "" };
      return reply;
    },
  };
}

export const jsonl = (...records: object[]) =>
  records.map((record) => JSON.stringify(record)).join("\n") + "\n";

/**
 * A roster file's text from `folder<TAB>display name[<TAB>account]` lines, each folder under
 * `root`, so a test states its roster as briefly as the old two-column file did.
 */
export function rosterText({ root, spec }: { root: string; spec: string }): string {
  return spec
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [folder, name, account] = line.split("\t");
      const dir = join(root, folder!);
      const session = `ps-${basename(dir)
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")}`;
      return `${JSON.stringify({ dir, session, ...(name ? { name } : {}), ...(account ? { account } : {}) })}\n`;
    })
    .join("");
}

/** The roster as `{folder, session, name, account}`, folders relative to `root`, for assertions. */
export function rosterView({ file, root }: { file: string; root: string }) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const { dir, ...rest } = JSON.parse(line) as {
        dir: string;
        session: string;
        name?: string;
        account?: string;
      };
      return { folder: relative(root, dir), ...rest };
    });
}
