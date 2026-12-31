import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Deps, type ExecResult, failureDetail } from "../lib/types.ts";
import { fenced } from "../lib/util.ts";
import { resolveRun } from "../run/manifest.ts";
import { type RepoRequest, factsName, parseRequests } from "../run/requests.ts";
import { type ErrorIn, describerFor } from "../shared/errorTable.ts";
import { type Result, err, ok } from "../shared/result.ts";

const MAX_LINES_PER_ITEM = 400;
const GREP_FOUND_NOTHING = 1;

const MESSAGES = {
  UNSAFE_NAME: () => "its last path segment is not a safe file name",
  SHARED_NAME: ({ name }: { name: string }) =>
    `more than one section names a repo ending '${name}' — give each a distinct name`,
  INCOMPLETE_SECTION: () => "section needs both `checkout:` and `ref:`",
  NOT_A_REPOSITORY: ({ checkout }: { checkout: string }) => `${checkout} is not a git repository`,
  REF_NOT_FOUND: ({
    ref,
    checkout,
    isFetched,
  }: {
    ref: string;
    checkout: string;
    isFetched: boolean;
  }) => `ref '${ref}' does not resolve in ${checkout}${isFetched ? "" : " (and git fetch failed)"}`,
};
type UnreadableRequest = ErrorIn<typeof MESSAGES>;

const describeProblem = describerFor(MESSAGES);

interface Source {
  checkout: string;
  ref: string;
  sha: string;
  fetchNote: string;
}

type RunGit = (args: string[]) => ExecResult;

function cap(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  if (lines.length <= MAX_LINES_PER_ITEM) return text;
  return (
    lines.slice(0, MAX_LINES_PER_ITEM).join("\n") +
    `\n[truncated: ${lines.length - MAX_LINES_PER_ITEM} more lines beyond the ${MAX_LINES_PER_ITEM}-line cap]\n`
  );
}

function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
}

function distinctName({
  request,
  requests,
}: {
  request: RepoRequest;
  requests: RepoRequest[];
}): Result<string, UnreadableRequest> {
  const name = factsName(request.repo);
  if (!name) return err({ reason: "UNSAFE_NAME" });
  const isShared = requests.filter((other) => factsName(other.repo) === name).length > 1;
  return isShared ? err({ reason: "SHARED_NAME", name }) : ok(name);
}

function gitIn({ deps, checkout }: { deps: Deps; checkout: string }): RunGit {
  return (args) => deps.exec({ command: "git", args: ["-C", checkout, ...args] });
}

function openSource({
  deps,
  request,
}: {
  deps: Deps;
  request: RepoRequest;
}): Result<Source, UnreadableRequest> {
  const { ref } = request;
  if (!request.checkout || !ref) return err({ reason: "INCOMPLETE_SECTION" });
  for (const error of request.errors) deps.err(`fetch: ${request.repo}: ${error}`);

  const checkout = expandHome(request.checkout);
  const git = gitIn({ deps, checkout });
  if (git(["rev-parse", "--git-dir"]).code !== 0) {
    return err({ reason: "NOT_A_REPOSITORY", checkout });
  }
  const fetched = git(["fetch", "--quiet", "origin"]);
  const isFetched = fetched.code === 0;
  const commit = git(["rev-parse", "--verify", `${ref}^{commit}`]);
  if (commit.code !== 0) return err({ reason: "REF_NOT_FOUND", ref, checkout, isFetched });
  const [failure] = failureDetail(fetched).split("\n");
  const fetchNote = isFetched ? "ok" : `failed — ${failure} (read from the local copy of the ref)`;
  return ok({ checkout, ref, sha: commit.stdout.trim(), fetchNote });
}

function showFile({ git, ref, path }: { git: RunGit; ref: string; path: string }): string[] {
  const shown = git(["show", `${ref}:${path}`]);
  const body = shown.code === 0 ? fenced(cap(shown.stdout)) : `error: ${failureDetail(shown)}`;
  return [`### show ${path}`, "", body, ""];
}

function grepResult({ result, ref }: { result: ExecResult; ref: string }): string {
  if (result.code === GREP_FOUND_NOTHING) return "no matches";
  if (result.code !== 0) return `error: ${failureDetail(result)}`;
  const prefix = `${ref}:`;
  const lines = result.stdout
    .split("\n")
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line));
  return fenced(cap(lines.join("\n")));
}

function grepFiles({
  git,
  ref,
  search: { pattern, paths },
}: {
  git: RunGit;
  ref: string;
  search: RepoRequest["grep"][number];
}): string[] {
  const pathArgs = paths.length ? ["--", ...paths] : [];
  // Extended, or the `a|b` that requests ask for would match a literal `|`.
  const flags = ["--no-color", "-n", "-E", "-e", pattern];
  const result = git(["--literal-pathspecs", "grep", ...flags, ref, ...pathArgs]);
  return [`### grep ${[pattern, ...pathArgs].join(" ")}`, "", grepResult({ result, ref }), ""];
}

function renderFacts({
  deps,
  request,
  source: { checkout, ref, sha, fetchNote },
}: {
  deps: Deps;
  request: RepoRequest;
  source: Source;
}): string {
  const git = gitIn({ deps, checkout });
  return [
    `# Cross-repo facts — ${request.repo}`,
    "",
    `- repo: ${request.repo}`,
    `- checkout: ${checkout}`,
    `- ref: ${ref}`,
    `- resolved: ${sha}`,
    `- why: ${request.why ?? "(none given)"}`,
    `- fetch: ${fetchNote}`,
    "",
    ...request.errors.flatMap((error) => [`> request error: ${error}`, ""]),
    ...request.show.flatMap((path) => showFile({ git, ref, path })),
    ...request.grep.flatMap((search) => grepFiles({ git, ref, search })),
  ].join("\n");
}

function writeAllFacts({
  deps,
  run,
  requests,
}: {
  deps: Deps;
  run: string;
  requests: RepoRequest[];
}): string[] {
  const outDir = join(run, "context", "cross-repo");
  mkdirSync(outDir, { recursive: true });
  return requests.flatMap((request) =>
    distinctName({ request, requests })
      .andThen((name) => openSource({ deps, request }).map((source) => ({ name, source })))
      .match(
        ({ name, source }) => {
          writeFileSync(join(outDir, `${name}.md`), renderFacts({ deps, request, source }));
          return [name];
        },
        (problem) => {
          deps.err(`fetch: ${request.repo}: ${describeProblem(problem)}`);
          return [];
        }
      )
  );
}

export function fetchCrossRepo({
  deps,
  runArg,
}: {
  deps: Deps;
  runArg: string | undefined;
}): Result<number, Refusal> {
  return resolveRun({ cwd: deps.cwd, run: runArg }).andThen((run): Result<number, Refusal> => {
    const file = join(run, "context", "cross-repo-requests.md");
    if (!existsSync(file)) return refuse({ reason: "REQUESTS_MISSING", file });
    const requests = parseRequests(readFileSync(file, "utf8"));
    if (requests.length === 0) {
      deps.out("nothing to fetch: cross-repo-requests.md has no repo sections");
      return ok(0);
    }
    const written = writeAllFacts({ deps, run, requests });
    deps.out(
      `fetched ${written.length}/${requests.length} repo(s): ${written.join(", ") || "none"}`
    );
    return ok(written.length < requests.length ? 1 : 0);
  });
}
