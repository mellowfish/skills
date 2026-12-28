import { renameSync, rmSync, writeFileSync } from "node:fs";
import { realPath } from "./paths.ts";

export function writeFileAtomic({
  file,
  content,
  mode,
}: {
  file: string;
  content: string;
  mode?: number;
}): void {
  // Renaming over a symlink would replace it, detaching a file kept in a dotfiles folder.
  const target = realPath(file) ?? file;
  const temporary = `${target}.${process.pid}.${Date.now()}`;
  try {
    writeFileSync(temporary, content, mode === undefined ? {} : { mode });
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
