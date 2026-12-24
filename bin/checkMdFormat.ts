#!/usr/bin/env -S tsx
/**
 * Fail when the remark half of `format:md` would rewrite a file.
 *
 * `format:md` is two tools: `textlint --fix`, then `remark --output`, which
 * normalizes every markdown file in place. textlint has a check mode; remark's
 * `--output` has none — and `--frail` only escalates *warnings* to a non-zero
 * exit, it never notices that the formatted output differs from the file on
 * disk. So the normalization half of the formatter shipped with no gate: remark
 * could rewrite every doc in the repo and `format:md:check` would still pass.
 *
 * This mirrors the repo's markdown into a scratch directory, runs the caller's
 * remark command there, and compares the mirror against the originals.
 *
 * The check never writes inside the repo. Running the real formatter and then
 * asking `git diff --exit-code` would be shorter, but it leaves a `:check`
 * script that reformats the working tree — surprising on its own terms, and on
 * a dirty branch it cannot tell formatting drift from the edits in progress.
 *
 * Usage:  tsx bin/checkMdFormat.ts <remark-arg>...
 *   e.g.  tsx bin/checkMdFormat.ts --ignore-path .remarkignore . --ext md --quiet
 *
 * Pass the same arguments the repo's `format:md` passes to remark, minus
 * `--output` (supplied here, and stripped from the arguments if present).
 *
 * Exits 0 if every file is already normalized, 1 if any would change, and
 * relays remark's own exit code if remark itself fails.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Never worth walking, in any repo. */
const SKIP_DIRS = new Set(["node_modules", ".git"]);

/**
 * Agent worktrees are a *different branch's* working copy of this same repo —
 * a full second tree of markdown that `.remarkignore` rules
 * already exclude. Skipping it here is only about not mirroring it.
 */
const SKIP_PATHS = new Set([join(".claude", "worktrees")]);

/**
 * remark resolves config per file, walking up from the file, so nested configs
 * have to be mirrored alongside the docs they govern.
 */
const CONFIG_FILE = /^\.remarkrc(\.[^.]+)?$|^\.remarkignore$/;

/**
 * The mirror lives under `node_modules/` so that remark can resolve its plugins
 * from the repo's own install: module resolution walks up from the mirror and
 * finds `<repo>/node_modules`. A scratch directory in the system temp dir is
 * outside that chain, and every `remark-gfm`/`remark-frontmatter` import fails.
 * It is also already gitignored, everywhere, by virtue of being in node_modules.
 */
const MIRROR = join("node_modules", ".cache", "check-md-format");

/**
 * Markdown and remark config files under `dir`, as paths relative to the root
 * the walk started from.
 */
export function collect({
  dir,
  relativePath,
  out,
}: {
  dir: string;
  relativePath: string;
  out: string[];
}): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // Symlinks are skipped outright. `.ai/local/` reaches into a developer's
    // private repos through one, and nothing outside this repo is ours to
    // format, mirror, or compare.
    if (entry.isSymbolicLink()) continue;
    const child = relativePath ? join(relativePath, entry.name) : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || SKIP_PATHS.has(child)) continue;
      collect({ dir: join(dir, entry.name), relativePath: child, out });
    } else if (entry.isFile() && (entry.name.endsWith(".md") || CONFIG_FILE.test(entry.name))) {
      out.push(child);
    }
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2).filter((arg) => arg !== "--output");
  if (args.length === 0) {
    console.error("check-md-format: pass the remark arguments from this repo's format:md");
    process.exit(2);
  }

  const remark = resolve("node_modules", ".bin", "remark");
  if (!existsSync(remark)) {
    console.error("check-md-format: remark-cli is not installed");
    process.exit(2);
  }

  const files = collect({ dir: process.cwd(), relativePath: "", out: [] });
  rmSync(MIRROR, { recursive: true, force: true });
  for (const file of files) {
    const destination = join(MIRROR, file);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file, destination);
  }

  const run = spawnSync(remark, [...args, "--output"], { cwd: MIRROR, stdio: "inherit" });

  const drifted = files.filter(
    (file) => file.endsWith(".md") && !readFileSync(file).equals(readFileSync(join(MIRROR, file)))
  );
  rmSync(MIRROR, { recursive: true, force: true });

  if (run.status !== 0) process.exit(run.status ?? 1);

  if (drifted.length) {
    for (const file of drifted) console.error(`not normalized: ${file}`);
    console.error(
      `\n${drifted.length} file(s) would be rewritten by remark. Run \`npm run format:md\`.`
    );
    process.exit(1);
  }
  console.log(`${files.length} file(s) checked, all markdown is normalized.`);
}

main();
