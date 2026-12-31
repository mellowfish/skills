import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Kind } from "./list.ts";

interface Naming {
  all?: true;
  dir?: string[];
  label?: string[];
  path?: string[];
  kind?: string;
  prompt?: string;
}

/** Everything (narrowed by `kind`), named folders, or named worktrees: never a mix. */
export interface Selection {
  all: boolean;
  repos: string[];
  labels: string[];
  paths: string[];
  kind?: Kind;
  /** Whether it names worktrees. */
  worktree: boolean;
}

interface Selecting {
  verb: string;
  selection: Selection;
}

export function parseKind({
  verb,
  kind,
}: {
  verb: string;
  kind: string | undefined;
}): Result<Kind | undefined, Refusal> {
  return kind === undefined || kind === "primary" || kind === "worktree"
    ? ok(kind)
    : refuse({ reason: "UNKNOWN_KIND", verb, kind });
}

function checkScope({
  verb,
  selection: { all, repos, labels, paths, kind },
}: Selecting): Result<void, Refusal> {
  if (all && (repos.length || labels.length || paths.length))
    return refuse({ reason: "ALL_AND_NAMED", verb });
  if (!all && kind && !(verb === "resume" && repos.length))
    return refuse({ reason: "KIND_WITHOUT_ALL", verb });
  return ok();
}

/** One prompt sent to several sessions is never what anyone means. */
function checkPrompt({
  verb,
  selection: { all, repos, labels, paths, kind },
}: Selecting): Result<void, Refusal> {
  const worktrees = labels.length + paths.length;
  const isSweep = !worktrees && kind === "worktree";
  return all || (worktrees || repos.length) > 1 || isSweep
    ? refuse({ reason: "PROMPT_TO_MANY", verb })
    : ok();
}

function checkNamed({
  verb,
  selection: { all, repos, kind, worktree },
}: Selecting): Result<void, Refusal> {
  if (worktree && kind === "primary") return refuse({ reason: "PRIMARY_KIND_OF_WORKTREE", verb });
  return all || worktree || repos.length ? ok() : refuse({ reason: "NOTHING_NAMED", verb });
}

export function selectionFrom({
  verb,
  flags,
}: {
  verb: string;
  flags: Naming;
}): Result<Selection, Refusal> {
  const { all = false, dir: repos = [], label: labels = [], path: paths = [], prompt } = flags;
  return safeTry<Selection, Refusal>(function* () {
    const kind = yield* parseKind({ verb, kind: flags.kind });
    const isNamed = labels.length > 0 || paths.length > 0;
    const worktree = isNamed || (verb === "resume" && kind === "worktree" && !all);
    const selection: Selection = { all, repos, labels, paths, kind, worktree };
    yield* checkScope({ verb, selection });
    if (prompt !== undefined) yield* checkPrompt({ verb, selection });
    yield* checkNamed({ verb, selection });
    return ok(selection);
  });
}
