/**
 * The ordering of a bulk pass: `--all` works both kinds of session as one run, in the order `list`
 * shows them — grouped by folder, the primary first, then its worktrees.
 */
import { type Kind, listAll } from "./list.ts";
import type { Context } from "./primary.ts";
import { type Planned, type VerbInfo, info, runPass } from "./report.ts";
import type { Clock } from "./selfReap.ts";
import { startWatch } from "./watch.ts";
import { resolvedPath } from "./worktreeSupport.ts";

/**
 * Put plans in `list` order. A plan is placed by its checkout directory, else by its session name;
 * one `list` does not show — a stale roster entry — goes last, in the order it came.
 */
export function inListOrder({
  context,
  plans,
  kind,
}: {
  context: Context;
  plans: Planned[];
  kind?: Kind;
}): Planned[] {
  if (plans.length < 2) return plans;
  const rows = listAll({ context, available: false, kind, disconnected: false });
  const byDir = new Map<string, number>();
  const bySession = new Map<string, number>();
  rows.forEach((row, index) => {
    if (!byDir.has(resolvedPath(row.dir))) byDir.set(resolvedPath(row.dir), index);
    if (!bySession.has(row.session)) bySession.set(row.session, index);
  });
  const at = (plan: Planned) =>
    (plan.dir ? byDir.get(resolvedPath(plan.dir)) : undefined) ??
    bySession.get(plan.session) ??
    Infinity;
  return plans
    .map((plan, index) => ({ plan, index, position: at(plan) }))
    .sort((first, second) =>
      first.position === second.position
        ? first.index - second.index
        : first.position < second.position
          ? -1
          : 1
    )
    .map((placed) => placed.plan);
}

/**
 * Run a verb's plans as one pass and return the exit code. `note` is said once, before the first
 * headline, and only when there is something to act on. `watch` is the clock, on the bulk
 * passes that have what they launched watched.
 */
export function runVerb({
  context,
  verb,
  plans,
  ...options
}: {
  context: Context;
  verb: VerbInfo;
  plans: Planned[];
  dry: boolean;
  ordered?: boolean;
  kind?: Kind;
  note?: string;
  watch?: Clock;
}): number {
  const ordered = options.ordered ? inListOrder({ context, plans, kind: options.kind }) : plans;
  if (options.note && ordered.length) info({ context, text: options.note });
  const ok = runPass({ context, verb, plans: ordered, ...options });
  if (!options.dry && options.watch) startWatch({ context, clock: options.watch });
  return ok ? 0 : 1;
}
