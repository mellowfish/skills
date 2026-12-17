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
import fs from "node:fs";
import path from "node:path";
import type { Accounts } from "./accounts.ts";
import { type Config, PRIMARY_PREFIX, SessionsError, WORKTREE_PREFIX, sanitize } from "./config.ts";
import type { Exec } from "./exec.ts";
import type { Registry } from "./registry.ts";
import { isFolder, rootOf } from "./roots.ts";
import { listSessions, panePid, sessionPath } from "./tmux.ts";
import { norm, repoOfWorktree, worktreesOf } from "./worktree-support.ts";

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
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: T[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      v = undefined;
    }
    // A line that cannot be read would be dropped by the next write, so it stops the run instead.
    if (!v || typeof v !== "object" || typeof (v as T).dir !== "string")
      throw new SessionsError(`${file}:${i + 1} is not a roster line — fix or delete that line`);
    out.push(v as T);
  });
  return out;
}

/** Rewrites the file whole, via a temp file and a rename, so no reader sees it half-written. */
function writeJsonl(file: string, recs: { dir: string; [k: string]: unknown }[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sorted = [...recs].sort((a, b) => a.dir.localeCompare(b.dir));
  const tmp = `${file}.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, sorted.map((r) => `${JSON.stringify(r)}\n`).join(""));
  fs.renameSync(tmp, file);
}

const same = (a: string, b: string) => norm(a) === norm(b);

/** Every line, worktree-only ones included; every write starts from this, so none is dropped. */
const readLines = (file: string) =>
  readJsonl<{ dir: string; session?: string; primary?: false }>(file);

/** The folders meant to have a primary session. */
export function readRoster(file: string): RosterEntry[] {
  return readJsonl<RosterEntry>(file).filter(
    (e) => typeof e.session === "string" && e.primary !== false
  );
}

/** Every folder on the roster, a repo kept only for its worktrees included. */
export const rosterDirs = (file: string) => readLines(file).map((e) => e.dir);

/** Whether a folder has a line kept only for its worktrees. */
export const rosterKeepsOnlyWorktrees = (file: string, dir: string) =>
  readLines(file).some((e) => same(e.dir, dir) && e.primary === false);

/**
 * Keep a repo on the roster for its worktrees, without a primary session. A folder that already
 * has a primary entry keeps it as it is, and one already kept is left alone.
 */
export function rosterKeepForWorktrees(file: string, dir: string) {
  const all = readLines(file);
  const prev = all.find((x) => same(x.dir, dir));
  if (prev && (prev.primary === false || typeof prev.session === "string")) return;
  writeJsonl(file, [...all, { dir, primary: false as const }]);
}

export const rosterByDir = (file: string, dir: string) =>
  readRoster(file).find((e) => same(e.dir, dir));

export const rosterBySession = (file: string, session: string) =>
  readRoster(file).find((e) => e.session === session);

/**
 * Add or replace a folder's entry. A field left undefined keeps what the entry already had, which
 * lets a rename be captured without forgetting the account, and a map-less run write none.
 */
export function rosterUpsert(
  file: string,
  e: { dir: string; session?: string; name?: string; account?: string }
) {
  const all = readLines(file);
  const found = all.find((x) => same(x.dir, e.dir));
  // A line kept only for worktrees becomes a primary entry: nothing of it carries over.
  const prev = found?.primary === false ? undefined : (found as RosterEntry | undefined);
  const session = e.session ?? prev?.session;
  if (!session) throw new Error(`roster: no session name for ${e.dir}`);
  const name = e.name || prev?.name;
  const account = e.account || prev?.account;
  const next: RosterEntry = {
    ...prev,
    dir: e.dir,
    session,
    ...(name ? { name } : {}),
    ...(account ? { account } : {}),
  };
  writeJsonl(file, [...all.filter((x) => !same(x.dir, e.dir)), next]);
  if (name) {
    const names = namesFile(file);
    writeJsonl(names, [
      ...readJsonl<{ dir: string; name: string }>(names).filter((x) => !same(x.dir, e.dir)),
      { dir: e.dir, name },
    ]);
  }
}

/**
 * Every display name a folder's session has had, beside the roster and never pruned. The roster
 * cannot hold it: `stop` takes a folder off the roster, and the harness may drop a session's
 * record when its process exits, so after a stop nothing else remembers that `web-app` was
 * "API: General (CLI)", which a stop and resume once lost.
 */
export const namesFile = (rosterFile: string) => path.join(path.dirname(rosterFile), "names.jsonl");

/** Take a folder off the roster, whichever kind of line it has. */
export function rosterForget(file: string, dir: string) {
  writeJsonl(
    file,
    readLines(file).filter((x) => !same(x.dir, dir))
  );
}

/** Rename a session on the roster, if it is there. */
export function rosterRename(file: string, from: string, to: string) {
  const all = readLines(file);
  if (!all.some((e) => e.session === from)) return;
  writeJsonl(
    file,
    all.map((e) => (e.session === from ? { ...e, session: to } : e))
  );
}

/** `api-gateway` → "Api Gateway". */
export const titleCase = (s: string) =>
  s
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");

/**
 * The name a folder's first start takes: its name in title case, prefixed by its root's label
 * when it has one. A session scoped apart from another folder of the same name
 * (`ps-code-acme-web`) carries its scope too, as `Code Acme: Web`, so the two differ where Remote
 * Control lists them and not only in tmux; under a labelled root the label stands for the root. Only a fallback — a name set in the app wins from then on.
 */
export function defaultName(cfg: Config, dir: string, session?: string): string {
  let title = titleCase(path.basename(dir)) || path.basename(dir);
  const scoped = new RegExp(`^${PRIMARY_PREFIX}-(.+)-${sanitize(path.basename(dir))}$`).exec(
    session ?? ""
  );
  const root = rootOf(cfg, dir)?.root;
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
export function rememberedName(cfg: Config, accts: Accounts, dir: string, session?: string) {
  return (
    cfg.harness.recordedName(accts, dir, PRIMARY_PREFIX) ||
    rosterByDir(cfg.rosterFile, dir)?.name ||
    readJsonl<{ dir: string; name: string }>(namesFile(cfg.rosterFile)).find((x) =>
      same(x.dir, dir)
    )?.name ||
    defaultName(cfg, dir, session)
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
export function rosterSync(exec: Exec, cfg: Config, accts: Accounts, reg: Registry) {
  const live = listSessions(exec, PRIMARY_PREFIX);
  for (const s of live) {
    const roster = readRoster(cfg.rosterFile);
    const at = sessionPath(exec, s);
    const entry =
      roster.find((e) => e.session === s) ??
      (at ? roster.find((e) => same(e.dir, at) && !live.includes(e.session)) : undefined);
    const agent = reg.byPid(panePid(exec, s));
    // No name to be had — live but not registered yet, or the query failed. Leave the name
    // alone: falling back to the folder's would overwrite a remembered display name with it.
    if (!entry && (!agent?.name || !at || !isFolder(cfg, at))) continue;
    rosterUpsert(cfg.rosterFile, {
      dir: entry?.dir ?? at,
      session: s,
      name: agent?.name,
      // The account it actually runs on is remembered too, so a resume brings it back there.
      account: accts.implicit ? undefined : agent?.account,
    });
  }
  // A worktree session started before its repo was kept here, or by hand, is kept from now on.
  for (const s of listSessions(exec, WORKTREE_PREFIX)) {
    const at = sessionPath(exec, s);
    const repo = at && fs.existsSync(at) ? repoOfWorktree(exec, at) : undefined;
    if (repo && worktreesOf(exec, repo).length) rosterKeepForWorktrees(cfg.rosterFile, repo);
  }
}
