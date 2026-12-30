import { posix } from "node:path";

const { basename, dirname, join } = posix;

const PLANNING_ROOTS = ["planning/", "docs/planning/"];

export type PlanningSource = "ticket-folder" | "ticket-file" | "branch-folder" | "none";

export interface PlanningDoc {
  path: string | null;
  source: PlanningSource;
}

const NO_DOC: PlanningDoc = { path: null, source: "none" };

function isPlanningDoc(path: string): boolean {
  return (
    path.endsWith(".md") &&
    PLANNING_ROOTS.some((root) => path.startsWith(root)) &&
    !basename(path).includes("-code-review")
  );
}

function startsWithTicket({ name, ticket }: { name: string; ticket: string }): boolean {
  const lowerName = name.toLowerCase();
  const lowerTicket = ticket.toLowerCase();
  return lowerName.startsWith(lowerTicket) && !/\d/.test(lowerName.charAt(lowerTicket.length));
}

// eslint-disable-next-line local/one-positional-parameter -- `sort` sets a comparator's signature.
const byDepthThenName = (first: string, second: string) =>
  first.split("/").length - second.split("/").length || first.localeCompare(second);

function planFolder(path: string): string | null {
  const root = PLANNING_ROOTS.find((root) => path.startsWith(root));
  if (!root) return null;
  const rest = path.slice(root.length).split("/");
  return rest.length === 2 && rest[1] === "README.md" ? (rest[0] ?? null) : null;
}

export interface Work {
  doc: string | null;
  ticket: string | null;
  branch: string;
}

function shallowest(paths: string[]): string | undefined {
  return paths.sort(byDepthThenName)[0];
}

function ticketDoc({ docs, ticket }: { docs: string[]; ticket: string }): PlanningDoc {
  const folder = shallowest(
    docs.filter((path) => startsWithTicket({ name: planFolder(path) ?? "", ticket }))
  );
  if (folder) return { path: folder, source: "ticket-folder" };
  const file = shallowest(
    docs.filter((path) => startsWithTicket({ name: basename(path), ticket }))
  );
  return file ? { path: file, source: "ticket-file" } : NO_DOC;
}

function branchDoc({ docs, branch }: { docs: string[]; branch: string }): PlanningDoc {
  const name = basename(branch).toLowerCase();
  const folder = shallowest(docs.filter((path) => planFolder(path)?.toLowerCase() === name));
  return folder ? { path: folder, source: "branch-folder" } : NO_DOC;
}

export function findPlanningDoc({
  tracked,
  ticket,
  branch,
}: {
  tracked: Set<string>;
  ticket: string | null;
  branch: string;
}): PlanningDoc {
  const docs = [...tracked].filter(isPlanningDoc);
  return ticket ? ticketDoc({ docs, ticket }) : branchDoc({ docs, branch });
}

export function deriveOutputPath({ doc, ticket, branch }: Work): string | null {
  const id = workIdentity({ doc, ticket, branch });
  if (!id) return null;
  if (doc) {
    const dir = basename(doc) === "README.md" ? join(dirname(doc), "reviews") : dirname(doc);
    return join(dir, `${id}-code-review.md`);
  }
  return `planning/${id}-code-review.md`;
}

export function workIdentity({ doc, ticket, branch }: Work): string | null {
  if (ticket) return ticket;
  if (doc) {
    return basename(doc) === "README.md"
      ? basename(dirname(doc))
      : basename(doc).replace(/\.md$/, "");
  }
  const slug = (branch.split("/").pop() ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "");
  return slug || null;
}

export function isFindingsFileFor({ name, id }: { name: string; id: string }): boolean {
  const lowerName = name.toLowerCase();
  return (
    lowerName.startsWith(`${id.toLowerCase()}-`) &&
    lowerName.includes("-code-review") &&
    lowerName.endsWith(".md")
  );
}
