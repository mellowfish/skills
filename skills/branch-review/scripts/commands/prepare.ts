import { relative } from "node:path";
import { type Refusal } from "../lib/refusal.ts";
import { type Deps } from "../lib/types.ts";
import { shortSha } from "../lib/util.ts";
import { type PrepareArgs, type ReviewPlan, planReview } from "../prepare/plan.ts";
import { type Run, createRun } from "../prepare/runDirectory.ts";
import { type Result } from "../shared/result.ts";

function summarize({ plan, run: { fields } }: { plan: ReviewPlan; run: Run }): string {
  const { target, planning, included, excluded, calibrationRef } = plan;
  const { branch, base, head, baseRef } = target;
  const owner = target.mode === "own" ? "own" : `teammate PR #${target.pr}`;
  const calibrationSource = calibrationRef ? ` (from ${calibrationRef})` : "";
  return [
    `${owner} ${branch} ${shortSha(base)}..${shortSha(head)} (base from ${baseRef})`,
    `${included.length} files (${excluded.length} excluded)`,
    `planning-doc: ${planning.source}`,
    `findings: ${plan.output}`,
    `calibration: ${fields.calibration}${calibrationSource}`,
    `brief: ${plan.brief?.context ? "yes" : "none"}`,
    `leads: ${fields.leads}`,
    `prior-passes: ${fields["prior-passes"]}`,
    `pruned: ${fields.pruned}`,
  ].join(" · ");
}

export function prepare({ deps, args }: { deps: Deps; args: PrepareArgs }): Result<void, Refusal> {
  return planReview({ deps, args }).map((plan) => {
    const run = createRun({ plan, now: deps.now() });
    deps.out(`run: ${relative(plan.repo, run.dir)}`);
    deps.out(summarize({ plan, run }));
    if (plan.target.mode === "own" && plan.modifiedCount > 0) {
      deps.out(
        `note: ${plan.modifiedCount} modified tracked file(s) in the working tree are not in this review (committed state only)`
      );
    }
  });
}
