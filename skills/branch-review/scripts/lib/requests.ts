export interface RepoRequest {
  repo: string;
  checkout?: string;
  ref?: string;
  why?: string;
  show: string[];
  grep: { pattern: string; paths: string[] }[];
  errors: string[];
}

/**
 * The name of a section's facts file under `context/cross-repo/`, without `.md`: the repo's last
 * path segment, so `owner/repo` works as well as `repo`; null when that is not a safe file name.
 */
export function factsName(repo: string): string | null {
  const name = repo.split("/").pop() ?? "";
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== ".." ? name : null;
}

const unbacktick = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length >= 2 && trimmed.startsWith("`") && trimmed.endsWith("`")
    ? trimmed.slice(1, -1)
    : trimmed;
};

/** Sections of `cross-repo-requests.md`; an empty result means "no sibling repo in scope". */
export function parseRequests(text: string): RepoRequest[] {
  const out: RepoRequest[] = [];
  let current: RepoRequest | null = null;
  for (const line of text.split("\n")) {
    const heading = /^## (.+?)\s*$/.exec(line);
    if (heading?.[1]) {
      current = { repo: heading[1].trim(), show: [], grep: [], errors: [] };
      out.push(current);
      continue;
    }
    const bullet = /^- (checkout|ref|why|show|grep):\s*(.*)$/.exec(line);
    if (!current || !bullet) continue;
    const key = bullet[1];
    const value = bullet[2] ?? "";
    if (key === "checkout") current.checkout = value.trim();
    else if (key === "ref") current.ref = unbacktick(value);
    else if (key === "why") current.why = value.trim();
    else if (key === "show") current.show.push(unbacktick(value));
    else {
      const index = value.indexOf(" -- ");
      const pattern = unbacktick(index < 0 ? value : value.slice(0, index));
      const paths =
        index < 0
          ? []
          : value
              .slice(index + 4)
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map(unbacktick);
      if (!pattern) current.errors.push(`grep line has no pattern: ${line}`);
      else current.grep.push({ pattern, paths });
    }
  }
  return out;
}
