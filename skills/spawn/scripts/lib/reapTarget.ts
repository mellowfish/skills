import { basename } from "node:path";
import { type Context } from "./context.ts";
import { gitRepos } from "./folders.ts";
import { worktreesOf } from "./git.ts";
import { resolvedPath } from "./paths.ts";
import { type ReapTarget } from "./reap.ts";
import { type Refusal, refuse } from "./refusal.ts";
import { info } from "./report.ts";
import { Result, ok, safeTry } from "./result.ts";
import { hasSession } from "./tmux.ts";
import { sessionsByPath } from "./worktreeResume.ts";
import {
  resolveWorktreeRepos,
  selectWorktrees,
  sessionsForLabels,
  worktreeNamed,
} from "./worktreeSelect.ts";

interface Search {
  context: Context;
  repos: string[];
}

function targetAt({ context, path }: { context: Context; path: string }): ReapTarget {
  const session = sessionsByPath(context).get(resolvedPath(path));
  return session === undefined ? { worktree: path } : { session, worktree: path };
}

export const reapTargetAtPath = ({
  context,
  path,
  repos,
}: Search & { path: string }): Result<ReapTarget | undefined, Refusal> =>
  selectWorktrees({ context, selection: { repos, labels: [], paths: [path] } }).map(
    ([linked]) => linked && targetAt({ context, path: linked.path })
  );

/** The live `wts-<label>` session, else the worktree of that label; more than one is refused. */
export function reapTargetByLabel({
  context,
  label,
  repos: typed,
}: Search & { label: string }): Result<ReapTarget | undefined, Refusal> {
  const { exec } = context;
  return safeTry<ReapTarget | undefined, Refusal>(function* () {
    const repos = yield* resolveWorktreeRepos({ context, typed });
    const [session = ""] = yield* sessionsForLabels({ context, labels: [label], repos: typed });
    if (hasSession({ exec, name: session })) return ok({ session });
    const hits = (repos.length ? repos : gitRepos(context))
      .flatMap((repo) => worktreesOf({ exec, repo }))
      .filter((worktree) => worktreeNamed({ context, worktree, typed: label }));
    const [hit, ...others] = hits;
    if (others.length)
      return refuse({ reason: "LABEL_AMBIGUOUS", label, paths: hits.map(({ path }) => path) });
    if (hit) return ok(targetAt({ context, path: hit.path }));
    if (repos.length) {
      const names = repos.map((repo) => basename(repo));
      return refuse({ reason: "NOTHING_BY_LABEL", session, label, repos: names });
    }
    const text = `nothing to reap for '${label}': no session ${session}, and no worktree by that label`;
    info({ context, text });
    return ok(undefined);
  });
}
