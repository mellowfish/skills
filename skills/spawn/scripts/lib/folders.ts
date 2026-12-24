/**
 * Finding a folder from what a caller typed for `--dir`: a path, a `<root>:<name>`, or a bare
 * name looked up on the roster and under the roots. Never a filesystem sweep, and never a guess:
 * a bare name that matches more than one folder is refused with the qualified forms to choose
 * from, since a wrong guess starts or stops the wrong session.
 */
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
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
import { resolvedPath } from "./worktreeSupport.ts";

export interface Folder {
  dir: string;
  /** Its roster entry, when it has one. */
  entry?: RosterEntry;
}

/** What is read as a path rather than a name: `~`, `.`, `..` and anything under them, or `/…`. */
const PATHLIKE = /^(~|\.|\/)/;

/** A path shortened under the home directory, for messages. */
export const tilde = ({ config, path }: { config: Config; path: string }) =>
  path === config.home
    ? "~"
    : path.startsWith(`${config.home}/`)
      ? `~/${path.slice(config.home.length + 1)}`
      : path;

function byPath({ config, typed, cwd }: { config: Config; typed: string; cwd: string }): Folder {
  const dir = expandPath({ config, path: typed, cwd });
  const entry = rosterByDir({ file: config.rosterFile, dir });
  if (entry) return { dir, entry };
  if (!isDir(dir)) throw new SessionsError(`no folder at ${dir}`);
  if (!isFolder({ config, dir }))
    throw new SessionsError(
      `${dir} holds neither a .git nor a ${config.harness.marker}, so no session runs there`
    );
  return { dir };
}

/**
 * The folder a caller named. A roster entry is found by name or path even when its folder has gone, so a
 * session started there can still be stopped; a verb that launches checks the folder is there.
 */
export function resolveFolder({
  config,
  typed,
  cwd = process.cwd(),
}: {
  config: Config;
  typed: string;
  cwd?: string;
}): Folder {
  if (!typed) throw new SessionsError("--dir needs a folder's name or path");
  if (PATHLIKE.test(typed)) return byPath({ config, typed, cwd });
  const roots = readRoots(config);
  const colon = typed.indexOf(":");
  if (colon > 0) {
    const rootName = typed.slice(0, colon);
    const name = typed.slice(colon + 1);
    const root = roots.find((root) => root.name === rootName);
    if (!root)
      throw new SessionsError(
        `no root named '${rootName}' — ${roots.length ? `the roots are ${roots.map((root) => root.name).join(", ")}` : "none are registered (`sessions roots add <name> <path>`)"}`
      );
    // A path under the root names one folder, so it wins over a folder of that name deeper down:
    // `code:web` is ~/code/web even beside ~/code/acme/web, which is `code:acme/web`.
    const under = foldersUnder({ config, root });
    const exact = under.filter((found) => found.relativePath === name);
    const hits = exact.length ? exact : under.filter((found) => basename(found.dir) === name);
    if (!hits.length)
      throw new SessionsError(
        `no folder '${name}' under ${root.name} (${tilde({ config, path: root.path })}, ${root.depth === 1 ? "its direct children" : `${root.depth} levels down`}) holding a .git or a ${config.harness.marker}`
      );
    if (hits.length > 1)
      throw new SessionsError(
        `'${typed}' names ${hits.length} folders — pick one: ${hits.map((found) => `${root.name}:${found.relativePath}`).join(", ")}`
      );
    const dir = hits[0]!.dir;
    return { dir, entry: rosterByDir({ file: config.rosterFile, dir }) };
  }

  const roster = readRoster(config.rosterFile);
  const hits = new Map<string, { dir: string; form: string; entry?: RosterEntry }>();
  for (const entry of roster)
    if (
      basename(entry.dir) === typed ||
      entry.session === typed ||
      entry.session === `${PRIMARY_PREFIX}-${typed}`
    )
      hits.set(resolvedPath(entry.dir), {
        dir: entry.dir,
        form: tilde({ config, path: entry.dir }),
        entry,
      });
  for (const found of allFolders(config))
    if (found.relativePath === typed || basename(found.dir) === typed) {
      const key = resolvedPath(found.dir);
      const previous = hits.get(key);
      hits.set(key, {
        dir: previous?.dir ?? found.dir,
        form: `${found.root.name}:${found.relativePath}`,
        entry: previous?.entry,
      });
    }
  if (!hits.size)
    throw new SessionsError(
      `no folder named '${typed}' on the roster or under ${roots.length ? `the roots (${roots.map((root) => root.name).join(", ")})` : "a root (none are registered — `sessions setup --root <name>=<path>` adds one)"} — give its path (--dir ./${typed} or --dir ~/…/${typed}), and once started it is found by name until it is stopped`
    );
  if (hits.size > 1)
    throw new SessionsError(
      `'${typed}' names ${hits.size} folders — pick one: ${[...hits.values()].map((hit) => hit.form).join(", ")}`
    );
  const hit = [...hits.values()][0]!;
  return { dir: hit.dir, entry: hit.entry };
}

/**
 * The shortest thing to type for `--dir` that finds this folder again: its bare name, else its
 * `<root>:<name>`, else its path.
 */
export function nameFor({ config, dir }: { config: Config; dir: string }): string {
  const under = rootOf({ config, dir });
  const forms = [basename(dir), ...(under ? [`${under.root.name}:${under.relativePath}`] : [])];
  for (const form of forms) {
    try {
      if (resolvedPath(resolveFolder({ config, typed: form, cwd: "/" }).dir) === resolvedPath(dir))
        return form;
    } catch {
      // not this one
    }
  }
  return tilde({ config, path: dir });
}

/** `--dir <name>`, for retry and move hints. */
export const dirFlag = ({ config, dir }: { config: Config; dir: string }) => {
  const name = nameFor({ config, dir });
  return `--dir ${/^[A-Za-z0-9_.:/~-]+$/.test(name) ? name : `'${name.replace(/'/g, `'\\''`)}'`}`;
};

/**
 * The git main checkouts the tool knows of — on the roster or under a root — whose linked
 * worktrees are the worktree sessions' targets. `.git` a directory, not a worktree's link file.
 */
export function gitRepos(config: Config): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const dirs = [...rosterDirs(config.rosterFile), ...allFolders(config).map((found) => found.dir)];
  for (const dir of dirs) {
    const key = resolvedPath(dir);
    if (seen.has(key) || !isDir(join(dir, ".git"))) continue;
    seen.add(key);
    out.push(dir);
  }
  return out;
}

/** The branch checked out in a directory, `?` when it cannot be read, `-` with no git at all. */
export function branchAt({ exec, dir }: { exec: Exec; dir: string | undefined }): string {
  if (!dir || !existsSync(dir)) return "?";
  if (!existsSync(join(dir, ".git"))) return "-";
  return (
    output({
      exec,
      command: "git",
      args: ["rev-parse", "--abbrev-ref", "HEAD"],
      cwd: dir,
    })?.trim() || "?"
  );
}
