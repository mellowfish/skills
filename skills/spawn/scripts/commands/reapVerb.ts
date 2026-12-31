import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type BranchChoice, reapWorktree } from "../reap/reap.ts";
import { type Clock, reapSelf } from "../reap/selfReap.ts";
import { reapTargetAtPath, reapTargetByLabel } from "../reap/target.ts";
import { type Result, ok } from "../shared/result.ts";
import { type Flags } from "./args.ts";
import { type REAP } from "./flags.ts";

type ReapFlags = Flags<typeof REAP>;

/** The session running the command, or the one worktree named. */
export type ReapRequest = { force: boolean; dry: boolean; choice?: BranchChoice } & (
  | { of: "self" }
  | { of: "path"; path: string; repos: string[] }
  | { of: "label"; label: string; repos: string[] }
);

function branchChoice(flags: ReapFlags): BranchChoice | undefined {
  if (flags["delete-branch"]) return "delete";
  return flags["keep-branch"] ? "keep" : undefined;
}

export function parseReap(flags: ReapFlags): Result<ReapRequest, Refusal> {
  const { label: labels = [], path: paths = [], dir: repos = [], self, force = false } = flags;
  if (flags.all) return refuse({ reason: "REAP_ALL" });
  if (flags["delete-branch"] && flags["keep-branch"])
    return refuse({ reason: "REAP_BRANCH_BOTH_WAYS" });
  const isNamed = labels.length + paths.length + repos.length > 0;
  if (self && (isNamed || force)) return refuse({ reason: "REAP_SELF_NAMES_MORE" });
  const options = { force, dry: flags["dry-run"] === true, choice: branchChoice(flags) };
  if (self) return ok({ ...options, of: "self" });
  if (labels.length && paths.length) return refuse({ reason: "REAP_LABEL_AND_PATH" });
  if (labels.length + paths.length > 1) return refuse({ reason: "REAP_NAMES_MANY" });
  const [[label], [path]] = [labels, paths];
  if (label !== undefined) return ok({ ...options, of: "label", label, repos });
  if (path !== undefined) return ok({ ...options, of: "path", path, repos });
  return refuse({ reason: "REAP_NAMES_NOTHING" });
}

export function reapVerb({
  context,
  request,
  pid,
  clock,
}: {
  context: Context;
  request: ReapRequest;
  pid: string;
  clock: Clock;
}): Result<number, Refusal> {
  const { force, dry, choice } = request;
  if (request.of === "self") return reapSelf({ context, options: { dry, choice, pid, clock } });
  const found =
    request.of === "path"
      ? reapTargetAtPath({ context, ...request })
      : reapTargetByLabel({ context, ...request });
  return found.andThen((target) => {
    if (!target) return ok<number, Refusal>(0);
    return reapWorktree({ context, target, force, dry, choice }).map((reaped) => (reaped ? 0 : 1));
  });
}
