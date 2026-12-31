import { type Checkout, filesAt, git, openCheckout, tryGit } from "../lib/git.ts";
import { type PendingReview, pendingReview } from "../lib/github.ts";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Deps } from "../lib/types.ts";
import { nonEmptyLines, ticketFromBranch } from "../lib/util.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Brief, readBrief } from "./brief.ts";
import { readCalibration } from "./calibration.ts";
import { isExcluded } from "./exclusions.ts";
import { chooseOutput } from "./output.ts";
import { type PlanningDoc, findPlanningDoc, workIdentity } from "./planning.ts";
import { type PriorPass, findPriorPasses } from "./priorPasses.ts";
import { type Target, findTarget } from "./target.ts";

export interface PrepareArgs {
  pr?: number;
  base?: string;
  output?: string;
  brief?: string;
  calibrationRef?: string;
}

interface ChangedFiles {
  included: string[];
  excluded: string[];
}

export interface ReviewPlan extends ChangedFiles {
  repo: string;
  target: Target;
  ticket: string | null;
  planning: PlanningDoc;
  output: string;
  calibration: string | null;
  calibrationRef: string | undefined;
  brief: Brief | null;
  prior: PriorPass[];
  pending: PendingReview | null;
  modifiedCount: number;
}

function changedFiles({
  checkout,
  target: { base, head },
}: {
  checkout: Checkout;
  target: Target;
}): Result<ChangedFiles, Refusal> {
  const args = ["diff", "--name-only", "--no-renames", "-z", base, head];
  return git({ checkout, args }).andThen((listing): Result<ChangedFiles, Refusal> => {
    const changed = listing.split("\0").filter(Boolean);
    const included = changed.filter((file) => !isExcluded(file));
    return included.length
      ? ok({ included, excluded: changed.filter(isExcluded) })
      : refuse({ reason: "ALL_EXCLUDED", count: changed.length });
  });
}

function countModified(checkout: Checkout): number {
  const args = ["status", "--porcelain", "--untracked-files=no"];
  return nonEmptyLines(tryGit({ checkout, args }).stdout).length;
}

export function planReview({
  deps,
  args,
}: {
  deps: Deps;
  args: PrepareArgs;
}): Result<ReviewPlan, Refusal> {
  return safeTry<ReviewPlan, Refusal>(function* () {
    const checkout = yield* openCheckout(deps);
    const target = yield* findTarget({ checkout, pr: args.pr, base: args.base });
    const { branch, head } = target;
    const files = yield* changedFiles({ checkout, target });

    const ticket = ticketFromBranch(branch);
    const tracked = yield* filesAt({ checkout, ref: head });
    const planning = findPlanningDoc({ tracked, ticket, branch });
    const work = { doc: planning.path, ticket, branch };
    const output = yield* chooseOutput({ checkout, head, work, requested: args.output });

    const { calibrationRef } = args;
    const identity = workIdentity(work);
    return ok({
      repo: checkout.repo,
      target,
      ...files,
      ticket,
      planning,
      output,
      calibrationRef,
      calibration: yield* readCalibration({ checkout, ref: calibrationRef }),
      brief: yield* readBrief({ cwd: deps.cwd, path: args.brief }),
      prior: yield* findPriorPasses({ checkout, target, identity, output }),
      pending:
        target.mode === "teammate-pr" ? yield* pendingReview({ checkout, pr: target.pr }) : null,
      modifiedCount: countModified(checkout),
    });
  });
}
