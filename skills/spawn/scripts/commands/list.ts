import { existsSync } from "node:fs";
import { type Worktree, branchAt, repoOfWorktree, worktreesOf } from "../lib/git.ts";
import { resolvedPath } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { gitRepos, nameFor } from "../machine/folders.ts";
import { labelOf } from "../machine/names.ts";
import { sessionOf } from "../primary/targets.ts";
import { sessionsByPath } from "../worktree/resume.ts";
import {
  type Home,
  type ListRow,
  type Listing,
  newListing,
  primaryRow,
  primaryRows,
  worktreeRow,
} from "./sessionRows.ts";

export type Kind = ListRow["kind"];

export interface ListOptions {
  /** Add every folder under the roots that has no session. */
  available: boolean;
  kind?: Kind;
  /** Only the cleanup queue: sessions whose remote access is gone. */
  disconnected: boolean;
}

interface Group {
  home: Home;
  primary?: ListRow;
  worktrees: ListRow[];
}

/** Keyed by resolved folder, in the order the table shows them. */
type Groups = Map<string, Group>;

const rowsOf = ({ primary, worktrees }: Group) => [...(primary ? [primary] : []), ...worktrees];

/** A repo with worktrees and no primary row gets one, so none is shown without its repo. */
function groupOf({
  groups,
  listing: { context, installed },
  repo: dir,
}: {
  groups: Groups;
  listing: Listing;
  repo: string;
}): Group {
  const key = resolvedPath(dir);
  const found = groups.get(key);
  if (found) return found;
  const target = { dir, session: sessionOf({ ...context, dir }) };
  const primary = { ...primaryRow({ context, target, installed }), forWorktrees: true };
  const group = { home: { folder: nameFor({ context, dir }), dir }, primary, worktrees: [] };
  groups.set(key, group);
  return group;
}

function addRepo({
  groups,
  listing,
  unplaced,
  repo,
}: {
  groups: Groups;
  listing: Listing;
  unplaced: Map<string, string>;
  repo: string;
}) {
  const worktrees = worktreesOf({ exec: listing.context.exec, repo });
  if (!worktrees.length) return;
  const group = groupOf({ groups, listing, repo });
  for (const worktree of worktrees) {
    group.worktrees.push(worktreeRow({ ...listing, repo: group.home, worktree }));
    unplaced.delete(resolvedPath(worktree.path));
  }
}

/** A session whose directory is gone, so there is no repo to group it under. */
function addOrphan({
  groups,
  listing,
  at,
  session,
}: {
  groups: Groups;
  listing: Listing;
  at: string;
  session: string;
}) {
  const home = { folder: "?", dir: at };
  const worktree: Worktree = { path: at, head: "" };
  const key = resolvedPath(at);
  const group = groups.get(key) ?? { home, worktrees: [] };
  groups.set(key, group);
  group.worktrees.push({
    ...worktreeRow({ ...listing, repo: home, worktree }),
    worktree: labelOf(session),
    branch: branchAt({ exec: listing.context.exec, dir: at }),
    residue: true,
  });
}

function addWorktrees({ context, groups }: { context: Context; groups: Groups }) {
  const { exec } = context;
  const listing = newListing({ context, sessionAt: sessionsByPath(context) });
  const unplaced = new Map(listing.sessionAt);
  const seen = new Set<string>();
  const add = (repo: string) => {
    const key = resolvedPath(repo);
    if (seen.has(key)) return;
    seen.add(key);
    addRepo({ groups, listing, unplaced, repo });
  };
  gitRepos(context).forEach(add);
  // A live session in a repo the scan did not reach must still show: `restart` can reach it.
  for (const at of [...unplaced.keys()]) {
    const repo = existsSync(at) ? repoOfWorktree({ exec, dir: at }) : undefined;
    if (repo) add(repo);
  }
  for (const [at, session] of unplaced) addOrphan({ groups, listing, at, session });
}

/** So a session that moved into a worktree does not read as two. */
function markEntered(rows: ListRow[]) {
  for (const { kind, heldBy, worktree, dir } of rows) {
    if (!heldBy || kind !== "worktree") continue;
    const home = rows.find((row) => row.state === "up" && row.session === heldBy);
    if (home) home.enteredWorktree = worktree ?? dir;
  }
}

/** Not `archived?`: somebody may be using that session. */
const isGone = ({ remote }: ListRow) => ["archived", "auth", "failed"].includes(remote);

/** Every row, in table order. Both kinds are gathered whatever `kind` says, then narrowed. */
export function listAll({
  context,
  options: { available, kind, disconnected },
}: {
  context: Context;
  options: ListOptions;
}): ListRow[] {
  const groups: Groups = new Map();
  for (const primary of primaryRows({ context, available })) {
    const { folder, dir } = primary;
    const key = resolvedPath(dir);
    if (!groups.has(key)) groups.set(key, { home: { folder, dir }, primary, worktrees: [] });
  }
  addWorktrees({ context, groups });
  const rows = [...groups.values()].flatMap(rowsOf);
  markEntered(rows);
  return rows.filter((row) => (!kind || row.kind === kind) && (!disconnected || isGone(row)));
}
