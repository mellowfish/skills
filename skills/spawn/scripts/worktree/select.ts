import { basename, resolve } from "node:path";
import { type Worktree, isGit, mainCheckoutOf, repoOfWorktree, worktreesOf } from "../lib/git.ts";
import { isDir, samePath, tilde, uniqueByPath } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { dirFlag, gitRepos, resolveFolder } from "../machine/folders.ts";
import { isWorktreeSession, worktreeSessionFor } from "../machine/names.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { hasSession, sessionPath } from "../machine/tmux.ts";
import { Result, ok, safeTry } from "../shared/result.ts";
import { labelForWorktree, sanitizeLabel } from "./labels.ts";

export interface WorktreeSelection {
  /** Every linked worktree of every repo on the roster or under a root. */
  all?: boolean;
  repos: string[];
  labels: string[];
  paths: string[];
}

interface Typed {
  context: Context;
  typed: string;
}

export function resolveWorktreeRepo({ context, typed }: Typed): Result<string, Refusal> {
  const { exec, config } = context;
  return resolveFolder({ context, typed }).andThen(({ dir }) =>
    isGit(dir)
      ? ok<string, Refusal>(mainCheckoutOf({ exec, dir }))
      : refuse({ reason: "NOT_A_REPO", dir: tilde({ config, path: dir }), typed })
  );
}

export const resolveWorktreeRepos = ({ context, typed }: { context: Context; typed: string[] }) =>
  Result.combine(typed.map((repo) => resolveWorktreeRepo({ context, typed: repo })));

/** By path, directory name or label. */
export function worktreeNamed({
  context: { exec, config },
  worktree: { path, branch },
  typed,
}: Typed & { worktree: Worktree }): boolean {
  if (path === typed || basename(path) === typed) return true;
  const label = labelForWorktree({ exec, harness: config.harness, dir: path, branch });
  return label === typed || label === sanitizeLabel({ text: typed });
}

function worktreeAtPath({
  context,
  typed: path,
  repos,
}: Typed & { repos: string[] }): Result<Worktree, Refusal> {
  const { exec, cwd } = context;
  const dir = resolve(cwd ?? "", path);
  if (!isDir(dir) || !isGit(dir)) return refuse({ reason: "PATH_NOT_A_WORKTREE", path, dir });
  const main = repoOfWorktree({ exec, dir });
  if (!main) return refuse({ reason: "PATH_NOT_IN_A_REPO", path });
  const repo = basename(main);
  if (repos.length && !repos.some((other) => samePath(other, main)))
    return refuse({ reason: "PATH_IN_ANOTHER_REPO", path, repo });
  const hit = worktreesOf({ exec, repo: main }).find((worktree) => samePath(worktree.path, dir));
  const flag = () => dirFlag({ context, dir: main });
  return hit ? ok(hit) : refuse({ reason: "PATH_IS_MAIN_CHECKOUT", path, repo, flag: flag() });
}

function worktreesIn({
  context,
  repo,
  labels,
}: {
  context: Context;
  repo: string;
  labels: string[];
}): Result<Worktree[], Refusal> {
  const worktrees = worktreesOf({ exec: context.exec, repo });
  if (!worktrees.length) return refuse({ reason: "NO_WORKTREES", repo: basename(repo) });
  if (!labels.length) return ok(worktrees);
  const named = (typed: string): Result<Worktree, Refusal> => {
    const hit = worktrees.find((worktree) => worktreeNamed({ context, worktree, typed }));
    return hit ? ok(hit) : refuse({ reason: "WORKTREE_UNKNOWN", typed, repo: basename(repo) });
  };
  return Result.combine(labels.map(named));
}

const unique = (items: Worktree[]) => uniqueByPath({ items, pathOf: ({ path }) => path });

/** Hand-made worktrees count too. With --path, --label names the session instead. */
export function selectWorktrees({
  context,
  selection: { all, repos: typed, labels, paths },
}: {
  context: Context;
  selection: WorktreeSelection;
}): Result<Worktree[], Refusal> {
  const { exec } = context;
  if (all) return ok(unique(gitRepos(context).flatMap((repo) => worktreesOf({ exec, repo }))));
  return safeTry<Worktree[], Refusal>(function* () {
    const repos = yield* resolveWorktreeRepos({ context, typed });
    const found: Worktree[] = [];
    for (const path of paths) found.push(yield* worktreeAtPath({ context, typed: path, repos }));
    if (!paths.length)
      for (const repo of repos) found.push(...(yield* worktreesIn({ context, repo, labels })));
    return ok(unique(found));
  });
}

/** `wts-` always goes in front, so no spelling of a label reaches a `ps-` session. */
export function sessionsForLabels({
  context,
  labels,
  repos,
}: {
  context: Context;
  labels: string[];
  repos: string[];
}): Result<string[], Refusal> {
  const { exec } = context;
  const sessionFor = ({ label, mains }: { label: string; mains: string[] }) => {
    if (isWorktreeSession(label)) return refuse({ reason: "LABEL_HAS_PREFIX", label });
    const session = worktreeSessionFor(label);
    if (!mains.length || !hasSession({ exec, name: session })) return ok<string, Refusal>(session);
    const at = sessionPath({ exec, target: session });
    const main = at && isDir(at) ? repoOfWorktree({ exec, dir: at }) : undefined;
    return main && mains.some((other) => samePath(other, main))
      ? ok<string, Refusal>(session)
      : refuse({ reason: "SESSION_IN_ANOTHER_REPO", session, repos, at });
  };
  return resolveWorktreeRepos({ context, typed: repos }).andThen(
    (mains): Result<string[], Refusal> =>
      Result.combine(labels.map((label): Result<string, Refusal> => sessionFor({ label, mains })))
  );
}
