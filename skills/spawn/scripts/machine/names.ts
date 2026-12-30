import { basename } from "node:path";

// These prefixes decide which tmux sessions a verb may kill; changing one orphans live sessions.
export const PRIMARY_PREFIX = "ps";
export const WORKTREE_PREFIX = "wts";

export const isPrimarySession = (session: string) => session.startsWith(`${PRIMARY_PREFIX}-`);
export const isWorktreeSession = (session: string) => session.startsWith(`${WORKTREE_PREFIX}-`);
export const isOurs = (session: string) => isPrimarySession(session) || isWorktreeSession(session);

export const isUsableName = (name: string) => /^[A-Za-z0-9_-]+$/.test(name);

/** tmux forbids `.` and `:` in session names. */
export const sanitize = (name: string) =>
  name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

export const primarySession = (typed: string) =>
  isPrimarySession(typed) ? typed : `${PRIMARY_PREFIX}-${typed}`;
export const bareSession = (dir: string) => `${PRIMARY_PREFIX}-${sanitize(basename(dir))}`;

export function isUsablePrimaryName(session: string): boolean {
  const bare = session.slice(PRIMARY_PREFIX.length + 1);
  return bare !== "" && sanitize(bare) === bare;
}

export const worktreeSessionFor = (label: string) => `${WORKTREE_PREFIX}-${label}`;
export const labelOf = (session: string) => session.slice(WORKTREE_PREFIX.length + 1);

// The last guard before a kill or a launch, so a worktree verb can never reach another session.
export function assertWorktreeSession(session: string) {
  if (!isWorktreeSession(session))
    throw new Error(`refusing '${session}' — not a ${WORKTREE_PREFIX}-* session`);
}
