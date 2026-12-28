const twoDigits = (value: number) => String(value).padStart(2, "0");

export function runStamp(date: Date): string {
  const day = `${date.getFullYear()}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}`;
  return `${day}-${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}`;
}

export function clockTime(date: Date): string {
  return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

export function slugify({ text, cap = 50 }: { text: string; cap?: number }): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, cap)
    .replace(/-+$/g, "");
  return slug || "branch";
}

export function ticketFromBranch(branch: string): string | null {
  const match = /(?:^|\/)([A-Za-z]+-\d+)(?=[-/]|$)/.exec(branch);
  return match?.[1] ? match[1].toUpperCase() : null;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function nonEmptyLines(text: string): string[] {
  return text.split("\n").filter(Boolean);
}

export function fenced(content: string): string {
  const longestRun = Math.max(2, ...[...content.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}\n${content.replace(/\n$/, "")}\n${fence}`;
}
