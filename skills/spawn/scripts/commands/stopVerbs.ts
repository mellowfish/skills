import { type Context } from "../machine/context.ts";
import { type Refusal } from "../machine/refusal.ts";
import { PASSES, type Planned, info } from "../machine/report.ts";
import { worktreeSessions } from "../machine/tmux.ts";
import { planRestart, planStop } from "../primary/restart.ts";
import {
  type Named,
  type Target,
  restartTargets,
  runningTargets,
  stopTargets,
} from "../primary/targets.ts";
import { type Clock } from "../reap/selfReap.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { planRestartWorktrees, planStopWorktrees } from "../worktree/restart.ts";
import { sessionsForLabels } from "../worktree/select.ts";
import { type Flags } from "./args.ts";
import { type RESTART, type STOP } from "./flags.ts";
import { runVerb } from "./pass.ts";
import { type Selection, selectionFrom } from "./selection.ts";

type Plans = Result<Planned[], Refusal>;

/** How a verb that ends sessions finds and plans each kind. */
interface Planner {
  planNamed: (typed: string[]) => Plans;
  planPrimaries: (targets: Target[]) => Plans;
  planWorktrees: (sessions: string[]) => Plans;
}

interface Planning {
  context: Context;
  selection: Selection;
  planner: Planner;
}

function planEvery({ context, selection: { kind }, planner }: Planning): Plans {
  return safeTry<Planned[], Refusal>(function* () {
    const plans: Planned[] = [];
    if (kind !== "worktree") {
      const targets = runningTargets(context);
      if (targets.length) plans.push(...(yield* planner.planPrimaries(targets)));
      else info({ context, text: "no ps- sessions running" });
    }
    if (kind !== "primary") {
      const sessions = worktreeSessions(context.exec);
      if (sessions.length) plans.push(...(yield* planner.planWorktrees(sessions)));
      else info({ context, text: "no wts- sessions running" });
    }
    return ok(plans);
  });
}

function planSelection(planning: Planning): Plans {
  const { context, selection, planner } = planning;
  const { all, worktree, labels, repos } = selection;
  if (all) return planEvery(planning);
  return worktree
    ? sessionsForLabels({ context, labels, repos }).andThen(planner.planWorktrees)
    : planner.planNamed(repos);
}

export function stopVerb({
  context,
  flags,
}: {
  context: Context;
  flags: Flags<typeof STOP>;
}): Result<number, Refusal> {
  const options = { force: flags.force === true, dry: flags["dry-run"] === true };
  const planPrimaries = (targets: Named[]) => planStop({ context, targets, ...options });
  const planner: Planner = {
    planNamed: (typed) => stopTargets({ context, typed }).andThen(planPrimaries),
    planPrimaries,
    planWorktrees: (sessions) => ok(planStopWorktrees({ context, sessions, ...options })),
  };
  return selectionFrom({ verb: "stop", flags }).andThen((selection) =>
    planSelection({ context, selection, planner }).andThen((plans) => {
      const { all: ordered, kind } = selection;
      const passOptions = { dry: options.dry, ordered, kind };
      return runVerb({ context, verb: PASSES.stop, plans, options: passOptions });
    })
  );
}

export function restartVerb({
  context,
  flags,
  extra,
  clock,
}: {
  context: Context;
  flags: Flags<typeof RESTART>;
  extra: string[];
  clock: Clock;
}): Result<number, Refusal> {
  const { account, prompt, force = false, "dry-run": dry = false } = flags;
  const options = { force, dry, account, prompt, extra };
  const planPrimaries = (targets: Target[]) => planRestart({ context, targets, ...options });
  const planner: Planner = {
    planNamed: (typed) => restartTargets({ context, typed }).andThen(planPrimaries),
    planPrimaries,
    planWorktrees: (sessions) => planRestartWorktrees({ context, sessions, options }),
  };
  const note = context.config.harness.restartNote;
  return selectionFrom({ verb: "restart", flags }).andThen((selection) =>
    planSelection({ context, selection, planner }).andThen((plans) => {
      const { all: ordered, kind } = selection;
      const passOptions = { dry, ordered, kind, note, watch: ordered ? clock : undefined };
      return runVerb({ context, verb: PASSES.restart, plans, options: passOptions });
    })
  );
}
