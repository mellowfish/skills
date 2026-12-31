import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkFence } from "../commands/stages.ts";
import { type Refusal, describeRefusal } from "../lib/refusal.ts";
import { type Deps, type Exec, type ExecResult, realExec } from "../lib/types.ts";
import { ARMED, PROBE } from "../run/fence.ts";
import { type Result } from "../shared/result.ts";

export const NOW = new Date(2026, 10, 13, 14, 32);

export function succeed<T>(result: Result<T, Refusal>): T {
  if (result.isErr()) throw new Error(`refused: ${describeRefusal(result.error)}`);
  return result.value;
}

export function refusalOf(result: Result<unknown, Refusal>): string {
  if (result.isOk()) throw new Error("expected a refusal");
  return describeRefusal(result.error);
}

export function makeTempDir(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "br-test-")));
}

export function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function initRepo(): string {
  const dir = makeTempDir();
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.email", "t@example.com");
  sh(dir, "config", "user.name", "T");
  sh(dir, "config", "commit.gpgsign", "false");
  return dir;
}

export function commit({
  repo,
  files,
  message = "c",
}: {
  repo: string;
  files: Record<string, string | null>;
  message?: string;
}): string {
  for (const [path, content] of Object.entries(files)) {
    const absolutePath = join(repo, path);
    if (content === null) rmSync(absolutePath, { force: true });
    else {
      mkdirSync(dirname(absolutePath), { recursive: true });
      writeFileSync(absolutePath, content);
    }
  }
  sh(repo, "add", "-A", "-f");
  sh(repo, "commit", "-q", "--allow-empty", "-m", message);
  return sh(repo, "rev-parse", "HEAD");
}

export type GhFake = (args: string[]) => ExecResult | undefined;

export function harness({ cwd, gh, now = NOW }: { cwd: string; gh?: GhFake; now?: Date }) {
  const out: string[] = [];
  const err: string[] = [];
  const ghCalls: string[][] = [];
  const exec: Exec = ({ command, args, ...options }) => {
    if (command === "gh") {
      ghCalls.push(args);
      return gh?.(args) ?? { code: 1, stdout: "", stderr: "gh not faked" };
    }
    return realExec({ command, args, ...options });
  };
  const deps: Deps = {
    cwd,
    exec,
    now: () => now,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { deps, out, err, ghCalls };
}

export const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });

export function featureRepo({
  branch,
  files,
  baseFiles = { "README.md": "hi\n" },
}: {
  branch: string;
  files: Record<string, string | null>;
  baseFiles?: Record<string, string>;
}): string {
  const repo = initRepo();
  commit({ repo, files: baseFiles, message: "base" });
  sh(repo, "switch", "-q", "-c", branch);
  commit({ repo, files, message: "work" });
  return repo;
}

export function runDirOf({ repo, out }: { repo: string; out: string[] }): string {
  const line = out.find((line) => line.startsWith("run: "));
  if (!line) throw new Error(`no run line in ${JSON.stringify(out)}`);
  return join(repo, line.slice(5));
}

export function read(...segments: string[]): string {
  return readFileSync(join(...segments), "utf8");
}

export function armFence(run: string): void {
  writeFileSync(join(run, PROBE), "probe\n");
  writeFileSync(join(run, ARMED), "armed\n");
  succeed(checkFence({ deps: harness({ cwd: run }).deps, runArg: run }));
}
