/**
 * Roots: named folders the tool searches for folders to run sessions in, kept in
 * `~/.config/sessions/roots`, one `name<TAB>path` line each, with optional `depth=N` and
 * `label=Text` fields after. Maintained by the `roots` verbs, so nobody edits the file by hand.
 *
 * Roots are optional: a folder given as a path always works, and once started it is on the
 * roster, so its name works from then on. There is no built-in default root.
 */
import fs from "node:fs";
import path from "node:path";
import { type Config, SessionsError } from "./config.ts";
import { writeFileAtomic } from "./write-file.ts";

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

function parse(file: string, line: string, n: number): Root {
  const [name, dir, ...fields] = line.split("\t");
  if (!name || !dir)
    throw new SessionsError(
      `${file}:${n}: expected name<TAB>path — fix it with \`sessions roots remove\` and \`roots add\``
    );
  const root: Root = { name, path: dir, depth: 1 };
  for (const f of fields) {
    const eq = f.indexOf("=");
    const k = f.slice(0, eq);
    const v = f.slice(eq + 1);
    if (k === "depth" && /^[1-9]\d*$/.test(v)) root.depth = Number(v);
    else if (k === "label" && v) root.label = v;
    // An unknown field is left alone: a newer version may have written it.
  }
  return root;
}

export function readRoots(cfg: Config): Root[] {
  let text: string;
  try {
    text = fs.readFileSync(cfg.rootsFile, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .map((l, i) => [l, i + 1] as const)
    .filter(([l]) => l.trim() !== "" && !l.startsWith("#"))
    .map(([l, n]) => parse(cfg.rootsFile, l, n));
}

function writeRoots(cfg: Config, roots: Root[]) {
  fs.mkdirSync(path.dirname(cfg.rootsFile), { recursive: true });
  const line = (r: Root) =>
    [
      r.name,
      r.path,
      ...(r.depth !== 1 ? [`depth=${r.depth}`] : []),
      ...(r.label ? [`label=${r.label}`] : []),
    ].join("\t");
  writeFileAtomic(
    cfg.rootsFile,
    [...roots]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => `${line(r)}\n`)
      .join("")
  );
}

/** `~/x` and relative paths, made absolute. */
export function expandPath(cfg: Config, p: string, cwd: string): string {
  if (p === "~") return cfg.home;
  if (p.startsWith("~/")) return path.join(cfg.home, p.slice(2));
  return path.resolve(cwd, p);
}

/** Add a root, or replace the one of that name. Returns whether one was replaced. A dry run checks
 * everything and writes nothing. */
export function addRoot(
  cfg: Config,
  o: { name: string; path: string; depth?: string; label?: string; cwd: string; dry?: boolean }
): { root: Root; replaced?: Root } {
  if (!NAME.test(o.name))
    throw new SessionsError(
      `roots add: '${o.name}' is not a usable root name — letters, digits, - and _ only, since it is typed as <root>:<name>`
    );
  const dir = expandPath(cfg, o.path, o.cwd);
  if (!isDir(dir)) throw new SessionsError(`roots add: ${dir} is not a directory`);
  let depth = 1;
  if (o.depth !== undefined) {
    if (!/^[1-9]\d*$/.test(o.depth))
      throw new SessionsError(`roots add: --depth takes a whole number from 1, not '${o.depth}'`);
    depth = Number(o.depth);
  }
  if (o.label !== undefined && (o.label.trim() === "" || /[\t\n]/.test(o.label)))
    throw new SessionsError("roots add: --label needs some text, and no tabs or newlines");
  const roots = readRoots(cfg);
  const replaced = roots.find((r) => r.name === o.name);
  const root: Root = { name: o.name, path: dir, depth, ...(o.label ? { label: o.label } : {}) };
  if (!o.dry) writeRoots(cfg, [...roots.filter((r) => r.name !== o.name), root]);
  return { root, replaced };
}

export function removeRoot(cfg: Config, name: string, dry = false): Root {
  const roots = readRoots(cfg);
  const hit = roots.find((r) => r.name === name);
  if (!hit)
    throw new SessionsError(
      `roots remove: no root named '${name}' — ${roots.length ? `it has: ${roots.map((r) => r.name).join(", ")}` : "none are registered"}`
    );
  if (!dry)
    writeRoots(
      cfg,
      roots.filter((r) => r.name !== name)
    );
  return hit;
}

export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether a session can run in `dir`: it holds a `.git` (a repo, or a linked worktree) or the
 * harness's marker file.
 */
export function isFolder(cfg: Config, dir: string): boolean {
  return (
    isDir(dir) &&
    (fs.existsSync(path.join(dir, ".git")) || fs.existsSync(path.join(dir, cfg.harness.marker)))
  );
}

/** Whether `dir` is a git checkout: what the branch column and the worktree verbs need. */
export const isGit = (dir: string) => fs.existsSync(path.join(dir, ".git"));

/** Undotted child directories in name order, following links. */
function subdirs(dir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => !e.name.startsWith("."))
    .filter((e) => e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(dir, e.name))))
    .map((e) => e.name)
    .sort();
}

export interface Found {
  dir: string;
  root: Root;
  /** The folder's path under its root: its name there, `org/api` below depth 1. */
  rel: string;
}

/**
 * The folders under a root, by bounded walk to its depth. A folder is not searched inside, so a
 * monorepo's packages with their own marker file stay part of it, and dotted directories are
 * skipped, so a worktree inside a repo never shows up as a folder of its own.
 */
export function foldersUnder(cfg: Config, root: Root): Found[] {
  const out: Found[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    for (const c of subdirs(dir)) {
      const p = path.join(dir, c);
      const r = rel ? `${rel}/${c}` : c;
      if (isFolder(cfg, p)) out.push({ dir: p, root, rel: r });
      else if (depth < root.depth) walk(p, r, depth + 1);
    }
  };
  walk(root.path, "", 1);
  return out;
}

/** Every folder under every root. */
export const allFolders = (cfg: Config) => readRoots(cfg).flatMap((r) => foldersUnder(cfg, r));

/**
 * The root a folder sits under, within that root's depth, as `{root, rel}`; the deepest root wins
 * when roots nest.
 */
export function rootOf(cfg: Config, dir: string): { root: Root; rel: string } | undefined {
  let best: { root: Root; rel: string } | undefined;
  for (const root of readRoots(cfg)) {
    const rel = path.relative(root.path, dir);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    const parts = rel.split(path.sep);
    if (parts.length > root.depth || parts.some((p) => p.startsWith("."))) continue;
    if (!best || root.path.length > best.root.path.length) best = { root, rel: parts.join("/") };
  }
  return best;
}
