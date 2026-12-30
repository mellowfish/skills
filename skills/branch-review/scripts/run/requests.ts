export interface RepoRequest {
  repo: string;
  checkout?: string;
  ref?: string;
  why?: string;
  show: string[];
  grep: { pattern: string; paths: string[] }[];
  errors: string[];
}

export function factsName(repo: string): string | null {
  const name = repo.split("/").pop() ?? "";
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== ".." ? name : null;
}

export function factsFile({ repo }: RepoRequest): string {
  return `${factsName(repo) ?? repo}.md`;
}

const unbacktick = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length >= 2 && trimmed.startsWith("`") && trimmed.endsWith("`")
    ? trimmed.slice(1, -1)
    : trimmed;
};

interface Bullet {
  request: RepoRequest;
  line: string;
  key: string;
  value: string;
}

function addSearch({ request, line, value }: Omit<Bullet, "key">): void {
  const separator = value.indexOf(" -- ");
  const pattern = unbacktick(separator < 0 ? value : value.slice(0, separator));
  const pathList = separator < 0 ? "" : value.slice(separator + 4);
  if (pattern) {
    request.grep.push({ pattern, paths: pathList.split(/\s+/).filter(Boolean).map(unbacktick) });
  } else {
    request.errors.push(`grep line has no pattern: ${line}`);
  }
}

function addBullet({ request, line, key, value }: Bullet): void {
  switch (key) {
    case "checkout":
      request.checkout = value.trim();
      break;
    case "ref":
      request.ref = unbacktick(value);
      break;
    case "why":
      request.why = value.trim();
      break;
    case "show":
      request.show.push(unbacktick(value));
      break;
    case "grep":
      addSearch({ request, line, value });
      break;
  }
}

export function parseRequests(text: string): RepoRequest[] {
  const requests: RepoRequest[] = [];
  for (const line of text.split("\n")) {
    const repo = /^## (.+?)\s*$/.exec(line)?.[1];
    if (repo) {
      requests.push({ repo: repo.trim(), show: [], grep: [], errors: [] });
      continue;
    }
    const request = requests.at(-1);
    const [, key, value = ""] = /^- (checkout|ref|why|show|grep):\s*(.*)$/.exec(line) ?? [];
    if (request && key) addBullet({ request, line, key, value });
  }
  return requests;
}
