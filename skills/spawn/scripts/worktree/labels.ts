import { basename } from "node:path";
import { type Harness } from "../harness/index.ts";
import { type Exec, linesOf, output } from "../lib/exec.ts";
import { gitConfig } from "../lib/git.ts";

const LABEL_MAX = 80;

/** A `max` of 0 is for a name a person already chose, such as a PR's head branch. */
export function sanitizeLabel({ text, max = LABEL_MAX }: { text: string; max?: number }): string {
  const label = text.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-+/g, "-");
  const trimmed = label.replace(/^-|-$/g, "");
  if (max === 0 || trimmed.length <= max) return trimmed;
  return trimmed
    .slice(0, max)
    .replace(/-[^-]*$/, "")
    .replace(/-+$/, "");
}

/** `YYYYMMDD-HHMMSS` in local time. */
export function timestampLabel(date: Date): string {
  const digits = (parts: number[]) => parts.map((part) => String(part).padStart(2, "0")).join("");
  const day = digits([date.getFullYear(), date.getMonth() + 1, date.getDate()]);
  return `${day}-${digits([date.getHours(), date.getMinutes(), date.getSeconds()])}`;
}

const without = ({ text, prefix }: { text: string; prefix: string | undefined }) =>
  prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text;

/** From the branch, since a directory's name may be one a desktop app made up. */
export function labelForWorktree({
  exec,
  harness,
  dir,
  branch,
}: {
  exec: Exec;
  harness: Harness;
  dir: string;
  branch: string | undefined;
}): string {
  if (!branch) return sanitizeLabel({ text: basename(dir) });
  const own = without({
    text: branch,
    prefix: gitConfig({ exec, dir, key: "sessions.branchPrefix" }),
  });
  return sanitizeLabel({ text: without({ text: own, prefix: harness.branchPrefix }) });
}

export function repoShortName({ exec, repo }: { exec: Exec; repo: string }): string {
  const short = gitConfig({ exec, dir: repo, key: "sessions.shortName" });
  if (short) return short;
  const name = basename(repo);
  const args = ["config", "--get-all", "sessions.stripPrefix"];
  const prefix = linesOf(output({ exec, command: "git", args, cwd: repo })).find(
    (candidate) => name.startsWith(candidate) && name !== candidate
  );
  return without({ text: name, prefix });
}
