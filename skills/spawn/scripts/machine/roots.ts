import { existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { isGit } from "../lib/git.ts";
import { expandPath, isDir, namesIn, readText } from "../lib/paths.ts";
import { writeFileAtomic } from "../lib/writeFile.ts";
import { Result, ok } from "../shared/result.ts";
import { type Config } from "./config.ts";
import { type Refusal, refuse } from "./refusal.ts";

export interface Root {
  name: string;
  path: string;
  /** How many levels down folders are looked for; 1 is the root's direct children. */
  depth: number;
  /** Goes before the display name of a folder under this root: `Wiki: Notes`. */
  label?: string;
}

const NAME = /^[A-Za-z0-9_-]+$/;
const DEPTH = /^[1-9]\d*$/;

function parseRoot({ line, at }: { line: string; at: string }): Result<Root, Refusal> {
  const [name, path, ...fields] = line.split("\t");
  if (!name || !path) return refuse({ reason: "ROOT_LINE_MALFORMED", at });
  const root: Root = { name, path, depth: 1 };
  // A field it does not know is left alone: a newer version may have written it.
  for (const field of fields) {
    const [, key, value = ""] = /^([^=]*)=(.*)$/.exec(field) ?? [];
    if (key === "depth" && DEPTH.test(value)) root.depth = Number(value);
    if (key === "label" && value) root.label = value;
  }
  return ok(root);
}

export function readRoots({ rootsFile }: Pick<Config, "rootsFile">): Result<Root[], Refusal> {
  const lines = (readText(rootsFile) ?? "").split("\n").map((line, index) => ({
    line,
    at: `${rootsFile}:${index + 1}`,
  }));
  return Result.combine(
    lines.filter(({ line }) => line.trim() !== "" && !line.startsWith("#")).map(parseRoot)
  );
}

const lineFor = ({ name, path, depth, label }: Root) =>
  [name, path, depth !== 1 && `depth=${depth}`, label && `label=${label}`]
    .filter(Boolean)
    .join("\t");

function writeRoots({ config, roots }: { config: Config; roots: Root[] }) {
  mkdirSync(dirname(config.rootsFile), { recursive: true });
  const sorted = [...roots].sort((first, second) => first.name.localeCompare(second.name));
  writeFileAtomic({
    file: config.rootsFile,
    content: sorted.map((root) => `${lineFor(root)}\n`).join(""),
  });
}

export interface NewRoot {
  name: string;
  path: string;
  depth?: string;
  label?: string;
}

function checkRoot({
  config,
  cwd,
  name,
  path: typed,
  depth = "1",
  label,
}: { config: Config; cwd: string } & NewRoot): Result<Root, Refusal> {
  if (!NAME.test(name)) return refuse({ reason: "ROOT_NAME_INVALID", name });
  const path = expandPath({ config, path: typed, cwd });
  if (!isDir(path)) return refuse({ reason: "ROOT_NOT_A_DIRECTORY", dir: path });
  if (!DEPTH.test(depth)) return refuse({ reason: "ROOT_DEPTH_INVALID", depth });
  if (label !== undefined && (label.trim() === "" || /[\t\n]/.test(label)))
    return refuse({ reason: "ROOT_LABEL_INVALID" });
  return ok({ name, path, depth: Number(depth), ...(label && { label }) });
}

export function addRoot({
  config,
  dry = false,
  ...options
}: { config: Config; cwd: string; dry?: boolean } & NewRoot): Result<
  { root: Root; replaced: boolean },
  Refusal
> {
  return checkRoot({ config, ...options }).andThen((root) =>
    readRoots(config).map((roots) => {
      const others = roots.filter((other) => other.name !== root.name);
      if (!dry) writeRoots({ config, roots: [...others, root] });
      return { root, replaced: others.length < roots.length };
    })
  );
}

export function removeRoot({
  config,
  name,
  dry,
}: {
  config: Config;
  name: string;
  dry: boolean;
}): Result<Root, Refusal> {
  return readRoots(config).andThen((roots): Result<Root, Refusal> => {
    const removed = roots.find((root) => root.name === name);
    if (!removed)
      return refuse({ reason: "ROOT_NOT_REGISTERED", name, known: roots.map((root) => root.name) });
    if (!dry) writeRoots({ config, roots: roots.filter((root) => root !== removed) });
    return ok(removed);
  });
}

/** Whether a session can run in `dir`. */
export const isFolder = ({
  config,
  dir,
}: {
  config: Pick<Config, "harness">;
  dir: string;
}): boolean => isDir(dir) && (isGit(dir) || existsSync(join(dir, config.harness.marker)));

export interface Found {
  dir: string;
  root: Root;
  /** Its path under the root: `org/api` below depth 1. */
  relativePath: string;
}

/** Skips dotted folders, and never looks inside a folder it found. */
export function foldersUnder({
  config,
  root,
}: {
  config: Pick<Config, "harness">;
  root: Root;
}): Found[] {
  const walk = ({ dir, depth }: { dir: string; depth: number }): Found[] =>
    namesIn(dir)
      .filter((name) => !name.startsWith("."))
      .map((name) => join(dir, name))
      .filter(isDir)
      .flatMap((path) => {
        if (isFolder({ config, dir: path }))
          return [{ dir: path, root, relativePath: relative(root.path, path) }];
        return depth < root.depth ? walk({ dir: path, depth: depth + 1 }) : [];
      });
  return walk({ dir: root.path, depth: 1 });
}

export const allFolders = ({
  config,
  roots,
}: {
  config: Pick<Config, "harness">;
  roots: Root[];
}): Found[] => roots.flatMap((root) => foldersUnder({ config, root }));

function pathUnder({ root, dir }: { root: Root; dir: string }): string | undefined {
  const path = relative(root.path, dir);
  if (!path || path.startsWith("..") || isAbsolute(path)) return undefined;
  const parts = path.split(sep);
  const reachable = parts.length <= root.depth && !parts.some((part) => part.startsWith("."));
  return reachable ? parts.join("/") : undefined;
}

/** The deepest root wins when roots nest. */
export function rootOf({
  roots,
  dir,
}: {
  roots: Root[];
  dir: string;
}): { root: Root; relativePath: string } | undefined {
  return roots
    .flatMap((root) => {
      const relativePath = pathUnder({ root, dir });
      return relativePath === undefined ? [] : [{ root, relativePath }];
    })
    .reduce<{ root: Root; relativePath: string } | undefined>(
      (best, found) => (!best || found.root.path.length > best.root.path.length ? found : best),
      undefined
    );
}
