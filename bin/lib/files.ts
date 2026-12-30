import { readdirSync } from "node:fs";
import { join } from "node:path";

const ALWAYS_SKIPPED = [".git", "node_modules"];

export function walkFiles({
  dir,
  skipped = [],
}: {
  dir: string;
  /** Folder names, or paths as the walk would return them. */
  skipped?: string[];
}): string[] {
  const allSkipped = [...ALWAYS_SKIPPED, ...skipped];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const isSkipped = allSkipped.includes(entry.name) || allSkipped.includes(path);
      return isSkipped ? [] : walkFiles({ dir: path, skipped });
    }
    return entry.isFile() ? [path] : [];
  });
}
