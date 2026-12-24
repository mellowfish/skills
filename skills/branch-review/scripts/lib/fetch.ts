import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveRun } from "./manifest.ts";
import { factsName, parseRequests } from "./requests.ts";
import { type Deps, Refusal } from "./types.ts";
import { fenced } from "./util.ts";

export const ITEM_LINE_CAP = 400;

function cap(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  if (lines.length <= ITEM_LINE_CAP) return text;
  return (
    lines.slice(0, ITEM_LINE_CAP).join("\n") +
    `\n[truncated: ${lines.length - ITEM_LINE_CAP} more lines beyond the ${ITEM_LINE_CAP}-line cap]\n`
  );
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export function fetchCrossRepo({
  deps,
  runArg,
}: {
  deps: Deps;
  runArg: string | undefined;
}): number {
  const run = resolveRun({ cwd: deps.cwd, run: runArg });
  const requestsFile = join(run, "context", "cross-repo-requests.md");
  if (!existsSync(requestsFile))
    throw new Refusal(`${requestsFile} is missing — the context stage writes it`);
  const requests = parseRequests(readFileSync(requestsFile, "utf8"));
  if (requests.length === 0) {
    deps.out("nothing to fetch: cross-repo-requests.md has no repo sections");
    return 0;
  }
  const outDir = join(run, "context", "cross-repo");
  mkdirSync(outDir, { recursive: true });

  const written: string[] = [];
  let failed = 0;
  for (const request of requests) {
    const fail = (why: string) => {
      failed++;
      deps.err(`fetch: ${request.repo}: ${why}`);
    };
    const name = factsName(request.repo);
    if (!name) {
      fail("its last path segment is not a safe file name");
      continue;
    }
    if (requests.filter((other) => factsName(other.repo) === name).length > 1) {
      fail(`more than one section names a repo ending '${name}' — give each a distinct name`);
      continue;
    }
    if (!request.checkout || !request.ref) {
      fail("section needs both `checkout:` and `ref:`");
      continue;
    }
    for (const error of request.errors) deps.err(`fetch: ${request.repo}: ${error}`);
    const checkout = expandHome(request.checkout);
    const inRepo = deps.exec({ command: "git", args: ["-C", checkout, "rev-parse", "--git-dir"] });
    if (inRepo.code !== 0) {
      fail(`${checkout} is not a git repository`);
      continue;
    }
    const fetchResult = deps.exec({
      command: "git",
      args: ["-C", checkout, "fetch", "--quiet", "origin"],
    });
    const fetchNote =
      fetchResult.code === 0
        ? "ok"
        : `failed — ${fetchResult.stderr.trim().split("\n")[0] || `exit ${fetchResult.code}`} (read from the local copy of the ref)`;
    const sha = deps.exec({
      command: "git",
      args: ["-C", checkout, "rev-parse", "--verify", `${request.ref}^{commit}`],
    });
    if (sha.code !== 0) {
      fail(
        `ref '${request.ref}' does not resolve in ${checkout}${fetchResult.code !== 0 ? " (and git fetch failed)" : ""}`
      );
      continue;
    }

    const markdown: string[] = [
      `# Cross-repo facts — ${request.repo}`,
      "",
      `- repo: ${request.repo}`,
      `- checkout: ${checkout}`,
      `- ref: ${request.ref}`,
      `- resolved: ${sha.stdout.trim()}`,
      `- why: ${request.why ?? "(none given)"}`,
      `- fetch: ${fetchNote}`,
      "",
    ];
    for (const error of request.errors) markdown.push(`> request error: ${error}`, "");
    for (const shownPath of request.show) {
      markdown.push(`### show ${shownPath}`, "");
      const result = deps.exec({
        command: "git",
        args: ["-C", checkout, "show", `${request.ref}:${shownPath}`],
      });
      markdown.push(
        result.code === 0
          ? fenced(cap(result.stdout))
          : `error: ${result.stderr.trim() || `exit ${result.code}`}`,
        ""
      );
    }
    for (const search of request.grep) {
      markdown.push(
        `### grep ${search.pattern}${search.paths.length ? ` -- ${search.paths.join(" ")}` : ""}`,
        ""
      );
      const args = [
        "-C",
        checkout,
        "--literal-pathspecs",
        "grep",
        "--no-color",
        "-n",
        // Extended, so the alternation every request reaches for (`a|b`) is not a literal `|`.
        "-E",
        "-e",
        search.pattern,
        request.ref,
      ];
      if (search.paths.length) args.push("--", ...search.paths);
      const result = deps.exec({ command: "git", args });
      if (result.code === 1) markdown.push("no matches", "");
      else if (result.code !== 0)
        markdown.push(`error: ${result.stderr.trim() || `exit ${result.code}`}`, "");
      else {
        const prefix = `${request.ref}:`;
        const body = result.stdout
          .split("\n")
          .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line))
          .join("\n");
        markdown.push(fenced(cap(body)), "");
      }
    }
    writeFileSync(join(outDir, `${name}.md`), markdown.join("\n"));
    written.push(name);
  }
  deps.out(`fetched ${written.length}/${requests.length} repo(s): ${written.join(", ") || "none"}`);
  return failed > 0 ? 1 : 0;
}
