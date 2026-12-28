#!/usr/bin/env -S tsx
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Result, err, ok } from "neverthrow";

const LINK = /\[([^\]]+)\]\(([^)#]+?\.md)(?:#[^)]*)?\)/g;
const IMPORT = /^@(\S+\.md)\s*$/;
const CODE_SPAN = /`[^`]*`/g;
const SKIPPED_DIRS = new Set(["local", "node_modules"]);
const DEFAULT_ROOTS = [".ai"];

interface Reference {
  kind: "link" | "import";
  text: string;
  target: string;
}

interface BrokenReference extends Reference {
  file: string;
  line: number;
  resolved: string;
}

interface NotADirectory {
  reason: "NOT_A_DIRECTORY";
  root: string;
}

function isRelative(target: string): boolean {
  return !target.includes("://") && !target.startsWith("/");
}

function findReferences(line: string): Reference[] {
  const imported = IMPORT.exec(line.trim())?.[1];
  if (imported) {
    return isRelative(imported) ? [{ kind: "import", text: imported, target: imported }] : [];
  }

  // Blanking the code spans out first would lose a link whose title is one.
  const spans = [...line.matchAll(CODE_SPAN)];
  const isInsideSpan = (offset: number) =>
    spans.some((span) => offset >= span.index && offset < span.index + span[0].length);
  return [...line.matchAll(LINK)]
    .filter((match) => !isInsideSpan(match.index))
    .map(([, text = "", target = ""]): Reference => ({ kind: "link", text, target }))
    .filter((reference) => isRelative(reference.target));
}

function* walkMarkdown(root: string): Generator<string> {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) yield* walkMarkdown(entryPath);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      yield entryPath;
    }
  }
}

function* linesOutsideFences(text: string): Generator<{ line: string; lineNumber: number }> {
  let inFence = false;
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim().startsWith("```")) inFence = !inFence;
    else if (!inFence) yield { line, lineNumber: index + 1 };
  }
}

function brokenReferencesIn(file: string): BrokenReference[] {
  return [...linesOutsideFences(readFileSync(file, "utf8"))].flatMap(({ line, lineNumber }) =>
    findReferences(line)
      .map((reference) => ({
        ...reference,
        file,
        line: lineNumber,
        resolved: normalize(join(dirname(file), reference.target)),
      }))
      .filter((reference) => !existsSync(reference.resolved))
  );
}

function filesUnder(roots: string[]): string[] {
  const byAbsolutePath = new Map<string, string>();
  for (const file of roots.flatMap((root) => [...walkMarkdown(root)])) {
    const absolutePath = resolve(file);
    if (!byAbsolutePath.has(absolutePath)) byAbsolutePath.set(absolutePath, file);
  }
  return [...byAbsolutePath.values()];
}

function describe(reference: BrokenReference): string {
  const source =
    reference.kind === "import"
      ? `@${reference.target}`
      : `[${reference.text}](${reference.target})`;
  return `${reference.file}:${reference.line}  ${source}  -> missing: ${reference.resolved}`;
}

function parseRoots(args: string[]): Result<string[], NotADirectory> {
  const roots = args.length ? args : DEFAULT_ROOTS;
  const wrong = roots.find((root) => !existsSync(root) || !statSync(root).isDirectory());
  return wrong === undefined ? ok(roots) : err({ reason: "NOT_A_DIRECTORY", root: wrong });
}

function report(roots: string[]): number {
  const broken = filesUnder(roots).flatMap(brokenReferencesIn);
  for (const reference of broken) console.error(describe(reference));
  const where = roots.map((root) => `${root}/`).join(", ");
  if (broken.length) {
    console.error(`\n${broken.length} broken reference(s) under ${where}`);
    return 1;
  }
  console.log(`All .md links and @-imports under ${where} resolve.`);
  return 0;
}

function main(): number {
  return parseRoots(process.argv.slice(2)).match(report, ({ root }) => {
    console.error(`check-ai-links: root '${root}' is not a directory`);
    return 2;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
