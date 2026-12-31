import { basename } from "node:path";
import { isMainCheckout } from "../lib/git.ts";
import { expandPath, isDir, resolvedPath, samePath, tilde, uniqueByPath } from "../lib/paths.ts";
import { type Result, ok } from "../shared/result.ts";
import { type Places } from "./context.ts";
import { PRIMARY_PREFIX } from "./names.ts";
import { type Refusal, refuse } from "./refusal.ts";
import { allFolders, foldersUnder, isFolder, rootOf } from "./roots.ts";
import { type RosterEntry } from "./roster.ts";

export interface Folder {
  dir: string;
  entry?: RosterEntry;
}

interface Typed {
  context: Places;
  typed: string;
}

type FoundFolder = Result<Folder, Refusal>;

const PATHLIKE = /^(~|\.|\/)/;

function byPath({ context: { config, cwd, roster }, typed }: Typed): FoundFolder {
  const dir = expandPath({ config, path: typed, cwd });
  const entry = roster.byDir(dir);
  if (entry) return ok({ dir, entry });
  if (!isDir(dir)) return refuse({ reason: "FOLDER_NOT_THERE", dir });
  return isFolder({ config, dir })
    ? ok({ dir })
    : refuse({ reason: "NOT_A_SESSION_FOLDER", dir, marker: config.harness.marker });
}

function underRoot({
  context: { config, roots, roster },
  typed,
  rootName,
  name,
}: Typed & { rootName: string; name: string }): FoundFolder {
  const root = roots.find((candidate) => candidate.name === rootName);
  if (!root)
    return refuse({ reason: "ROOT_UNKNOWN", name: rootName, known: roots.map(({ name }) => name) });
  const under = foldersUnder({ config, root });
  // `code:web` is ~/code/web even beside ~/code/acme/web, which is `code:acme/web`.
  const exact = under.filter((found) => found.relativePath === name);
  const hits = exact.length ? exact : under.filter((found) => basename(found.dir) === name);
  const [hit, ...others] = hits;
  if (!hit)
    return refuse({
      reason: "FOLDER_NOT_UNDER_ROOT",
      name,
      root: root.name,
      path: tilde({ config, path: root.path }),
      depth: root.depth,
      marker: config.harness.marker,
    });
  if (others.length) {
    const forms = hits.map((found) => `${root.name}:${found.relativePath}`);
    return refuse({ reason: "FOLDER_AMBIGUOUS", typed, forms });
  }
  return ok({ dir: hit.dir, entry: roster.byDir(hit.dir) });
}

function named({ context: { config, roots, roster }, typed }: Typed) {
  const hits = new Map<string, Folder & { form: string }>();
  for (const entry of roster.primaries())
    if (
      [basename(entry.dir), entry.session].includes(typed) ||
      entry.session === `${PRIMARY_PREFIX}-${typed}`
    )
      hits.set(resolvedPath(entry.dir), {
        dir: entry.dir,
        entry,
        form: tilde({ config, path: entry.dir }),
      });
  for (const found of allFolders({ config, roots }))
    if ([found.relativePath, basename(found.dir)].includes(typed)) {
      const key = resolvedPath(found.dir);
      const form = `${found.root.name}:${found.relativePath}`;
      hits.set(key, { dir: found.dir, ...hits.get(key), form });
    }
  return [...hits.values()];
}

function byName({ context, typed }: Typed): FoundFolder {
  const hits = named({ context, typed });
  const [hit, ...others] = hits;
  if (!hit)
    return refuse({
      reason: "FOLDER_UNKNOWN",
      typed,
      roots: context.roots.map((root) => root.name),
    });
  if (others.length)
    return refuse({ reason: "FOLDER_AMBIGUOUS", typed, forms: hits.map(({ form }) => form) });
  return ok({ dir: hit.dir, entry: hit.entry });
}

/** Never a guess: a wrong one starts or stops the wrong session. The folder itself may be gone. */
export function resolveFolder({ context, typed }: Typed): FoundFolder {
  if (!typed) return refuse({ reason: "DIR_EMPTY" });
  if (PATHLIKE.test(typed)) return byPath({ context, typed });
  const colon = typed.indexOf(":");
  if (colon <= 0) return byName({ context, typed });
  const [rootName, name] = [typed.slice(0, colon), typed.slice(colon + 1)];
  return underRoot({ context, typed, rootName, name });
}

/** The shortest thing to type for `--dir` that finds this folder again. */
export function nameFor({ context, dir }: { context: Places; dir: string }): string {
  const under = rootOf({ roots: context.roots, dir });
  const forms = [basename(dir), ...(under ? [`${under.root.name}:${under.relativePath}`] : [])];
  const findsIt = (typed: string) =>
    resolveFolder({ context: { ...context, cwd: "/" }, typed }).match(
      (found) => samePath(found.dir, dir),
      () => false
    );
  return forms.find(findsIt) ?? tilde({ config: context.config, path: dir });
}

export function dirFlag({ context, dir }: { context: Places; dir: string }): string {
  const name = nameFor({ context, dir });
  const plain = /^[A-Za-z0-9_.:/~-]+$/.test(name);
  return `--dir ${plain ? name : `'${name.replace(/'/g, `'\\''`)}'`}`;
}

/** The main checkouts on the roster or under a root. */
export function gitRepos({ config, roots, roster }: Places): string[] {
  const dirs = [...roster.dirs(), ...allFolders({ config, roots }).map((found) => found.dir)];
  return uniqueByPath({ items: dirs.filter(isMainCheckout), pathOf: (dir) => dir });
}
