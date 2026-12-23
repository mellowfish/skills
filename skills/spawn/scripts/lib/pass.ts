/**
 * The ordering of a bulk pass: `--all` works both kinds of session as one run, in the order `list`
 * shows them — grouped by folder, the primary first, then its worktrees.
 */
import { type Kind, listAll } from "./list.ts";
import type { Ctx } from "./primary.ts";
import { type Planned, type VerbInfo, info, runPass } from "./report.ts";
import type { Clock } from "./self-reap.ts";
import { watchLaunches } from "./watch.ts";
import { norm } from "./worktree-support.ts";

/**
 * Put plans in `list` order. A plan is placed by its checkout directory, else by its session name;
 * one `list` does not show — a stale roster entry — goes last, in the order it came.
 */
export function inListOrder(ctx: Ctx, plans: Planned[], kind?: Kind): Planned[] {
  if (plans.length < 2) return plans;
  const rows = listAll(ctx, { available: false, kind, disconnected: false });
  const byDir = new Map<string, number>();
  const bySess = new Map<string, number>();
  rows.forEach((r, i) => {
    if (!byDir.has(norm(r.dir))) byDir.set(norm(r.dir), i);
    if (!bySess.has(r.session)) bySess.set(r.session, i);
  });
  const at = (p: Planned) =>
    (p.dir ? byDir.get(norm(p.dir)) : undefined) ?? bySess.get(p.sess) ?? Infinity;
  return plans
    .map((p, i) => ({ p, i, k: at(p) }))
    .sort((a, b) => (a.k === b.k ? a.i - b.i : a.k < b.k ? -1 : 1))
    .map((x) => x.p);
}

/**
 * Run a verb's plans as one pass and return the exit code. `note` is said once, before the first
 * headline, and only when there is something to act on. `watch` is the clock for watching what the
 * pass launched, on the bulk passes that do.
 */
export function runVerb(
  ctx: Ctx,
  verb: VerbInfo,
  plans: Planned[],
  o: { dry: boolean; ordered?: boolean; kind?: Kind; note?: string; watch?: Clock }
): number {
  const ordered = o.ordered ? inListOrder(ctx, plans, o.kind) : plans;
  if (o.note && ordered.length) info(ctx, o.note);
  const ok = runPass(ctx, verb, ordered, o);
  const reachable = o.dry || !o.watch || watchLaunches(ctx, o.watch);
  return ok && reachable ? 0 : 1;
}
