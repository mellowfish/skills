/**
 * The roster: the folders MEANT to have a primary session, as JSON Lines, one object per folder:
 * `{"dir": …, "session": "ps-…", "name": …, "account": …}`. A reader ignores keys it does not
 * know, so a field can be added without breaking one.
 *
 * It exists because a reboot leaves no session and no tmux server, so nothing in memory can say
 * what was running; `resume` reads it and puts them all back. Kept as a real file rather than
 * derived, because every derivable answer is wrong at exactly the moment it matters: live
 * sessions are gone after a reboot, the folders under the roots are far more than are wanted,
 * and the harness's own session records are subject to its cleanup.
 *
 * A repo whose only sessions are worktree sessions has a line too, `{"dir": …, "primary": false}`
 * with no `session`, so `resume --all` finds its worktrees after a reboot when no root reaches it.
 * It is written when a worktree session starts there or is first seen running, kept by `stop`
 * while the repo has worktrees,
 * and dropped by `reap` with its last one. Every reader of primary entries skips it.
 *
 * `session` is recorded rather than derived from the folder, so it can be renamed without losing
 * the session. `account` is written only when there is an account map; an entry without one
 * remembers nothing, and the folder's default applies.
 *
 * Other local tooling may read it; change the path or a key's meaning with care.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Accounts } from "./accounts.ts";
import { type Config, PRIMARY_PREFIX, SessionsError, WORKTREE_PREFIX, sanitize } from "./config.ts";
import type { Exec } from "./exec.ts";
import type { Registry } from "./registry.ts";
import { isFolder, rootOf } from "./roots.ts";
import { listSessions, panePid, sessionPath } from "./tmux.ts";
import { repoOfWorktree, resolvedPath, worktreesOf } from "./worktreeSupport.ts";
import { writeFileAtomic } from "./writeFile.ts";

export interface RosterEntry {
  dir: string;
  session: string;
  /** Present, and false, only on a line kept for a repo's worktrees (`readLines`). */
  primary?: false;
  /** The display name it last ran under. */
  name?: string;
  account?: string;
}

function readJsonl<T extends { dir: string }>(file: string): T[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: T[] = [];
  text.split("\n").forEach((line, index) => {
    if (line.trim() === "") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = undefined;
    }
    // A line that cannot be read would be dropped by the next write, so it stops the run instead.
    if (!parsed || typeof parsed !== "object" || typeof (parsed as T).dir !== "string")
      throw new SessionsError(
        `${file}:${index + 1} is not a roster line — fix or delete that line`
      );
    out.push(parsed as T);
  });
  return out;
}

/** Rewrites the file whole; see `writeFileAtomic`. */
function writeJsonl({
  file,
  records,
}: {
  file: string;
  records: { dir: string; [field: string]: unknown }[];
}) {
  mkdirSync(dirname(file), { recursive: true });
  const sorted = [...records].sort((first, second) => first.dir.localeCompare(second.dir));
  writeFileAtomic({
    file,
    content: sorted.map((record) => `${JSON.stringify(record)}\n`).join(""),
  });
}

const same = ({ first, second }: { first: string; second: string }) =>
  resolvedPath(first) === resolvedPath(second);

/** Every line, worktree-only ones included; every write starts from this, so none is dropped. */
const readLines = (file: string) =>
  readJsonl<{ dir: string; session?: string; primary?: false }>(file);

/** The folders meant to have a primary session. */
export function readRoster(file: string): RosterEntry[] {
  return readJsonl<RosterEntry>(file).filter(
    (entry) => typeof entry.session === "string" && entry.primary !== false
  );
}

/** Every folder on the roster, a repo kept only for its worktrees included. */
export const rosterDirs = (file: string) => readLines(file).map((entry) => entry.dir);

/** Whether a folder has a line kept only for its worktrees. */
export const rosterKeepsOnlyWorktrees = ({ file, dir }: { file: string; dir: string }) =>
  readLines(file).some(
    (entry) => same({ first: entry.dir, second: dir }) && entry.primary === false
  );

/**
 * Keep a repo on the roster for its worktrees, without a primary session. A folder that already
 * has a primary entry keeps it as it is, and one already kept is left alone.
 */
export function rosterKeepForWorktrees({ file, dir }: { file: string; dir: string }) {
  const all = readLines(file);
  const previous = all.find((other) => same({ first: other.dir, second: dir }));
  if (previous && (previous.primary === false || typeof previous.session === "string")) return;
  writeJsonl({ file, records: [...all, { dir, primary: false as const }] });
}

export const rosterByDir = ({ file, dir }: { file: string; dir: string }) =>
  readRoster(file).find((entry) => same({ first: entry.dir, second: dir }));

export const rosterBySession = ({ file, session }: { file: string; session: string }) =>
  readRoster(file).find((entry) => entry.session === session);

/**
 * Add or replace a folder's entry. A field left undefined keeps what the entry already had, which
 * lets a rename be captured without forgetting the account, and a map-less run write none.
 */
export function rosterUpsert({
  file,
  entry,
}: {
  file: string;
  entry: { dir: string; session?: string; name?: string; account?: string };
}) {
  const all = readLines(file);
  const found = all.find((other) => same({ first: other.dir, second: entry.dir }));
  // A line kept only for worktrees becomes a primary entry: nothing of it carries over.
  const previous = found?.primary === false ? undefined : (found as RosterEntry | undefined);
  const session = entry.session ?? previous?.session;
  if (!session) throw new Error(`roster: no session name for ${entry.dir}`);
  const name = entry.name || previous?.name;
  const account = entry.account || previous?.account;
  const next: RosterEntry = {
    ...previous,
    dir: entry.dir,
    session,
    ...(name ? { name } : {}),
    ...(account ? { account } : {}),
  };
  writeJsonl({
    file,
    records: [...all.filter((other) => !same({ first: other.dir, second: entry.dir })), next],
  });
  if (name) {
    const names = namesFile(file);
    writeJsonl({
      file: names,
      records: [
        ...readJsonl<{ dir: string; name: string }>(names).filter(
          (other) => !same({ first: other.dir, second: entry.dir })
        ),
        { dir: entry.dir, name },
      ],
    });
  }
}

/**
 * Every display name a folder's session has had, beside the roster and never pruned. The roster
 * cannot hold it: `stop` takes a folder off the roster, and the harness may drop a session's
 * record when its process exits, so after a stop nothing else would remember a name set in the
 * app, and the next resume would launch under the default instead.
 */
export const namesFile = (rosterFile: string) => join(dirname(rosterFile), "names.jsonl");

/** Take a folder off the roster, whichever kind of line it has. */
export function rosterForget({ file, dir }: { file: string; dir: string }) {
  writeJsonl({
    file,
    records: readLines(file).filter((other) => !same({ first: other.dir, second: dir })),
  });
}

/** Rename a session on the roster, if it is there. */
export function rosterRename({ file, from, to }: { file: string; from: string; to: string }) {
  const all = readLines(file);
  if (!all.some((entry) => entry.session === from)) return;
  writeJsonl({
    file,
    records: all.map((entry) => (entry.session === from ? { ...entry, session: to } : entry)),
  });
}

/** `api-gateway` → "Api Gateway". */
export const titleCase = (text: string) =>
  text
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

/**
 * The name a folder's first start takes: its name in title case, prefixed by its root's label
 * when it has one. A session scoped apart from another folder of the same name
 * (`ps-code-acme-web`) carries its scope too, as `Code Acme: Web`, so the two differ where Remote
 * Control lists them and not only in tmux; under a labelled root the label stands for the root. Only a fallback — a name set in the app wins from then on.
 */
export function defaultName({
  config,
  dir,
  session,
}: {
  config: Config;
  dir: string;
  session?: string;
}): string {
  let title = titleCase(basename(dir)) || basename(dir);
  const scoped = new RegExp(`^${PRIMARY_PREFIX}-(.+)-${sanitize(basename(dir))}$`).exec(
    session ?? ""
  );
  const root = rootOf({ config, dir })?.root;
  const label = root?.label;
  // A label already names the root, so the scope keeps only what lies below it.
  let scope = scoped?.[1] ?? "";
  if (
    label &&
    root &&
    (scope === sanitize(root.name) || scope.startsWith(`${sanitize(root.name)}-`))
  )
    scope = scope.slice(sanitize(root.name).length + 1);
  if (scope) title = `${titleCase(scope)}: ${title}`;
  return label ? `${label}: ${title}` : title;
}

/**
 * What to call a folder's primary session: the harness's record first, since a rename lands there
 * immediately; then the roster, which survives the harness's cleanup; then the names it has had;
 * then the default. This keeps a name stable across a stop/start or a reboot.
 */
export function rememberedName({
  config,
  accounts,
  dir,
  session,
}: {
  config: Config;
  accounts: Accounts;
  dir: string;
  session?: string;
}) {
  return (
    config.harness.recordedName({ accounts, dir, prefix: PRIMARY_PREFIX }) ||
    rosterByDir({ file: config.rosterFile, dir })?.name ||
    readJsonl<{ dir: string; name: string }>(namesFile(config.rosterFile)).find((other) =>
      same({ first: other.dir, second: dir })
    )?.name ||
    defaultName({ config, dir, session })
  );
}

/**
 * Refresh the roster from what is live, so a rename made in the UI is captured, and a session
 * renamed with tmux by hand is found again by its folder.
 *
 * UPSERT ONLY — it must never remove a folder for having no live session. After a reboot nothing
 * is live, so a sync that pruned would erase the roster on the one occasion it exists to serve.
 * Removal is `stop`'s job alone.
 */
export function rosterSync({
  exec,
  config,
  accounts,
  registry,
}: {
  exec: Exec;
  config: Config;
  accounts: Accounts;
  registry: Registry;
}) {
  const live = listSessions({ exec, prefix: PRIMARY_PREFIX });
  for (const session of live) {
    const roster = readRoster(config.rosterFile);
    const at = sessionPath({ exec, target: session });
    const entry =
      roster.find((entry) => entry.session === session) ??
      (at
        ? roster.find(
            (entry) => same({ first: entry.dir, second: at }) && !live.includes(entry.session)
          )
        : undefined);
    const agent = registry.byPid(panePid({ exec, target: session }));
    // No name to be had — live but not registered yet, or the query failed. Leave the name
    // alone: falling back to the folder's would overwrite a remembered display name with it.
    if (!entry && (!agent?.name || !at || !isFolder({ config, dir: at }))) continue;
    rosterUpsert({
      file: config.rosterFile,
      entry: {
        dir: entry?.dir ?? at,
        session,
        name: agent?.name,
        // The account it actually runs on is remembered too, so a resume brings it back there.
        account: accounts.implicit ? undefined : agent?.account,
      },
    });
  }
  // A worktree session started before its repo was kept here, or by hand, is kept from now on.
  for (const session of listSessions({ exec, prefix: WORKTREE_PREFIX })) {
    const at = sessionPath({ exec, target: session });
    const repo = at && existsSync(at) ? repoOfWorktree({ exec, dir: at }) : undefined;
    if (repo && worktreesOf({ exec, repo }).length)
      rosterKeepForWorktrees({ file: config.rosterFile, dir: repo });
  }
}
