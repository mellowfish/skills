#!/usr/bin/env -S tsx
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { fromThrowable } from "neverthrow";

const HUMAN_DOC = /(^|\/)(README|CREDITS|UPSTREAM|MAINTAINING)\.md$/;
const EXCLUDED = /(^|\/)(planning|template)\//;
const LINK_WITH_NESTED_BRACKETS = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const CODE_SPAN = /`([^`]+)`/g;
const FENCE = /^\s*(```|~~~)/;
const EXAMPLE_MARKER = "<!-- doc-links: example -->";
const SKIPPED_DIRS = new Set([
  ".git",
  "node_modules",
  "coverage",
  ".claude",
  "tmp",
  ".branch-review",
]);

interface Problem {
  problem: "unlinked" | "context-link";
  resolved: string;
}

export interface Finding extends Problem {
  file: string;
  line: number;
  text: string;
}

export interface Resolver {
  resolve(options: { target: string; docDir: string }): string | undefined;
  isIgnored(repoPath: string): boolean;
}

interface Mention {
  kind: "link" | "span";
  start: number;
  end: number;
  target: string;
  text: string;
}

interface ProseLine {
  text: string;
  lineNumber: number;
  isExample: boolean;
}

interface Doc {
  path: string;
  dir: string;
  resolver: Resolver;
  coveredPaths: Set<string>;
  linkedTexts: Set<string>;
}

export function isHumanDoc(repoPath: string): boolean {
  return HUMAN_DOC.test(repoPath) && !EXCLUDED.test(repoPath);
}

// A bare word such as `review` would match any folder that shares the name.
function looksLikePath(text: string): boolean {
  return /^[\w.@-][\w./@-]*$/.test(text) && /[./]/.test(text) && /\w/.test(text);
}

export function isAgentContext(repoPath: string): boolean {
  return (
    repoPath === ".ai" ||
    repoPath.startsWith(".ai/") ||
    repoPath === "AGENTS.md" ||
    repoPath === "CLAUDE.md"
  );
}

function* proseLines(content: string): Generator<ProseLine> {
  let inFence = false;
  let isExample = false;
  for (const [index, text] of content.split("\n").entries()) {
    if (FENCE.test(text)) {
      inFence = !inFence;
    } else if (inFence) {
      continue;
    } else if (text.trim() === EXAMPLE_MARKER) {
      isExample = true;
    } else if (text.trim()) {
      yield { text, lineNumber: index + 1, isExample };
      isExample = false;
    }
  }
}

function mentionsInOrder(line: string): Mention[] {
  const links = [...line.matchAll(LINK_WITH_NESTED_BRACKETS)].map((match): Mention => {
    const [whole, text = "", target = ""] = match;
    return { kind: "link", start: match.index, end: match.index + whole.length, target, text };
  });
  const isInsideLink = (offset: number) =>
    links.some((link) => offset >= link.start && offset < link.end);
  const spans = [...line.matchAll(CODE_SPAN)]
    .filter((match) => !isInsideLink(match.index))
    .map((match): Mention => {
      const [whole, text = ""] = match;
      return {
        kind: "span",
        start: match.index,
        end: match.index + whole.length,
        target: text,
        text,
      };
    });
  return [...links, ...spans].sort((first, second) => first.start - second.start);
}

function checkLink({
  doc,
  link,
  isExample,
}: {
  doc: Doc;
  link: Mention;
  isExample: boolean;
}): Problem | undefined {
  const [target = ""] = link.target.split("#");
  if (!target || target.includes("://") || target.startsWith("mailto:")) return undefined;
  for (const [, text = ""] of link.text.matchAll(CODE_SPAN)) doc.linkedTexts.add(text);

  const resolved = doc.resolver.resolve({ target: decodeURI(target), docDir: doc.dir });
  if (!resolved) return undefined;
  doc.coveredPaths.add(resolved);
  const isAllowed = isExample || isAgentContext(doc.path) || !isAgentContext(resolved);
  return isAllowed ? undefined : { problem: "context-link", resolved };
}

function checkSpan({ doc, span }: { doc: Doc; span: Mention }): Problem | undefined {
  if (!looksLikePath(span.target) || doc.linkedTexts.has(span.target)) return undefined;
  const resolved = doc.resolver.resolve({ target: span.target, docDir: doc.dir });
  if (!resolved || doc.coveredPaths.has(resolved) || isAgentContext(resolved)) return undefined;
  if (doc.resolver.isIgnored(resolved)) return undefined;
  doc.coveredPaths.add(resolved);
  return { problem: "unlinked", resolved };
}

export function scanDoc({
  content,
  docPath,
  resolver,
}: {
  content: string;
  docPath: string;
  resolver: Resolver;
}): Finding[] {
  const dir = posix.dirname(docPath);
  const doc: Doc = {
    path: docPath,
    dir,
    resolver,
    coveredPaths: new Set([docPath, dir]),
    linkedTexts: new Set(),
  };
  const found: Finding[] = [];
  for (const { text, lineNumber, isExample } of proseLines(content)) {
    for (const mention of mentionsInOrder(text)) {
      const problem =
        mention.kind === "link"
          ? checkLink({ doc, link: mention, isExample })
          : checkSpan({ doc, span: mention });
      if (problem)
        found.push({ ...problem, file: docPath, line: lineNumber, text: mention.target });
    }
  }
  return found;
}

function isIgnoredByGit({ repoRoot, repoPath }: { repoRoot: string; repoPath: string }): boolean {
  const check = spawnSync("git", ["check-ignore", "-q", repoPath], {
    cwd: repoRoot,
    stdio: "ignore",
  });
  return check.status === 0;
}

function fsResolver(repoRoot: string): Resolver {
  const existingPath = (repoPath: string): string | undefined => {
    const normalized = posix.normalize(repoPath).replace(/(.)\/$/, "$1");
    if (normalized.startsWith("..") || normalized === ".") return undefined;
    return existsSync(join(repoRoot, normalized)) ? normalized : undefined;
  };
  return {
    resolve: ({ target, docDir }) =>
      existingPath(target.startsWith("/") ? target.slice(1) : posix.join(docDir, target)),
    isIgnored: (repoPath) => isIgnoredByGit({ repoRoot, repoPath }),
  };
}

function humanDocs({ repoRoot, dir = "" }: { repoRoot: string; dir?: string }): string[] {
  return readdirSync(join(repoRoot, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const repoPath = posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        return SKIPPED_DIRS.has(entry.name) ? [] : humanDocs({ repoRoot, dir: repoPath });
      }
      return entry.isFile() && isHumanDoc(repoPath) ? [repoPath] : [];
    })
    .sort();
}

function describe(finding: Finding): string {
  const fix =
    finding.problem === "unlinked"
      ? `link its first mention to ${finding.resolved}`
      : `links agent context ${finding.resolved}; state what the reader needs here instead`;
  return `${finding.file}:${finding.line}  ${finding.text}  -> ${fix}`;
}

const findRepoRoot = fromThrowable(
  () => execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(),
  () => ({ reason: "NO_REPO_ROOT" as const })
);

function checkRepo(repoRoot: string): number {
  const resolver = fsResolver(repoRoot);
  const docs = humanDocs({ repoRoot });
  const found = docs.flatMap((docPath) =>
    scanDoc({ content: readFileSync(join(repoRoot, docPath), "utf8"), docPath, resolver })
  );
  for (const finding of found) console.error(describe(finding));
  if (found.length) {
    console.error(`\n${found.length} problem(s) across ${docs.length} human doc(s)`);
    return 1;
  }
  console.log(
    `The ${docs.length} human doc(s) link every neighbouring path on first mention, and no agent context.`
  );
  return 0;
}

function main(): number {
  return findRepoRoot().match(checkRepo, () => {
    console.error("check-doc-links: git could not name this repo's root folder");
    return 2;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
