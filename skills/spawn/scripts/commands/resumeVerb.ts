import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { PASSES, type Planned, info } from "../machine/report.ts";
import { planStart } from "../primary/start.ts";
import { type Target, rosterTargets, startTargets } from "../primary/targets.ts";
import { type Clock } from "../reap/selfReap.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { planResume } from "../worktree/resume.ts";
import { selectWorktrees } from "../worktree/select.ts";
import { type Flags } from "./args.ts";
import { type RESUME } from "./flags.ts";
import { runVerb } from "./pass.ts";
import { type Selection, selectionFrom } from "./selection.ts";

interface ResumeCall {
  context: Context;
  flags: Flags<typeof RESUME>;
  extra: string[];
  clock: Clock;
}

interface Resuming extends ResumeCall {
  selection: Selection;
}

type Plans = Result<Planned[], Refusal>;

function planPrimaries({
  context,
  flags,
  extra,
  targets,
  fromRoster,
}: ResumeCall & { targets: Target[]; fromRoster: boolean }): Plans {
  const { prompt, account: explicit, "dry-run": dry = false } = flags;
  const options = { continueConversation: true, prompt, dry, explicit, extra, fromRoster };
  return planStart({ context, targets, ...options });
}

const worktreeOptions = ({ flags, extra }: ResumeCall) => ({
  reattach: flags.reattach === true,
  prompt: flags.prompt,
  account: flags.account,
  extra,
  dry: flags["dry-run"] === true,
});

function checkWorktrees({
  labels,
  paths,
  repos,
}: Selection): Result<{ labelOverride?: string }, Refusal> {
  if (!labels.length) return ok({});
  if (!paths.length) return repos.length === 1 ? ok({}) : refuse({ reason: "LABEL_NEEDS_ONE_DIR" });
  return paths.length === 1 && labels.length === 1
    ? ok({ labelOverride: labels[0] })
    : refuse({ reason: "PATH_AND_LABEL_NAME_ONE" });
}

/** With --path, --label names the session. */
function planNamedWorktrees(call: Resuming): Plans {
  const { context, selection } = call;
  const sweep = !selection.labels.length && !selection.paths.length;
  return checkWorktrees(selection).andThen(({ labelOverride }) =>
    selectWorktrees({ context, selection: { ...selection, all: false } }).andThen((candidates) => {
      const options = { ...worktreeOptions(call), labelOverride, sweep };
      return planResume({ context, candidates, options });
    })
  );
}

/** An empty roster is only an error when it is all that was asked for. */
function planRoster(call: Resuming): Plans {
  const { context, selection } = call;
  return rosterTargets(context)
    .orElse((refusal): Result<Target[], Refusal> => {
      if (selection.kind === "primary") return refuse(refusal);
      context.io.out("=> the roster is empty — no primary sessions to resume\n");
      return ok([]);
    })
    .andThen((targets) => planPrimaries({ ...call, targets, fromRoster: true }));
}

function planEveryWorktree(call: Resuming): Plans {
  const { context } = call;
  const selection = { all: true, repos: [], labels: [], paths: [] };
  return selectWorktrees({ context, selection }).andThen((candidates): Plans => {
    if (candidates.length)
      return planResume({
        context,
        candidates,
        options: { ...worktreeOptions(call), sweep: true },
      });
    info({ context, text: "no linked worktrees in the repos on the roster or under a root" });
    return ok([]);
  });
}

function planAll(call: Resuming): Plans {
  const { kind } = call.selection;
  return safeTry<Planned[], Refusal>(function* () {
    const primaries = kind === "worktree" ? [] : yield* planRoster(call);
    const worktrees = kind === "primary" ? [] : yield* planEveryWorktree(call);
    return ok([...primaries, ...worktrees]);
  });
}

function planNamed(call: Resuming): Plans {
  const { context, selection } = call;
  if (selection.worktree) return planNamedWorktrees(call);
  return startTargets({ context, typed: selection.repos }).andThen((targets) =>
    planPrimaries({ ...call, targets, fromRoster: false })
  );
}

export function resumeVerb(call: ResumeCall): Result<number, Refusal> {
  const { context, flags, clock } = call;
  const dry = flags["dry-run"] === true;
  return selectionFrom({ verb: "resume", flags }).andThen((selection): Result<number, Refusal> => {
    const { all, kind, worktree } = selection;
    const reachesWorktrees = worktree || (all && kind !== "primary");
    if (flags.reattach && !reachesWorktrees) return refuse({ reason: "REATTACH_ON_PRIMARY" });
    const resuming = { ...call, selection };
    return (all ? planAll(resuming) : planNamed(resuming)).andThen((plans) => {
      const options = all ? { dry, ordered: true, kind, watch: clock } : { dry };
      return runVerb({ context, verb: PASSES.resume, plans, options });
    });
  });
}
