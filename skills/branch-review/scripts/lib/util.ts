const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Local-time `YYYYMMDD-HHMM`. */
export function runStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** Local-time `HH:MM`. */
export function hhmm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Lowercase, runs of non-alphanumerics to `-`, trimmed, capped. */
export function slugify(s: string, cap = 50): string {
  const slug = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, cap)
    .replace(/-+$/g, "");
  return slug || "branch";
}

/** `abc-42-add-search` → `ABC-42`. Only at the start or after a `/`. */
export function ticketFromBranch(branch: string): string | null {
  const m = /(?:^|\/)([A-Za-z]+-\d+)(?=[-/]|$)/.exec(branch);
  return m?.[1] ? m[1].toUpperCase() : null;
}

export function basename(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** A fence long enough that nothing inside the content can close it. */
export function fenced(content: string): string {
  let longest = 2;
  for (const m of content.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${content.replace(/\n$/, "")}\n${fence}`;
}
