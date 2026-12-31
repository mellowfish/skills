import { resolvedPath } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { type Refusal } from "../machine/refusal.ts";
import { type Planned, type VerbInfo, info, runPass } from "../machine/report.ts";
import { type Clock } from "../reap/selfReap.ts";
import { type Result } from "../shared/result.ts";
import { startWatch } from "../watch/watch.ts";
import { type Kind, listAll } from "./list.ts";

/** What `list` does not show, such as a stale roster entry, goes last. */
function inListOrder({
  context,
  plans,
  kind,
}: {
  context: Context;
  plans: Planned[];
  kind?: Kind;
}): Planned[] {
  if (plans.length < 2) return plans;
  const rows = listAll({ context, options: { kind, available: false, disconnected: false } });
  const byDir = new Map<string, number>();
  const bySession = new Map<string, number>();
  for (const [index, { dir, session }] of [...rows.entries()].reverse()) {
    byDir.set(resolvedPath(dir), index);
    bySession.set(session, index);
  }
  const positionOf = ({ dir, session }: Planned) =>
    (dir ? byDir.get(resolvedPath(dir)) : undefined) ?? bySession.get(session) ?? rows.length;
  return plans
    .map((plan) => ({ plan, position: positionOf(plan) }))
    .sort((first, second) => first.position - second.position)
    .map(({ plan }) => plan);
}

export interface PassOptions {
  dry: boolean;
  /** Put the plans in `list` order. */
  ordered?: boolean;
  kind?: Kind;
  /** Said once, before the first session. */
  note?: string;
  /** Has what the pass launches watched for late archives. */
  watch?: Clock;
}

/** Run a verb's plans as one pass, and return the exit code. */
export function runVerb({
  context,
  verb,
  plans,
  options: { dry, ordered, kind, note, watch },
}: {
  context: Context;
  verb: VerbInfo;
  plans: Planned[];
  options: PassOptions;
}): Result<number, Refusal> {
  const inOrder = ordered ? inListOrder({ context, plans, kind }) : plans;
  if (note && inOrder.length) info({ context, text: note });
  return runPass({ context, verb, plans: inOrder, dry }).map((succeeded) => {
    if (!dry && watch) startWatch({ context, clock: watch });
    return succeeded ? 0 : 1;
  });
}
