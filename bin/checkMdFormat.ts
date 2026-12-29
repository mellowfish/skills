#!/usr/bin/env -S tsx
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Result, err, ok } from "neverthrow";

const SKIPPED_DIRS = new Set(["node_modules", ".git"]);
const SKIPPED_PATHS = new Set([join(".claude", "worktrees")]);
const REMARK_CONFIG = /^\.remarkrc(\.[^.]+)?$|^\.remarkignore$/;

// Under `node_modules/`, or remark cannot resolve its plugins from the mirror.
const MIRROR = join("node_modules", ".cache", "check-md-format");

type FormatError =
  | { reason: "NO_REMARK_ARGUMENTS" }
  | { reason: "REMARK_NOT_INSTALLED" }
  | { reason: "REMARK_FAILED" };

interface Comparison {
  files: string[];
  drifted: string[];
}

function filesToMirror(dir = "."): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const isSkipped = SKIPPED_DIRS.has(entry.name) || SKIPPED_PATHS.has(path);
      return isSkipped ? [] : filesToMirror(path);
    }
    const isWanted = entry.name.endsWith(".md") || REMARK_CONFIG.test(entry.name);
    return entry.isFile() && isWanted ? [path] : [];
  });
}

function mirror(files: string[]): void {
  rmSync(MIRROR, { recursive: true, force: true });
  for (const file of files) {
    const destination = join(MIRROR, file);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file, destination);
  }
}

function differsFromMirror(file: string): boolean {
  return !readFileSync(file).equals(readFileSync(join(MIRROR, file)));
}

function findRemark(): Result<string, FormatError> {
  const remark = resolve("node_modules", ".bin", "remark");
  return existsSync(remark) ? ok(remark) : err({ reason: "REMARK_NOT_INSTALLED" });
}

function parseRemarkArguments(args: string[]): Result<string[], FormatError> {
  const remarkArguments = args.filter((arg) => arg !== "--output");
  return remarkArguments.length ? ok(remarkArguments) : err({ reason: "NO_REMARK_ARGUMENTS" });
}

function compareWithFormatted({
  remark,
  remarkArguments,
}: {
  remark: string;
  remarkArguments: string[];
}): Result<Comparison, FormatError> {
  const files = filesToMirror();
  mirror(files);
  const run = spawnSync(remark, [...remarkArguments, "--output"], {
    cwd: MIRROR,
    stdio: "inherit",
  });
  const drifted = files.filter((file) => file.endsWith(".md") && differsFromMirror(file));
  rmSync(MIRROR, { recursive: true, force: true });
  return run.status === 0 ? ok({ files, drifted }) : err({ reason: "REMARK_FAILED" });
}

function report({ files, drifted }: Comparison): number {
  if (drifted.length) {
    for (const file of drifted) console.error(`not normalized: ${file}`);
    console.error(
      `\n${drifted.length} file(s) would be rewritten by remark. Run \`npm run format:md\`.`
    );
    return 1;
  }
  console.log(`${files.length} file(s) checked, all markdown is normalized.`);
  return 0;
}

function explain(error: FormatError): number {
  switch (error.reason) {
    case "NO_REMARK_ARGUMENTS":
      console.error("check-md-format: pass the remark arguments from this repo's format:md");
      return 2;
    case "REMARK_NOT_INSTALLED":
      console.error("check-md-format: remark-cli is not installed");
      return 2;
    case "REMARK_FAILED":
      console.error("check-md-format: remark failed, so nothing was compared");
      return 2;
  }
}

function main(): number {
  return parseRemarkArguments(process.argv.slice(2))
    .andThen((remarkArguments) => findRemark().map((remark) => ({ remark, remarkArguments })))
    .andThen(compareWithFormatted)
    .match(report, explain);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
