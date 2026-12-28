import { type Flags, type Spec } from "./args.ts";

const DRY = { type: "boolean", short: "n" } as const;
const STRINGS = { type: "string", repeat: true } as const;
const STRING = { type: "string" } as const;
const BOOLEAN = { type: "boolean" } as const;

export const LIST = {
  kind: STRING,
  disconnected: BOOLEAN,
  available: BOOLEAN,
  json: BOOLEAN,
} satisfies Spec;

/** Any of these makes a `start` a worktree call. */
const WORKTREE_START = {
  label: STRING,
  path: STRING,
  brief: STRING,
  branch: STRING,
  checkout: STRING,
  base: STRING,
  pr: STRING,
  name: STRING,
  "no-fetch": BOOLEAN,
  install: STRING,
} satisfies Spec;

export const START = {
  dir: STRINGS,
  session: STRING,
  continue: BOOLEAN,
  prompt: STRING,
  account: STRING,
  ...WORKTREE_START,
  "dry-run": DRY,
} satisfies Spec;

export const isWorktreeStart = (flags: Flags<typeof START>) =>
  Object.keys(WORKTREE_START).some((name) => name in flags);

export const RESUME = {
  all: BOOLEAN,
  dir: STRINGS,
  label: STRINGS,
  path: STRINGS,
  kind: STRING,
  reattach: BOOLEAN,
  prompt: STRING,
  account: STRING,
  "dry-run": DRY,
} satisfies Spec;

export const STOP = {
  all: BOOLEAN,
  dir: STRINGS,
  label: STRINGS,
  kind: STRING,
  force: BOOLEAN,
  "dry-run": DRY,
} satisfies Spec;

export const RESTART = {
  all: BOOLEAN,
  dir: STRINGS,
  label: STRINGS,
  kind: STRING,
  force: BOOLEAN,
  prompt: STRING,
  account: STRING,
  "dry-run": DRY,
} satisfies Spec;

export const REAP = {
  all: BOOLEAN,
  self: BOOLEAN,
  dir: STRINGS,
  label: STRINGS,
  path: STRINGS,
  "delete-branch": BOOLEAN,
  "keep-branch": BOOLEAN,
  force: BOOLEAN,
  "dry-run": DRY,
} satisfies Spec;

export const RENAME = { "dry-run": DRY } satisfies Spec;
export const ROOTS = { depth: STRING, label: STRING, "dry-run": DRY } satisfies Spec;
export const SETUP = { root: STRINGS, link: STRING, "dry-run": DRY } satisfies Spec;
