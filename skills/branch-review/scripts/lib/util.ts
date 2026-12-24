const pad = ({ value, width = 2 }: { value: number; width?: number }) =>
  String(value).padStart(width, "0");

/** Local-time `YYYYMMDD-HHMM`. */
export function runStamp(date: Date): string {
  return `${date.getFullYear()}${pad({ value: date.getMonth() + 1 })}${pad({ value: date.getDate() })}-${pad({ value: date.getHours() })}${pad({ value: date.getMinutes() })}`;
}

/** Local-time `HH:MM`. */
export function clockTime(date: Date): string {
  return `${pad({ value: date.getHours() })}:${pad({ value: date.getMinutes() })}`;
}

/** Lowercase, runs of non-alphanumerics to `-`, trimmed, capped. */
export function slugify({ text, cap = 50 }: { text: string; cap?: number }): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, cap)
    .replace(/-+$/g, "");
  return slug || "branch";
}

/** `abc-42-add-search` → `ABC-42`. Only at the start or after a `/`. */
export function ticketFromBranch(branch: string): string | null {
  const match = /(?:^|\/)([A-Za-z]+-\d+)(?=[-/]|$)/.exec(branch);
  return match?.[1] ? match[1].toUpperCase() : null;
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** A fence long enough that nothing inside the content can close it. */
export function fenced(content: string): string {
  let longest = 2;
  for (const match of content.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${content.replace(/\n$/, "")}\n${fence}`;
}
