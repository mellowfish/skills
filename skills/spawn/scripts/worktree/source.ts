import { basename } from "node:path";
import { output } from "../lib/exec.ts";
import {
  defaultBranch,
  gitRemote,
  gitSucceeds,
  gitText,
  hasBranch,
  originHas,
  worktreesOf,
} from "../lib/git.ts";
import { decodeJson, hasShape, isOptional, isString } from "../lib/shape.ts";
import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

interface InRepo {
  context: Context;
  repo: string;
}

export interface PullRequest {
  number: string;
  head: string;
  oid: string;
  state: string;
}

const isPullRequest = hasShape<{ headRefName: string; headRefOid: string; state?: string }>({
  headRefName: isString,
  headRefOid: isString,
  state: isOptional(isString),
});

export function readPullRequest({
  context: { exec },
  repo,
  number,
}: InRepo & { number: string }): Result<PullRequest, Refusal> {
  const args = ["pr", "view", number, "--json", "headRefName,headRefOid,state"];
  const text = output({ exec, command: "gh", args, cwd: repo }) ?? "";
  return decodeJson({ text, is: isPullRequest })
    .map(({ headRefName: head, headRefOid: oid, state = "" }) => ({ number, head, oid, state }))
    .mapErr((): Refusal => ({ reason: "PR_UNREADABLE", pr: number, repo: basename(repo) }));
}

/** `pull/<n>/head` resolves for a fork's pull request as well as for a branch on origin. */
export function fetchPullRequest({
  context,
  repo,
  pullRequest: { number, oid },
}: InRepo & { pullRequest: PullRequest }): Result<void, Refusal> {
  const args = ["fetch", "--quiet", "origin", `pull/${number}/head`];
  if (gitRemote({ context, cwd: repo, args }).code !== 0)
    return refuse({ reason: "PR_FETCH_FAILED", pr: number });
  const check = ["cat-file", "-e", `${oid}^{commit}`];
  return gitSucceeds({ exec: context.exec, cwd: repo, args: check })
    ? ok()
    : refuse({ reason: "PR_HEAD_MISSING", oid, repo: basename(repo) });
}

/** An existing branch `--checkout` takes over. */
export interface TakenBranch {
  /** It exists here already, and is checked out as it stands. */
  local: boolean;
  from: string;
  describe: string;
  notes: string[];
}

function checkIsFree({
  context: { exec },
  repo,
  branch,
}: InRepo & { branch: string }): Result<void, Refusal> {
  // `worktreesOf` leaves the main checkout out, and a branch parked there is the usual case.
  const inMain = gitText({ exec, cwd: repo, args: ["symbolic-ref", "-q", "--short", "HEAD"] });
  if (inMain === branch) return refuse({ reason: "BRANCH_IN_MAIN_CHECKOUT", branch, repo });
  const holder = worktreesOf({ exec, repo }).find((worktree) => worktree.branch === branch);
  return holder ? refuse({ reason: "BRANCH_IN_WORKTREE", branch, path: holder.path }) : ok();
}

/** A local branch is never moved: it may hold work origin does not. The gap is said instead. */
function gapNotes({ context: { exec }, repo, branch }: InRepo & { branch: string }): string[] {
  const count = (range: string) =>
    Number(gitText({ exec, cwd: repo, args: ["rev-list", "--count", range] }) ?? 0);
  const behind = count(`${branch}..origin/${branch}`);
  const ahead = count(`origin/${branch}..${branch}`);
  if (!behind && !ahead) return [];
  const gap = [ahead && `${ahead} ahead of`, behind && `${behind} behind`].filter(Boolean);
  return [`note      local ${branch} is ${gap.join(" and ")} origin/${branch} — left as it is`];
}

export function takeBranch({
  context,
  repo,
  branch,
  fetch,
}: InRepo & { branch: string; fetch: boolean }): Result<TakenBranch, Refusal> {
  const { exec, io } = context;
  const args = ["fetch", "--quiet", "origin", branch];
  if (fetch && gitRemote({ context, cwd: repo, args }).code !== 0)
    io.err(`sessions: could not fetch ${branch} from origin — using what is local\n`);
  const local = hasBranch({ exec, repo, branch });
  const onOrigin = originHas({ exec, repo, branch });
  if (!local && !onOrigin)
    return refuse({ reason: "BRANCH_UNKNOWN", branch, repo: basename(repo) });
  return checkIsFree({ context, repo, branch }).map(() =>
    local
      ? {
          local,
          from: branch,
          describe: `existing ${branch}`,
          notes: onOrigin ? gapNotes({ context, repo, branch }) : [],
        }
      : {
          local,
          from: `origin/${branch}`,
          describe: `origin/${branch} -> ${branch}, tracking it`,
          notes: [],
        }
  );
}

/** Origin's default branch, freshly fetched, since HEAD is often a half-finished feature branch. */
export function resolveBase({
  context,
  repo,
  noFetch,
  dry,
}: InRepo & { noFetch: boolean; dry: boolean }): string {
  const branch = defaultBranch({ exec: context.exec, repo });
  if (noFetch) return branch;
  const args = ["fetch", "--quiet", "origin", branch];
  if (dry || gitRemote({ context, cwd: repo, args }).code === 0) return `origin/${branch}`;
  context.io.err(`sessions: fetch failed; basing on local ${branch}\n`);
  return branch;
}
