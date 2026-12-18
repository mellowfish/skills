/**
 * Finding a folder from what a caller typed for `--dir`: a path, a `<root>:<name>`, or a bare
 * name looked up on the roster and under the roots. Never a filesystem sweep, and never a guess:
 * a bare name that matches more than one folder is refused with the qualified forms to choose
 * from, since a wrong guess starts or stops the wrong session.
 */
import fs from "node:fs";
import path from "node:path";
import { type Config, PRIMARY_PREFIX, SessionsError } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import {
  allFolders,
  expandPath,
  foldersUnder,
  isDir,
  isFolder,
  readRoots,
  rootOf,
} from "./roots.ts";
import { type RosterEntry, readRoster, rosterByDir, rosterDirs } from "./roster.ts";
import { norm } from "./worktree-support.ts";

export interface Folder {
  dir: string;
  /** Its roster entry, when it has one. */
  entry?: RosterEntry;
}

/** What is read as a path rather than a name: `~`, `.`, `..` and anything under them, or `/…`. */
const PATHLIKE = /^(~|\.|\/)/;

/** A path shortened under the home directory, for messages. */
export const tilde = (cfg: Config, p: string) =>
  p === cfg.home ? "~" : p.startsWith(`${cfg.home}/`) ? `~/${p.slice(cfg.home.length + 1)}` : p;

function byPath(cfg: Config, typed: string, cwd: string): Folder {
  const dir = expandPath(cfg, typed, cwd);
  const entry = rosterByDir(cfg.rosterFile, dir);
  if (entry) return { dir, entry };
  if (!isDir(dir)) throw new SessionsError(`no folder at ${dir}`);
  if (!isFolder(cfg, dir))
    throw new SessionsError(
      `${dir} holds neither a .git nor a ${cfg.harness.marker}, so no session runs there`
    );
  return { dir };
}

/**
 * The folder a caller named. A roster entry is found by name or path even when its folder has gone, so a
 * session started there can still be stopped; a verb that launches checks the folder is there.
 */
export function resolveFolder(cfg: Config, typed: string, cwd = process.cwd()): Folder {
  if (!typed) throw new SessionsError("--dir needs a folder's name or path");
  if (PATHLIKE.test(typed)) return byPath(cfg, typed, cwd);
  const roots = readRoots(cfg);
  const colon = typed.indexOf(":");
  if (colon > 0) {
    const rootName = typed.slice(0, colon);
    const name = typed.slice(colon + 1);
    const root = roots.find((r) => r.name === rootName);
    if (!root)
      throw new SessionsError(
        `no root named '${rootName}' — ${roots.length ? `the roots are ${roots.map((r) => r.name).join(", ")}` : "none are registered (`sessions roots add <name> <path>`)"}`
      );
    // A path under the root names one folder, so it wins over a folder of that name deeper down:
    // `code:web` is ~/code/web even beside ~/code/acme/web, which is `code:acme/web`.
    const under = foldersUnder(cfg, root);
    const exact = under.filter((f) => f.rel === name);
    const hits = exact.length ? exact : under.filter((f) => path.basename(f.dir) === name);
    if (!hits.length)
      throw new SessionsError(
        `no folder '${name}' under ${root.name} (${tilde(cfg, root.path)}, ${root.depth === 1 ? "its direct children" : `${root.depth} levels down`}) holding a .git or a ${cfg.harness.marker}`
      );
    if (hits.length > 1)
      throw new SessionsError(
        `'${typed}' names ${hits.length} folders — pick one: ${hits.map((f) => `${root.name}:${f.rel}`).join(", ")}`
      );
    const dir = hits[0]!.dir;
    return { dir, entry: rosterByDir(cfg.rosterFile, dir) };
  }

  const roster = readRoster(cfg.rosterFile);
  const hits = new Map<string, { dir: string; form: string; entry?: RosterEntry }>();
  for (const e of roster)
    if (
      path.basename(e.dir) === typed ||
      e.session === typed ||
      e.session === `${PRIMARY_PREFIX}-${typed}`
    )
      hits.set(norm(e.dir), { dir: e.dir, form: tilde(cfg, e.dir), entry: e });
  for (const f of allFolders(cfg))
    if (f.rel === typed || path.basename(f.dir) === typed) {
      const k = norm(f.dir);
      const prev = hits.get(k);
      hits.set(k, { dir: prev?.dir ?? f.dir, form: `${f.root.name}:${f.rel}`, entry: prev?.entry });
    }
  if (!hits.size)
    throw new SessionsError(
      `no folder named '${typed}' on the roster or under ${roots.length ? `the roots (${roots.map((r) => r.name).join(", ")})` : "a root (none are registered — `sessions setup --root <name>=<path>` adds one)"} — give its path (--dir ./${typed} or --dir ~/…/${typed}), and once started it is found by name until it is stopped`
    );
  if (hits.size > 1)
    throw new SessionsError(
      `'${typed}' names ${hits.size} folders — pick one: ${[...hits.values()].map((h) => h.form).join(", ")}`
    );
  const hit = [...hits.values()][0]!;
  return { dir: hit.dir, entry: hit.entry };
}

/**
 * The shortest thing to type for `--dir` that finds this folder again: its bare name, else its
 * `<root>:<name>`, else its path.
 */
export function nameFor(cfg: Config, dir: string): string {
  const under = rootOf(cfg, dir);
  const forms = [path.basename(dir), ...(under ? [`${under.root.name}:${under.rel}`] : [])];
  for (const f of forms) {
    try {
      if (norm(resolveFolder(cfg, f, "/").dir) === norm(dir)) return f;
    } catch {
      // not this one
    }
  }
  return tilde(cfg, dir);
}

/** `--dir <name>`, for retry and move hints. */
export const dirFlag = (cfg: Config, dir: string) => {
  const n = nameFor(cfg, dir);
  return `--dir ${/^[A-Za-z0-9_.:/~-]+$/.test(n) ? n : `'${n.replace(/'/g, `'\\''`)}'`}`;
};

/**
 * The git main checkouts the tool knows of — on the roster or under a root — whose linked
 * worktrees are the worktree sessions' targets. `.git` a directory, not a worktree's link file.
 */
export function gitRepos(cfg: Config): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const dirs = [...rosterDirs(cfg.rosterFile), ...allFolders(cfg).map((f) => f.dir)];
  for (const d of dirs) {
    const k = norm(d);
    if (seen.has(k) || !isDir(path.join(d, ".git"))) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}

/** The branch checked out in a directory, `?` when it cannot be read, `-` with no git at all. */
export function branchAt(exec: Exec, dir: string | undefined): string {
  if (!dir || !fs.existsSync(dir)) return "?";
  if (!fs.existsSync(path.join(dir, ".git"))) return "-";
  return output(exec, "git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir })?.trim() || "?";
}
