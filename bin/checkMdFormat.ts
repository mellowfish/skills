#!/usr/bin/env -S tsx
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { type Result, err, ok } from "neverthrow";
import { walkFiles } from "./lib/files";
import { report, runAsScript } from "./lib/script";

const SKIPPED_DIRS = [join(".claude", "worktrees")];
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

function filesToMirror(): string[] {
  return walkFiles({ dir: ".", skipped: SKIPPED_DIRS }).filter(
    (file) => file.endsWith(".md") || REMARK_CONFIG.test(basename(file))
  );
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

function reportDrift({ files, drifted }: Comparison): number {
  return report({
    problems: drifted.map((file) => `not normalized: ${file}`),
    failure: `${drifted.length} file(s) would be rewritten by remark. Run \`npm run format:md\`.`,
    success: `${files.length} file(s) checked, all markdown is normalized.`,
  });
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
    .match(reportDrift, explain);
}

runAsScript({ url: import.meta.url, main });
