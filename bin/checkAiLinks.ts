#!/usr/bin/env -S tsx
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve } from "node:path";
import { type Result, err, ok } from "neverthrow";
import { walkFiles } from "./lib/files";
import {
  codeSpansIn,
  isUrl,
  linesOutsideFences,
  linksIn,
  startsInside,
  withoutAnchor,
} from "./lib/markdown";
import { report, runAsScript } from "./lib/script";

const IMPORT = /^@(\S+\.md)\s*$/;
const SKIPPED_DIRS = ["local"];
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
  return !isUrl(target) && !target.startsWith("/");
}

function findReferences(line: string): Reference[] {
  const imported = IMPORT.exec(line.trim())?.[1];
  if (imported) {
    return isRelative(imported) ? [{ kind: "import", text: imported, target: imported }] : [];
  }

  // Blanking the code spans out first would lose a link whose title is one.
  const spans = codeSpansIn(line);
  return linksIn(line)
    .filter((link) => !startsInside({ inner: link, outer: spans }))
    .map(({ text, target }): Reference => ({ kind: "link", text, target: withoutAnchor(target) }))
    .filter(({ target }) => target.endsWith(".md") && isRelative(target));
}

function brokenReferencesIn(file: string): BrokenReference[] {
  return [...linesOutsideFences(readFileSync(file, "utf8"))].flatMap(({ text, lineNumber }) =>
    findReferences(text)
      .map((reference) => ({
        ...reference,
        file,
        line: lineNumber,
        resolved: normalize(join(dirname(file), reference.target)),
      }))
      .filter((reference) => !existsSync(reference.resolved))
  );
}

function markdownUnder(roots: string[]): string[] {
  const byAbsolutePath = new Map<string, string>();
  for (const file of roots.flatMap((root) => walkFiles({ dir: root, skipped: SKIPPED_DIRS }))) {
    if (!file.endsWith(".md")) continue;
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

function checkRoots(roots: string[]): number {
  const broken = markdownUnder(roots).flatMap(brokenReferencesIn);
  const where = roots.map((root) => `${root}/`).join(", ");
  return report({
    problems: broken.map(describe),
    failure: `${broken.length} broken reference(s) under ${where}`,
    success: `All .md links and @-imports under ${where} resolve.`,
  });
}

function main(): number {
  return parseRoots(process.argv.slice(2)).match(checkRoots, ({ root }) => {
    console.error(`check-ai-links: root '${root}' is not a directory`);
    return 2;
  });
}

runAsScript({ url: import.meta.url, main });
