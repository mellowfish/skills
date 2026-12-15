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

const unbacktick = (s: string) => {
  const t = s.trim();
  return t.length >= 2 && t.startsWith("`") && t.endsWith("`") ? t.slice(1, -1) : t;
};

/** Sections of `cross-repo-requests.md`; an empty result means "no sibling repo in scope". */
export function parseRequests(text: string): RepoRequest[] {
  const out: RepoRequest[] = [];
  let cur: RepoRequest | null = null;
  for (const line of text.split("\n")) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h?.[1]) {
      cur = { repo: h[1].trim(), show: [], grep: [], errors: [] };
      out.push(cur);
      continue;
    }
    const b = /^- (checkout|ref|why|show|grep):\s*(.*)$/.exec(line);
    if (!cur || !b) continue;
    const key = b[1];
    const value = b[2] ?? "";
    if (key === "checkout") cur.checkout = value.trim();
    else if (key === "ref") cur.ref = unbacktick(value);
    else if (key === "why") cur.why = value.trim();
    else if (key === "show") cur.show.push(unbacktick(value));
    else {
      const i = value.indexOf(" -- ");
      const pattern = unbacktick(i < 0 ? value : value.slice(0, i));
      const paths =
        i < 0
          ? []
          : value
              .slice(i + 4)
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map(unbacktick);
      if (!pattern) cur.errors.push(`grep line has no pattern: ${line}`);
      else cur.grep.push({ pattern, paths });
    }
  }
  return out;
}
