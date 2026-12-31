import { isMissing, linesOf, output } from "../lib/exec.ts";
import {
  branchTip,
  defaultBranch,
  git,
  gitConfig,
  gitRemote,
  gitSucceeds,
  gitText,
  originHas,
  shortSha,
} from "../lib/git.ts";
import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

interface Branch {
  context: Context;
  main: string;
  branch: string;
}

/** Where a branch's work already is, in words. */
type Merged = string;

const isAncestor = ({ context: { exec }, main, branch, of }: Branch & { of: string }) =>
  gitSucceeds({
    exec,
    cwd: main,
    args: ["merge-base", "--is-ancestor", `refs/heads/${branch}`, of],
  });

/** The names its pull request may have: a branch may be pushed without its local prefix. */
function pushedNames({ context: { exec, config }, main, branch }: Branch): string[] {
  const prefixes = [
    config.harness.branchPrefix,
    gitConfig({ exec, dir: main, key: "sessions.branchPrefix" }),
  ];
  const bare = prefixes
    .filter((prefix) => prefix && branch.startsWith(prefix))
    .map((prefix) => branch.slice(prefix?.length));
  return [...new Set([branch, ...bare])];
}

/** The heads of its merged pull requests. */
function mergedHeads(target: Branch): Result<string[], Refusal> {
  const { exec } = target.context;
  for (const name of pushedNames(target)) {
    const query = ["--state", "merged", "--json", "headRefOid", "--jq", ".[].headRefOid"];
    const args = ["pr", "list", "--head", name, ...query];
    const result = exec.run({ command: "gh", args, cwd: target.main });
    if (isMissing(result)) return refuse({ reason: "UNMERGED_WITHOUT_GH" });
    if (result.code !== 0) return refuse({ reason: "UNMERGED_GH_FAILED" });
    const heads = linesOf(result.stdout);
    if (heads.length) return ok(heads);
  }
  return refuse({ reason: "UNMERGED" });
}

/** Over the paths the branch touched only, so later work elsewhere on the target is no matter. */
function checkLanded({
  context: { exec },
  main,
  branch,
  target,
}: Branch & { target: string }): Result<void, Refusal> {
  const ref = `refs/heads/${branch}`;
  const base = gitText({ exec, cwd: main, args: ["merge-base", ref, target] });
  if (!base) return refuse({ reason: "MERGED_WITHOUT_BASE", target });
  const args = ["diff", "--name-only", "--no-renames", "-z", base, ref];
  const listing = output({ exec, command: "git", args, cwd: main });
  if (listing === undefined) return refuse({ reason: "MERGED_PATHS_UNREADABLE" });
  const paths = listing.split("\0").filter(Boolean);
  const same =
    !paths.length ||
    gitSucceeds({ exec, cwd: main, args: ["diff", "--quiet", ref, target, "--", ...paths] });
  return same ? ok() : refuse({ reason: "CHANGED_SINCE_MERGE", target });
}

/** GitHub lands new commits however it merges, so git alone calls every merged branch unmerged. */
function mergedByPullRequest(target: Branch): Result<Merged, Refusal> {
  const { context, main, branch } = target;
  const { exec } = context;
  return safeTry<Merged, Refusal>(function* () {
    const tip = branchTip({ exec, main, branch });
    if (!tip) return refuse({ reason: "BRANCH_NOT_FOUND" });
    const heads = yield* mergedHeads(target);
    if (!heads.includes(tip))
      yield* checkLanded({ ...target, target: `origin/${defaultBranch({ exec, repo: main })}` });
    return ok("PR merged");
  });
}

/** An upstream is never proof: that copy may since have been deleted or rewritten. */
export function branchVerdict(target: Branch): Result<Merged, Refusal> {
  const { context, main } = target;
  if (isAncestor({ ...target, of: "HEAD" })) return ok("merged into the main checkout's HEAD");
  const name = defaultBranch({ exec: context.exec, repo: main });
  // A dry run fetches too: on a stale origin, a branch that just merged reads as unmerged.
  gitRemote({ context, cwd: main, args: ["fetch", "--quiet", "origin", name] });
  if (isAncestor({ ...target, of: `origin/${name}` }))
    return ok(`origin/${name} holds every commit`);
  return mergedByPullRequest(target);
}

/** Where an unmerged branch exists, for whoever decides whether to delete it here. */
export function branchWhereabouts({ context, main, branch }: Branch): string {
  const { exec } = context;
  const args = ["ls-remote", "--heads", "origin", `refs/heads/${branch}`];
  const result = gitRemote({ context, cwd: main, args });
  if (result.code !== 0) {
    const seen = originHas({ exec, repo: main, branch });
    return `it exists locally${seen ? " and on origin" : ", not on origin"}, as last fetched`;
  }
  const remote = result.stdout.trim().split(/\s+/)[0];
  if (!remote) return "it exists only locally, not on origin";
  const same = remote === branchTip({ exec, main, branch });
  return `it exists locally and on origin, at ${same ? "the same commit" : "different commits"}`;
}

export const isReviewBranch = (branch: string) => branch.endsWith("-review");

/** `branchAt` answers `HEAD` for a detached worktree and `?` for an unreadable one. */
export const noBranch = (branch: string) => !branch || branch === "?" || branch === "HEAD";

export interface HeldCommit {
  at: string;
  /** A branch, tag or remote branch that contains it. */
  by: string;
}

/** Git removes a clean detached worktree without a word, and with it the last name of its commits. */
export function detachedHead({
  context: { exec },
  worktree,
  branch,
}: {
  context: Context;
  worktree: string;
  branch: string;
}): Result<HeldCommit, Refusal> {
  const at =
    branch === "HEAD"
      ? gitText({ exec, cwd: worktree, args: ["rev-parse", "--verify", "-q", "HEAD"] })
      : undefined;
  if (!at) return refuse({ reason: "HEAD_UNREADABLE" });
  const query = ["for-each-ref", "--count=1", "--format=%(refname:short)", `--contains=${at}`];
  const args = [...query, "refs/heads", "refs/tags", "refs/remotes"];
  const by = gitText({ exec, cwd: worktree, args });
  return by ? ok({ at, by }) : refuse({ reason: "HEAD_ON_NO_REF", worktree, sha: shortSha(at) });
}

/** Changed paths other than the brief `start` copied in; undefined when git cannot say. */
export function workBesidesBrief({
  context: { exec, config },
  worktree,
}: {
  context: Context;
  worktree: string;
}): string[] | undefined {
  // Every file, or a brief alone in an untracked folder would hide behind the folder's name.
  const args = ["status", "--porcelain", "--untracked-files=all"];
  const result = git({ exec, cwd: worktree, args });
  if (result.code !== 0) return undefined;
  return result.stdout
    .split("\n")
    .filter((line) => line.trim() !== "" && line !== `?? ${config.harness.briefPath}`)
    .map((line) => line.slice(3));
}
