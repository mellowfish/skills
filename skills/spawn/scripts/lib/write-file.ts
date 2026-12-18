/**
 * Whole-file rewrites, via a temp file and a rename, so no reader sees a file half-written.
 *
 * The rename lands on the symlink's target, not the link: a roots file, roster or `.claude.json`
 * kept as a link into a dotfiles or sync folder stays linked. Renaming over the link itself would
 * replace it with a plain file and silently detach it.
 */
import fs from "node:fs";

export function writeFileAtomic(file: string, content: string, mode?: number): void {
  let target = file;
  try {
    target = fs.realpathSync(file);
  } catch {
    // Not there yet: write the path as given.
  }
  const tmp = `${target}.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmp, content, mode === undefined ? {} : { mode });
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
