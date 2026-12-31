#!/usr/bin/env -S tsx
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Result, err, ok } from "neverthrow";
import { preProcessFile } from "typescript";
import { type JsonError, isListOfStrings, readJson } from "./lib/json";
import { report, runAsScript } from "./lib/script";

const LIBRARY = "lib/skill-safe";
const SKILLS_DIR = "skills";
const MANIFEST = "shared.json";
const SHARED_DIR = join("scripts", "shared");

export type SyncError =
  | (JsonError & { manifest: string })
  | { reason: "MALFORMED"; manifest: string }
  | { reason: "NOT_IN_LIBRARY"; manifest: string; file: string }
  | { reason: "OUTSIDE_IMPORT"; file: string; imported: string };

/** Each library file's text by its name. */
type Library = Map<string, string>;

export interface SharedFolder {
  path: string;
  /** What the folder should hold: each copy's text by its name. */
  copies: Map<string, string>;
  problems: string[];
}

function readLibrary(root: string): Library {
  const names = readdirSync(join(root, LIBRARY)).filter(
    (name) => name.endsWith(".ts") && !name.endsWith(".test.ts")
  );
  return new Map(names.map((name) => [name, readFileSync(join(root, LIBRARY, name), "utf8")]));
}

function importsOf({
  file,
  library,
}: {
  file: string;
  library: Library;
}): Result<string[], SyncError> {
  const imported = preProcessFile(library.get(file) ?? "")
    .importedFiles.map(({ fileName }) => fileName)
    .filter((specifier) => !specifier.startsWith("node:"));
  const outside = imported.find(
    (specifier) => !specifier.startsWith("./") || !library.has(specifier.slice(2))
  );
  return outside === undefined
    ? ok(imported.map((specifier) => specifier.slice(2)))
    : err({ reason: "OUTSIDE_IMPORT", file: join(LIBRARY, file), imported: outside });
}

function withImports({
  listed,
  library,
}: {
  listed: string[];
  library: Library;
}): Result<string[], SyncError> {
  const needed = new Set(listed);
  // A set's loop also visits what is added during it.
  for (const file of needed) {
    const imports = importsOf({ file, library });
    if (imports.isErr()) return err(imports.error);
    for (const name of imports.value) needed.add(name);
  }
  return ok([...needed].sort());
}

function readManifest({
  root,
  manifest,
  library,
}: {
  root: string;
  manifest: string;
  library: Library;
}): Result<string[], SyncError> {
  if (!existsSync(join(root, manifest))) return ok([]);
  return readJson(join(root, manifest))
    .mapErr((error): SyncError => ({ ...error, manifest }))
    .andThen((listed): Result<string[], SyncError> => {
      if (!isListOfStrings(listed)) return err({ reason: "MALFORMED", manifest });
      const file = listed.find((name) => !library.has(name));
      return file === undefined ? ok(listed) : err({ reason: "NOT_IN_LIBRARY", manifest, file });
    });
}

function copyOf({ file, library }: { file: string; library: Library }): string {
  const original = `${LIBRARY}/${file}`;
  return `// A copy of \`${original}\`: edit that, then run \`npm run sync\`.\n\n${library.get(file) ?? ""}`;
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)));
}

function problemsIn({
  root,
  path,
  copies,
}: {
  root: string;
  path: string;
  copies: Map<string, string>;
}): string[] {
  const present = filesIn(join(root, path));
  const leftOver = present
    .filter((file) => !copies.has(file))
    .map((file) => `'${join(path, file)}' is left over: no manifest entry needs it`);
  const wrong = [...copies].flatMap(([file, text]) => {
    const copy = join(path, file);
    if (!present.includes(file)) return [`'${copy}' is missing`];
    return readFileSync(join(root, copy), "utf8") === text
      ? []
      : [`'${copy}' differs from '${LIBRARY}/${file}'`];
  });
  return [...wrong, ...leftOver];
}

function inspectSkill({
  root,
  skill,
  library,
}: {
  root: string;
  skill: string;
  library: Library;
}): Result<SharedFolder, SyncError> {
  const path = join(SKILLS_DIR, skill, SHARED_DIR);
  return readManifest({ root, manifest: join(SKILLS_DIR, skill, MANIFEST), library })
    .andThen((listed) => withImports({ listed, library }))
    .map((files) => {
      const copies = new Map(files.map((file) => [file, copyOf({ file, library })]));
      return { path, copies, problems: problemsIn({ root, path, copies }) };
    });
}

export function inspectShared(root: string): Result<SharedFolder[], SyncError> {
  const library = readLibrary(root);
  const skills = readdirSync(join(root, SKILLS_DIR), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  return Result.combine(skills.map((skill) => inspectSkill({ root, skill, library })));
}

function rewrite({ root, folder }: { root: string; folder: SharedFolder }): void {
  const dir = join(root, folder.path);
  // Removed whole, so a symlink to the library is replaced and never written through.
  rmSync(dir, { recursive: true, force: true });
  if (folder.copies.size === 0) return;
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of folder.copies) writeFileSync(join(dir, file), text);
}

/** Puts every shared folder right, and returns what was wrong. */
export function syncShared(root: string): Result<string[], SyncError> {
  return inspectShared(root).map((folders) => {
    const wrong = folders.filter(({ problems }) => problems.length > 0);
    for (const folder of wrong) rewrite({ root, folder });
    return wrong.flatMap(({ problems }) => problems);
  });
}

export function describe(error: SyncError): string {
  switch (error.reason) {
    case "UNREADABLE":
      return `cannot read ${error.manifest}: ${error.detail}`;
    case "NOT_JSON":
      return `${error.manifest} is not JSON: ${error.detail}`;
    case "MALFORMED":
      return `${error.manifest} is malformed: it must be a list of file names`;
    case "NOT_IN_LIBRARY":
      return `${error.manifest} lists '${error.file}', which is not in ${LIBRARY}`;
    case "OUTSIDE_IMPORT":
      return `${error.file} imports '${error.imported}', but may import only Node's built-ins, as 'node:…', and its neighbours, as './name.ts'`;
  }
}

function reportCheck(folders: SharedFolder[]): number {
  const problems = folders.flatMap((folder) => folder.problems);
  return report({
    problems,
    failure: `${problems.length} shared file(s) out of step; run \`npm run sync\``,
    success: `Every shared file matches ${LIBRARY}.`,
  });
}

function reportSync(fixed: string[]): number {
  for (const problem of fixed) console.log(`Fixed: ${problem}`);
  console.log(`Every shared file matches ${LIBRARY}.`);
  return 0;
}

function refuse(sentence: string): number {
  console.error(sentence);
  return 2;
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--check")) return refuse("usage: syncShared.ts [--check]");
  const outcome =
    args.length > 0 ? inspectShared(".").map(reportCheck) : syncShared(".").map(reportSync);
  return outcome.match(
    (code) => code,
    (error) => refuse(describe(error))
  );
}

runAsScript({ url: import.meta.url, main });
