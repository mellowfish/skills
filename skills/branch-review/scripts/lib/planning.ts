import { basename, dirname } from "./util.ts";

export const PLANNING_ROOTS = ["planning/", "docs/planning/"];

export type PlanningSource = "ticket-folder" | "ticket-file" | "branch-folder" | "none";

export interface PlanningDoc {
  path: string | null;
  source: PlanningSource;
}

export function isPlanningMd(path: string): boolean {
  return (
    path.endsWith(".md") &&
    PLANNING_ROOTS.some((root) => path.startsWith(root)) &&
    !basename(path).includes("-code-review")
  );
}

/** `name` starts with the ticket id (case-insensitive) and the id is not a prefix of a longer number. */
function startsWithTicket({ name, ticket }: { name: string; ticket: string }): boolean {
  const lowerName = name.toLowerCase();
  const lowerTicket = ticket.toLowerCase();
  return lowerName.startsWith(lowerTicket) && !/\d/.test(lowerName.charAt(lowerTicket.length));
}

// eslint-disable-next-line local/one-positional-parameter -- `sort` sets a comparator's signature.
const byDepthThenName = (first: string, second: string) =>
  first.split("/").length - second.split("/").length || first.localeCompare(second);

/** `<root><folder>/README.md` → `folder`, for a plan folder directly under a planning root. */
function planFolder(path: string): string | null {
  const root = PLANNING_ROOTS.find((root) => path.startsWith(root));
  if (!root) return null;
  const rest = path.slice(root.length).split("/");
  return rest.length === 2 && rest[1] === "README.md" ? (rest[0] ?? null) : null;
}

export interface FindPlanningInput {
  tracked: Set<string>;
  ticket: string | null;
  branch: string;
}

/**
 * The work's own planning doc, or none. Never a guess: a ticket's doc is one named for the
 * ticket, a branch without a ticket finds only a plan folder named exactly as the branch, and
 * anything else has no planning doc — not whichever one is nearest to hand.
 */
export function findPlanningDoc(input: FindPlanningInput): PlanningDoc {
  const docs = [...input.tracked].filter(isPlanningMd);
  if (input.ticket) {
    const ticket = input.ticket;
    const folders = docs
      .filter((path) => {
        const folder = planFolder(path);
        return folder !== null && startsWithTicket({ name: folder, ticket });
      })
      .sort(byDepthThenName);
    if (folders[0]) return { path: folders[0], source: "ticket-folder" };
    const files = docs
      .filter((path) => startsWithTicket({ name: basename(path), ticket }))
      .sort(byDepthThenName);
    if (files[0]) return { path: files[0], source: "ticket-file" };
    return { path: null, source: "none" };
  }
  const name = basename(input.branch).toLowerCase();
  const byName = docs
    .filter((path) => planFolder(path)?.toLowerCase() === name)
    .sort(byDepthThenName);
  if (byName[0]) return { path: byName[0], source: "branch-folder" };
  return { path: null, source: "none" };
}

/**
 * The findings file's default path: beside the planning doc, else named for the ticket, else for
 * the branch's last path segment (`feature/rate-limit` → `rate-limit`).
 */
export function deriveOutputPath({
  doc,
  ticket,
  branch,
}: {
  doc: string | null;
  ticket: string | null;
  branch: string;
}): string | null {
  const id = workIdentity({ doc, ticket, branch });
  if (!id) return null;
  if (doc) {
    const dir = basename(doc) === "README.md" ? `${dirname(doc)}/reviews` : dirname(doc);
    return `${dir ? dir + "/" : ""}${id}-code-review.md`;
  }
  return `planning/${id}-code-review.md`;
}

/**
 * What every findings file for this work is named for: the ticket, else the plan folder's name or
 * the flat doc's stem, else the branch name's last segment as a slug; null when none is usable.
 */
export function workIdentity({
  doc,
  ticket,
  branch,
}: {
  doc: string | null;
  ticket: string | null;
  branch: string;
}): string | null {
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

/**
 * `name` is a findings file for the work `id`: it starts with the id, case ignored, followed by
 * `-`, so `ABC-1` does not take `ABC-12-…` and `work` does not take `workflow-…`.
 */
export function isFindingsFileFor({ name, id }: { name: string; id: string }): boolean {
  const lowerName = name.toLowerCase();
  return (
    lowerName.startsWith(`${id.toLowerCase()}-`) &&
    lowerName.includes("-code-review") &&
    lowerName.endsWith(".md")
  );
}
