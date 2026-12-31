import { branchAt, branchTip, isGit, isLinkedWorktree, repoOfWorktree } from "../lib/git.ts";
import { type Context } from "../machine/context.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import { panePid } from "../machine/tmux.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import {
  branchVerdict,
  branchWhereabouts,
  detachedHead,
  isReviewBranch,
  noBranch,
  workBesidesBrief,
} from "./branchVerdict.ts";
import { type BranchChoice, occupiedBySomeoneElse } from "./reap.ts";

/** What a reap would take: a branch, or the commit of a detached worktree. */
export type Doomed = { main: string } & (
  | {
      branch: string;
      tip?: string;
      /** Why it is not merged, when a person has said it may go anyway. */
      unmerged?: string;
      detachedAt?: undefined;
    }
  | { detachedAt: string; branch?: undefined; tip?: undefined; unmerged?: undefined }
);

interface Judged {
  context: Context;
  main: string;
  worktree: string;
  choice?: BranchChoice;
}

function checkBranch({ context, main, worktree, choice }: Judged): Result<Doomed, Refusal> {
  const { exec } = context;
  const branch = branchAt({ exec, dir: worktree });
  if (noBranch(branch))
    return detachedHead({ context, worktree, branch }).map(({ at }) => ({ main, detachedAt: at }));
  const doomed = { main, branch, tip: branchTip({ exec, main, branch }) };
  if (isReviewBranch(branch)) return ok(doomed);
  return branchVerdict({ context, main, branch })
    .map((): Doomed => doomed)
    .orElse((refusal): Result<Doomed, Refusal> => {
      const why = describeRefusal(refusal);
      if (choice) return ok({ ...doomed, unmerged: why });
      const whereabouts = branchWhereabouts({ context, main, branch });
      return refuse({ reason: "BRANCH_NEEDS_CHOICE", branch, why, whereabouts });
    });
}

function checkWork({ context, worktree }: Judged): Result<void, Refusal> {
  const work = workBesidesBrief({ context, worktree });
  if (!work) return refuse({ reason: "STATUS_UNREADABLE", path: worktree });
  return work.length ? refuse({ reason: "WORK_IN_WORKTREE", paths: work }) : ok();
}

/** Every guard `reap` has, asked while the session is still there to be told. */
export function checkSelf({
  context,
  session,
  worktree,
  choice,
}: {
  context: Context;
  session: string;
  worktree: string | undefined;
  choice?: BranchChoice;
}): Result<Doomed & { worktree: string }, Refusal> {
  const { exec, registry } = context;
  return safeTry<Doomed & { worktree: string }, Refusal>(function* () {
    if (!registry.isRegistered(panePid({ exec, target: session })))
      return refuse({ reason: "SELF_NOT_REGISTERED" });
    if (!worktree || !isGit(worktree))
      return refuse({ reason: "SELF_NOT_IN_WORKTREE", path: worktree });
    const main = repoOfWorktree({ exec, dir: worktree });
    if (!main || !isLinkedWorktree({ exec, main, dir: worktree }))
      return refuse({ reason: "SELF_NOT_LINKED", path: worktree });
    if (occupiedBySomeoneElse({ context, worktree, except: session }))
      return refuse({ reason: "SELF_SHARES_WORKTREE" });
    const judged = { context, main, worktree, choice };
    yield* checkWork(judged);
    const doomed = yield* checkBranch(judged);
    return ok({ ...doomed, worktree });
  });
}
