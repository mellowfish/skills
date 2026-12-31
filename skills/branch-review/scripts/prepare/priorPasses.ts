import { posix } from "node:path";
import { type Checkout, fileAt, filesAt, git, tryGit } from "../lib/git.ts";
import { type Refusal } from "../lib/refusal.ts";
import { shortSha } from "../lib/util.ts";
import { Result, ok, safeTry } from "../shared/result.ts";
import { isFindingsFileFor } from "./planning.ts";
import { type Target } from "./target.ts";

const { basename } = posix;

export interface PriorPass {
  name: string;
  content: string;
}

interface FoundPass {
  path: string;
  content: string;
  suffix: string;
}

function trackedPasses({
  checkout,
  ref,
  paths,
}: {
  checkout: Checkout;
  ref: string;
  paths: string[];
}): Result<FoundPass[], Refusal> {
  const found = paths.flatMap((path) => {
    const content = fileAt({ checkout, ref, path });
    if (content === undefined) return [];
    const blob = git({ checkout, args: ["rev-parse", "--short", `${ref}:${path}`] });
    return [blob.map((suffix) => ({ path, content, suffix }))];
  });
  return Result.combine(found);
}

function latestDeletions(checkout: Checkout): { path: string; commit: string }[] {
  // eslint-disable-next-line no-restricted-syntax -- `core.quotepath=false` unescapes the names.
  const flags = ["--all", "--diff-filter=D", "--format=%H", "--name-only"];
  const args = ["-c", "core.quotepath=false", "log", ...flags, "--", "*-code-review*.md"];
  const log = tryGit({ checkout, args });
  if (log.code !== 0) return [];
  const commitByPath = new Map<string, string>();
  let commit = "";
  for (const line of log.stdout.split("\n").filter(Boolean)) {
    if (/^[0-9a-f]{40}$/.test(line)) commit = line;
    else if (!commitByPath.has(line)) commitByPath.set(line, commit);
  }
  return [...commitByPath].map(([path, commit]) => ({ path, commit }));
}

function deletedPasses({
  checkout,
  isWanted,
}: {
  checkout: Checkout;
  isWanted: (path: string) => boolean;
}): FoundPass[] {
  return latestDeletions(checkout)
    .filter(({ path }) => isWanted(path))
    .flatMap(({ path, commit }) => {
      const content = fileAt({ checkout, ref: `${commit}^`, path });
      return content === undefined ? [] : [{ path, content, suffix: shortSha(commit) }];
    });
}

function withDistinctNames(found: FoundPass[]): PriorPass[] {
  const names = found.map(({ path }) => basename(path));
  const used = new Set<string>();
  return found.map(({ path, content, suffix }) => {
    const plainName = basename(path);
    const isShared = names.filter((name) => name === plainName).length > 1;
    let name = isShared ? `${plainName}.${suffix}` : plainName;
    while (used.has(name)) name += "_";
    used.add(name);
    return { name, content };
  });
}

// A teammate's PR head never holds our earlier passes; the local review branch does.
function refHoldingPasses({
  checkout,
  target,
}: {
  checkout: Checkout;
  target: Target;
}): Result<string, Refusal> {
  return target.mode === "own" ? ok(target.head) : git({ checkout, args: ["rev-parse", "HEAD"] });
}

export function findPriorPasses({
  checkout,
  target,
  identity,
  output,
}: {
  checkout: Checkout;
  target: Target;
  identity: string | null;
  output: string;
}): Result<PriorPass[], Refusal> {
  const id = identity ?? basename(output).replace(/-code-review.*$|\.md$/, "");
  const isEarlierPass = (path: string) =>
    path !== output && isFindingsFileFor({ name: basename(path), id });
  return safeTry<PriorPass[], Refusal>(function* () {
    const ref = yield* refHoldingPasses({ checkout, target });
    const tracked = yield* filesAt({ checkout, ref });
    const paths = [...tracked].filter(isEarlierPass).sort();
    const kept = yield* trackedPasses({ checkout, ref, paths });
    const deleted = deletedPasses({
      checkout,
      isWanted: (path) => isEarlierPass(path) && !tracked.has(path),
    });
    return ok(withDistinctNames([...kept, ...deleted]));
  });
}
