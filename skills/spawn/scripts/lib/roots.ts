/**
 * Roots: named folders the tool searches for folders to run sessions in, kept in
 * `~/.config/sessions/roots`, one `name<TAB>path` line each, with optional `depth=N` and
 * `label=Text` fields after. Maintained by the `roots` verbs, so nobody edits the file by hand.
 *
 * Roots are optional: a folder given as a path always works, and once started it is on the
 * roster, so its name works from then on. There is no built-in default root.
 */
import { type Dirent, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Config, SessionsError } from "./config.ts";
import { writeFileAtomic } from "./writeFile.ts";

export interface Root {
  name: string;
  /** Absolute. */
  path: string;
  /** How many levels down folders are looked for; 1 is the root's direct children. */
  depth: number;
  /** Prefixes the display name a folder under this root starts with: `Wiki: Notes`. */
  label?: string;
}

/** A root's name appears in `<root>:<name>` and in a scoped tmux name, so it is kept plain. */
const NAME = /^[A-Za-z0-9_-]+$/;

function parse({
  file,
  line,
  lineNumber,
}: {
  file: string;
  line: string;
  lineNumber: number;
}): Root {
  const [name, dir, ...fields] = line.split("\t");
  if (!name || !dir)
    throw new SessionsError(
      `${file}:${lineNumber}: expected name<TAB>path — fix it with \`sessions roots remove\` and \`roots add\``
    );
  const root: Root = { name, path: dir, depth: 1 };
  for (const field of fields) {
    const equalsAt = field.indexOf("=");
    const key = field.slice(0, equalsAt);
    const value = field.slice(equalsAt + 1);
    if (key === "depth" && /^[1-9]\d*$/.test(value)) root.depth = Number(value);
    else if (key === "label" && value) root.label = value;
    // An unknown field is left alone: a newer version may have written it.
  }
  return root;
}

export function readRoots(config: Config): Root[] {
  let text: string;
  try {
    text = readFileSync(config.rootsFile, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .map((line, index) => [line, index + 1] as const)
    .filter(([line]) => line.trim() !== "" && !line.startsWith("#"))
    .map(([line, lineNumber]) => parse({ file: config.rootsFile, line, lineNumber }));
}

function writeRoots({ config, roots }: { config: Config; roots: Root[] }) {
  mkdirSync(dirname(config.rootsFile), { recursive: true });
  const line = (root: Root) =>
    [
      root.name,
      root.path,
      ...(root.depth !== 1 ? [`depth=${root.depth}`] : []),
      ...(root.label ? [`label=${root.label}`] : []),
    ].join("\t");
  writeFileAtomic({
    file: config.rootsFile,
    content: [...roots]
      .sort((first, second) => first.name.localeCompare(second.name))
      .map((root) => `${line(root)}\n`)
      .join(""),
  });
}

/** `~/x` and relative paths, made absolute. */
export function expandPath({
  config,
  path,
  cwd,
}: {
  config: Config;
  path: string;
  cwd: string;
}): string {
  if (path === "~") return config.home;
  if (path.startsWith("~/")) return join(config.home, path.slice(2));
  return resolve(cwd, path);
}

/** Add a root, or replace the one of that name. Returns whether one was replaced. A dry run checks
 * everything and writes nothing. */
export function addRoot({
  config,
  ...options
}: {
  config: Config;
  name: string;
  path: string;
  depth?: string;
  label?: string;
  cwd: string;
  dry?: boolean;
}): { root: Root; replaced?: Root } {
  if (!NAME.test(options.name))
    throw new SessionsError(
      `roots add: '${options.name}' is not a usable root name — letters, digits, - and _ only, since it is typed as <root>:<name>`
    );
  const dir = expandPath({ config, path: options.path, cwd: options.cwd });
  if (!isDir(dir)) throw new SessionsError(`roots add: ${dir} is not a directory`);
  let depth = 1;
  if (options.depth !== undefined) {
    if (!/^[1-9]\d*$/.test(options.depth))
      throw new SessionsError(
        `roots add: --depth takes a whole number from 1, not '${options.depth}'`
      );
    depth = Number(options.depth);
  }
  if (options.label !== undefined && (options.label.trim() === "" || /[\t\n]/.test(options.label)))
    throw new SessionsError("roots add: --label needs some text, and no tabs or newlines");
  const roots = readRoots(config);
  const replaced = roots.find((root) => root.name === options.name);
  const root: Root = {
    name: options.name,
    path: dir,
    depth,
    ...(options.label ? { label: options.label } : {}),
  };
  if (!options.dry)
    writeRoots({ config, roots: [...roots.filter((root) => root.name !== options.name), root] });
  return { root, replaced };
}

export function removeRoot({
  config,
  name,
  dry = false,
}: {
  config: Config;
  name: string;
  dry?: boolean;
}): Root {
  const roots = readRoots(config);
  const hit = roots.find((root) => root.name === name);
  if (!hit)
    throw new SessionsError(
      `roots remove: no root named '${name}' — ${roots.length ? `it has: ${roots.map((root) => root.name).join(", ")}` : "none are registered"}`
    );
  if (!dry) writeRoots({ config, roots: roots.filter((root) => root.name !== name) });
  return hit;
}

export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether a session can run in `dir`: it holds a `.git` (a repo, or a linked worktree) or the
 * harness's marker file.
 */
export function isFolder({ config, dir }: { config: Config; dir: string }): boolean {
  return (
    isDir(dir) && (existsSync(join(dir, ".git")) || existsSync(join(dir, config.harness.marker)))
  );
}

/** Whether `dir` is a git checkout: what the branch column and the worktree verbs need. */
export const isGit = (dir: string) => existsSync(join(dir, ".git"));

/** Undotted child directories in name order, following links. */
function subdirs(dir: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => !entry.name.startsWith("."))
    .filter(
      (entry) => entry.isDirectory() || (entry.isSymbolicLink() && isDir(join(dir, entry.name)))
    )
    .map((entry) => entry.name)
    .sort();
}

export interface Found {
  dir: string;
  root: Root;
  /** The folder's path under its root: its name there, `org/api` below depth 1. */
  relativePath: string;
}

/**
 * The folders under a root, by bounded walk to its depth. A folder is not searched inside, so a
 * monorepo's packages with their own marker file stay part of it, and dotted directories are
 * skipped, so a worktree inside a repo never shows up as a folder of its own.
 */
export function foldersUnder({ config, root }: { config: Config; root: Root }): Found[] {
  const out: Found[] = [];
  const walk = ({
    dir,
    relativePath,
    depth,
  }: {
    dir: string;
    relativePath: string;
    depth: number;
  }) => {
    for (const name of subdirs(dir)) {
      const path = join(dir, name);
      const childPath = relativePath ? `${relativePath}/${name}` : name;
      if (isFolder({ config, dir: path })) out.push({ dir: path, root, relativePath: childPath });
      else if (depth < root.depth) walk({ dir: path, relativePath: childPath, depth: depth + 1 });
    }
  };
  walk({ dir: root.path, relativePath: "", depth: 1 });
  return out;
}

/** Every folder under every root. */
export const allFolders = (config: Config) =>
  readRoots(config).flatMap((root) => foldersUnder({ config, root }));

/**
 * The root a folder sits under, within that root's depth, as `{root, relativePath}`; the deepest
 * root wins when roots nest.
 */
export function rootOf({
  config,
  dir,
}: {
  config: Config;
  dir: string;
}): { root: Root; relativePath: string } | undefined {
  let best: { root: Root; relativePath: string } | undefined;
  for (const root of readRoots(config)) {
    const relativePath = relative(root.path, dir);
    if (!relativePath || relativePath.startsWith("..") || isAbsolute(relativePath)) continue;
    const parts = relativePath.split(sep);
    if (parts.length > root.depth || parts.some((part) => part.startsWith("."))) continue;
    if (!best || root.path.length > best.root.path.length)
      best = { root, relativePath: parts.join("/") };
  }
  return best;
}
