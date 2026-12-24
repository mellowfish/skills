#!/usr/bin/env -S tsx
/**
 * Check that all relative .md references under the given roots resolve to real
 * files.
 *
 * Covers markdown links and `@`-import lines (the tier spine graph).
 *
 * Skips:
 *  - References inside fenced code blocks (``` ... ```)
 *  - Links whose `[` falls inside an inline code span (`...`)
 *  - Absolute URLs and root-relative paths
 *  - `local/` and `node_modules/` directories
 *
 * Roots are named explicitly rather than walking the repo, because a root of `.`
 * is a trap: it reaches the agent manifests, whose `@.ai/local/personal.md`
 * import is gitignored and so absent on a fresh checkout. That failure
 * reproduces only in CI or on a teammate's first clone — locally the file exists
 * and the run looks clean. The `local/` skip above covers the inverse direction.
 *
 * Exits 0 if clean, 1 if any broken references found, 2 on argument error.
 *
 * Usage:  tsx bin/checkAiLinks.ts [root...]    (default root: .ai)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const LINK = /\[([^\]]+)\]\(([^)#]+?\.md)(?:#[^)]*)?\)/g;
const IMPORT = /^@(\S+\.md)\s*$/;
const SKIP_DIRS = new Set(["local", "node_modules"]);

export interface Reference {
  kind: "link" | "import";
  text: string;
  target: string;
}

export interface BrokenReference extends Reference {
  file: string;
  line: number;
  resolved: string;
}

/**
 * Half-open [start, end) offsets of the inline code spans on a line.
 */
export function codeSpanRanges(line: string): [number, number][] {
  const ranges: [number, number][] = [];
  const codeSpan = /`[^`]*`/g;
  let match: RegExpExecArray | null;
  while ((match = codeSpan.exec(line)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/**
 * Relative .md references on a single non-fenced line.
 *
 * The link regex runs against the raw line and a match is dropped only when its
 * opening `[` sits inside a code span. Stripping spans first would erase the
 * text of a code-span-titled link — `[`foo.md`](foo.md)` becomes `[](foo.md)` —
 * and the link would never be checked at all.
 */
export function findReferences(line: string): Reference[] {
  const found: Reference[] = [];

  const importMatch = IMPORT.exec(line.trim());
  if (importMatch) {
    const target = importMatch[1];
    if (target && isRelative(target)) {
      found.push({ kind: "import", text: target, target });
    }
    return found;
  }

  const spans = codeSpanRanges(line);
  LINK.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK.exec(line)) !== null) {
    if (spans.some(([start, end]) => match!.index >= start && match!.index < end)) continue;
    const [, text, target] = match;
    if (!text || !target || !isRelative(target)) continue;
    found.push({ kind: "link", text, target });
  }
  return found;
}

function isRelative(target: string): boolean {
  return !target.includes("://") && !target.startsWith("/");
}

export function* walkMarkdown(root: string): Generator<string> {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walkMarkdown(entryPath);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      yield entryPath;
    }
  }
}

export function scanFile(filePath: string): BrokenReference[] {
  const dir = dirname(filePath);
  const lines = readFileSync(filePath, "utf8").split("\n");
  const broken: BrokenReference[] = [];
  let inFence = false;
  for (const [index, line] of lines.entries()) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const ref of findReferences(line)) {
      const resolved = normalize(join(dir, ref.target));
      if (!existsSync(resolved)) {
        broken.push({ ...ref, file: filePath, line: index + 1, resolved });
      }
    }
  }
  return broken;
}

function format(reference: BrokenReference): string {
  const ref =
    reference.kind === "import"
      ? `@${reference.target}`
      : `[${reference.text}](${reference.target})`;
  return `${reference.file}:${reference.line}  ${ref}  -> missing: ${reference.resolved}`;
}

export function checkRoots(roots: string[]): BrokenReference[] {
  // Overlapping roots (".ai" and ".") would otherwise report a file twice.
  const seen = new Set<string>();
  const broken: BrokenReference[] = [];
  for (const root of roots) {
    for (const file of walkMarkdown(root)) {
      const key = resolve(file);
      if (seen.has(key)) continue;
      seen.add(key);
      broken.push(...scanFile(file));
    }
  }
  return broken;
}

function main(): void {
  const roots = process.argv.slice(2);
  if (roots.length === 0) roots.push(".ai");
  for (const root of roots) {
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      console.error(`check-ai-links: root '${root}' is not a directory`);
      process.exit(2);
    }
  }
  const broken = checkRoots(roots);
  for (const reference of broken) {
    console.error(format(reference));
  }
  const where = roots.map((root) => `${root}/`).join(", ");
  if (broken.length) {
    console.error(`\n${broken.length} broken reference(s) under ${where}`);
    process.exit(1);
  }
  console.log(`All .md links and @-imports under ${where} resolve.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
