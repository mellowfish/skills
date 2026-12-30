import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Config } from "../machine/config.ts";
import { type Exec, type RunResult, linesOf, output } from "./exec.ts";
import { isDir, samePath } from "./paths.ts";

interface GitCall {
  exec: Exec;
  cwd: string;
  args: string[];
}

export const git = ({ exec, cwd, args }: GitCall): RunResult =>
  exec.run({ command: "git", args, cwd });

export const gitSucceeds = (call: GitCall) => git(call).code === 0;

export const gitText = ({ exec, cwd, args }: GitCall): string | undefined =>
  output({ exec, command: "git", args, cwd })?.trim() || undefined;

/** Asks origin without ever prompting: a credential problem fails instead of hanging. */
export function gitRemote({
  context: { exec, config },
  cwd,
  args,
}: {
  context: { exec: Exec; config: Pick<Config, "env"> };
  cwd: string;
  args: string[];
}): RunResult {
  return exec.run({
    command: "git",
    args,
    cwd,
    env: { ...config.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

export const isGit = (dir: string) => existsSync(join(dir, ".git"));
/** A linked worktree's `.git` is a file. */
export const isMainCheckout = (dir: string) => isDir(join(dir, ".git"));

export const gitConfig = ({ exec, dir, key }: { exec: Exec; dir: string; key: string }) =>
  output({ exec, command: "git", args: ["config", "--get", key], cwd: dir })?.replace(/\n$/, "") ||
  undefined;

export const gitPath = ({ exec, worktree, name }: { exec: Exec; worktree: string; name: string }) =>
  gitText({
    exec,
    cwd: worktree,
    args: ["rev-parse", "--path-format=absolute", "--git-path", name],
  });

export const hasRef = ({ exec, repo, ref }: { exec: Exec; repo: string; ref: string }) =>
  gitSucceeds({ exec, cwd: repo, args: ["show-ref", "--verify", "--quiet", ref] });
export const hasBranch = ({ exec, repo, branch }: { exec: Exec; repo: string; branch: string }) =>
  hasRef({ exec, repo, ref: `refs/heads/${branch}` });
/** As last fetched. */
export const originHas = ({ exec, repo, branch }: { exec: Exec; repo: string; branch: string }) =>
  hasRef({ exec, repo, ref: `refs/remotes/origin/${branch}` });

export const branchTip = ({ exec, main, branch }: { exec: Exec; main: string; branch: string }) =>
  gitText({ exec, cwd: main, args: ["rev-parse", "--verify", "-q", `refs/heads/${branch}`] });

export const defaultBranch = ({ exec, repo }: { exec: Exec; repo: string }) =>
  gitText({
    exec,
    cwd: repo,
    args: ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
  })?.replace(/^origin\//, "") || "main";

export interface Worktree {
  path: string;
  /** Absent when it is detached. */
  branch?: string;
  head: string;
}

function parseWorktree(block: string): Worktree | undefined {
  const field = (name: string) =>
    block
      .split("\n")
      .find((line) => line.startsWith(`${name} `))
      ?.slice(name.length + 1);
  const path = field("worktree");
  if (path === undefined) return undefined;
  const branch = field("branch")?.replace(/^refs\/heads\//, "");
  return { path, head: field("HEAD") ?? "", ...(branch && { branch }) };
}

/** The linked ones only: the main checkout is a primary session's business. */
export function worktreesOf({ exec, repo }: { exec: Exec; repo: string }): Worktree[] {
  const [, ...linked] = (
    output({ exec, command: "git", args: ["worktree", "list", "--porcelain"], cwd: repo }) ?? ""
  )
    .split("\n\n")
    .map(parseWorktree)
    .filter((worktree) => worktree !== undefined);
  return linked.filter((worktree) => !samePath(worktree.path, repo));
}

export const repoOfWorktree = ({ exec, dir }: { exec: Exec; dir: string }): string | undefined =>
  gitText({
    exec,
    cwd: dir,
    args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  })?.replace(/\/\.git\/?$/, "");

export const isLinkedWorktree = ({
  exec,
  main,
  dir,
}: {
  exec: Exec;
  main: string;
  dir: string;
}): boolean => worktreesOf({ exec, repo: main }).some((worktree) => samePath(worktree.path, dir));

export const mainCheckoutOf = ({ exec, dir }: { exec: Exec; dir: string }) =>
  isMainCheckout(dir) ? dir : (repoOfWorktree({ exec, dir }) ?? dir);

export const branchPointingAt = ({ exec, dir }: { exec: Exec; dir: string }) =>
  linesOf(
    output({
      exec,
      command: "git",
      args: ["for-each-ref", "--format=%(refname:short)", "--points-at", "HEAD", "refs/heads"],
      cwd: dir,
    })
  )[0];

/** For showing: `?` when it cannot be read, `-` with no git, `HEAD` when detached. */
export function branchAt({ exec, dir }: { exec: Exec; dir: string | undefined }): string {
  if (!dir || !existsSync(dir)) return "?";
  if (!isGit(dir)) return "-";
  return gitText({ exec, cwd: dir, args: ["rev-parse", "--abbrev-ref", "HEAD"] }) ?? "?";
}

export const shortSha = (sha: string) => sha.slice(0, 7);

export function unlockWorktree({
  exec,
  main,
  worktree,
}: {
  exec: Exec;
  main: string;
  worktree: string;
}) {
  git({ exec, cwd: main, args: ["worktree", "unlock", worktree] });
}

export function lockWorktree({
  exec,
  main,
  worktree,
  reason,
}: {
  exec: Exec;
  main: string;
  worktree: string;
  reason: string;
}) {
  git({ exec, cwd: main, args: ["worktree", "lock", "--reason", reason, worktree] });
}
