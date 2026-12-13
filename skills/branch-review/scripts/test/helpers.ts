import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ARMED, PROBE } from "../lib/fence.ts";
import { checkFence } from "../lib/stages.ts";
import { type Deps, type Exec, type ExecResult, realExec } from "../lib/types.ts";

export const NOW = new Date(2026, 10, 13, 14, 32);

export function tmp(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "br-test-")));
}

export function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function initRepo(): string {
  const dir = tmp();
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.email", "t@example.com");
  sh(dir, "config", "user.name", "T");
  sh(dir, "config", "commit.gpgsign", "false");
  return dir;
}

/** Write (string) or delete (null) files, then commit. Returns the new HEAD sha. */
export function commit(repo: string, files: Record<string, string | null>, msg = "c"): string {
  for (const [p, content] of Object.entries(files)) {
    const abs = path.join(repo, p);
    if (content === null) fs.rmSync(abs, { force: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
  sh(repo, "add", "-A", "-f");
  sh(repo, "commit", "-q", "--allow-empty", "-m", msg);
  return sh(repo, "rev-parse", "HEAD");
}

export type GhFake = (args: string[]) => ExecResult | undefined;

export function harness(cwd: string, gh?: GhFake, now: Date = NOW) {
  const out: string[] = [];
  const err: string[] = [];
  const ghCalls: string[][] = [];
  const exec: Exec = (cmd, args, opts) => {
    if (cmd === "gh") {
      ghCalls.push(args);
      return gh?.(args) ?? { code: 1, stdout: "", stderr: "gh not faked" };
    }
    return realExec(cmd, args, opts);
  };
  const deps: Deps = {
    cwd,
    exec,
    now: () => now,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  };
  return { deps, out, err, ghCalls };
}

export const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });

/** A main branch with one commit, plus a feature branch checked out with `files` committed on it. */
export function featureRepo(
  branch: string,
  files: Record<string, string | null>,
  baseFiles: Record<string, string> = { "README.md": "hi\n" }
): string {
  const repo = initRepo();
  commit(repo, baseFiles, "base");
  sh(repo, "switch", "-q", "-c", branch);
  commit(repo, files, "work");
  return repo;
}

export function runDirOf(repo: string, out: string[]): string {
  const line = out.find((l) => l.startsWith("run: "));
  if (!line) throw new Error(`no run line in ${JSON.stringify(out)}`);
  return path.join(repo, line.slice(5));
}

export function read(...p: string[]): string {
  return fs.readFileSync(path.join(...p), "utf8");
}

/** Stand in for the hook: write the probe and the marker it would leave, then check the fence. */
export function armFence(run: string): void {
  fs.writeFileSync(path.join(run, PROBE), "probe\n");
  fs.writeFileSync(path.join(run, ARMED), "armed\n");
  checkFence(harness(run).deps, run);
}
