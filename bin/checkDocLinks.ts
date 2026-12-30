#!/usr/bin/env -S tsx
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { fromThrowable } from "neverthrow";
import { walkFiles } from "./lib/files";
import {
  type Line,
  type Stretch,
  codeSpansIn,
  isUrl,
  linesOutsideFences,
  linksIn,
  startsInside,
  withoutAnchor,
} from "./lib/markdown";
import { report, runAsScript } from "./lib/script";

const HUMAN_DOC = /(^|\/)(README|CREDITS|UPSTREAM|MAINTAINING)\.md$/;
const EXCLUDED = /(^|\/)(planning|template)\//;
const EXAMPLE_MARKER = "<!-- doc-links: example -->";
const SKIPPED_DIRS = ["coverage", ".claude", "tmp", ".branch-review"];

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

interface Mention extends Stretch {
  kind: "link" | "span";
  target: string;
}

interface ProseLine extends Line {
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
  let isExample = false;
  for (const line of linesOutsideFences(content)) {
    if (line.text.trim() === EXAMPLE_MARKER) {
      isExample = true;
    } else if (line.text.trim()) {
      yield { ...line, isExample };
      isExample = false;
    }
  }
}

function mentionsInOrder(line: string): Mention[] {
  const links = linksIn(line);
  const spans = codeSpansIn(line).filter((span) => !startsInside({ inner: span, outer: links }));
  return [
    ...links.map((link): Mention => ({ ...link, kind: "link" })),
    ...spans.map((span): Mention => ({ ...span, kind: "span", target: span.text })),
  ].sort((first, second) => first.start - second.start);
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
  const target = withoutAnchor(link.target);
  if (!target || isUrl(target)) return undefined;
  for (const { text } of codeSpansIn(link.text)) doc.linkedTexts.add(text);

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

function humanDocs(repoRoot: string): string[] {
  return walkFiles({ dir: repoRoot, skipped: SKIPPED_DIRS })
    .map((file) => relative(repoRoot, file))
    .filter(isHumanDoc)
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
  const docs = humanDocs(repoRoot);
  const found = docs.flatMap((docPath) =>
    scanDoc({ content: readFileSync(join(repoRoot, docPath), "utf8"), docPath, resolver })
  );
  return report({
    problems: found.map(describe),
    failure: `${found.length} problem(s) across ${docs.length} human doc(s)`,
    success: `The ${docs.length} human doc(s) link every neighbouring path on first mention, and no agent context.`,
  });
}

function main(): number {
  return findRepoRoot().match(checkRepo, () => {
    console.error("check-doc-links: git could not name this repo's root folder");
    return 2;
  });
}

runAsScript({ url: import.meta.url, main });
