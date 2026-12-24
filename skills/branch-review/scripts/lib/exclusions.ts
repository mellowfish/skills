import { basename } from "./util.ts";

/** Everything a review leaves out of scope. One list, so adding a rule is one edit. */
export const EXCLUSIONS = {
  lockfiles: [
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "npm-shrinkwrap.json",
    "Podfile.lock",
    "Gemfile.lock",
    "Cargo.lock",
    "go.sum",
    "poetry.lock",
    "composer.lock",
    "Package.resolved",
  ],
  /** Matched as a directory at any depth. */
  dirs: ["dist", "build", "out", ".next", "coverage", "node_modules", "__generated__"],
  /** Matched against the basename. */
  basenamePatterns: [/\.min\.js$/, /\.map$/, /\.generated\./, /\.pb\.go$/, /_pb2\.py$/],
  /** Excluded unconditionally, by repo-relative path. */
  paths: [".ai/review-calibration.md"],
} as const;

export function isExcluded(path: string): boolean {
  const base = basename(path);
  if (EXCLUSIONS.paths.some((excludedPath) => excludedPath === path)) return true;
  if (EXCLUSIONS.lockfiles.some((lockfile) => lockfile === base)) return true;
  if (EXCLUSIONS.basenamePatterns.some((pattern) => pattern.test(base))) return true;
  const dirs = path.split("/").slice(0, -1);
  return dirs.some((dir) => (EXCLUSIONS.dirs as readonly string[]).includes(dir));
}
