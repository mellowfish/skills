import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { PASSES } from "../machine/report.ts";
import { planStart } from "../primary/start.ts";
import { startTargets } from "../primary/targets.ts";
import { type Result } from "../shared/result.ts";
import { startWorktree } from "../worktree/start.ts";
import { type Flags } from "./args.ts";
import { type START, isWorktreeStart } from "./flags.ts";
import { runVerb } from "./pass.ts";

interface StartCall {
  context: Context;
  flags: Flags<typeof START>;
  extra: string[];
  now: () => Date;
}

function startNewWorktree({ context, flags, extra, now }: StartCall): Result<number, Refusal> {
  const { dir: repos = [], "no-fetch": noFetch = false, "dry-run": dry = false, ...rest } = flags;
  if (rest.continue) return refuse({ reason: "CONTINUE_ON_WORKTREE" });
  const [repo, ...others] = repos;
  if (repo === undefined || others.length)
    return refuse({ reason: "WORKTREE_NEEDS_ONE_DIR", given: repos.length });
  const options = { ...rest, repo, noFetch, dry, extra, now };
  return startWorktree({ context, options }).map(() => 0);
}

function startPrimaries({ context, flags, extra }: StartCall): Result<number, Refusal> {
  const { dir: typed = [], session, prompt, account: explicit, "dry-run": dry = false } = flags;
  if (!typed.length) return refuse({ reason: "START_NAMES_NOTHING" });
  const continueConversation = flags.continue === true;
  const options = { continueConversation, prompt, dry, explicit, extra, fromRoster: false };
  return startTargets({ context, typed, session })
    .andThen((targets) => planStart({ context, targets, ...options }))
    .andThen((plans) => runVerb({ context, verb: PASSES.start, plans, options: { dry } }));
}

export function startVerb(call: StartCall): Result<number, Refusal> {
  const { flags } = call;
  const isWorktree = isWorktreeStart(flags);
  if (isWorktree && flags.session !== undefined)
    return refuse({ reason: "SESSION_FLAG_ON_WORKTREE" });
  if (flags.prompt !== undefined && (flags.dir?.length ?? 0) > 1)
    return refuse({ reason: "PROMPT_TO_MANY", verb: "start" });
  return isWorktree ? startNewWorktree(call) : startPrimaries(call);
}
