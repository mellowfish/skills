import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { repoOfWorktree, worktreesOf } from "../lib/git.ts";
import { isDir, readText, samePath } from "../lib/paths.ts";
import { decodeJson, isOptional, isRecord, isString } from "../lib/shape.ts";
import { writeFileAtomic } from "../lib/writeFile.ts";
import { Result, ok, safeTry } from "../shared/result.ts";
import { type Context, type Places } from "./context.ts";
import { PRIMARY_PREFIX, sanitize } from "./names.ts";
import { type Refusal, describeRefusal } from "./refusal.ts";
import { isFolder, rootOf } from "./roots.ts";
import { panePid, primarySessions, sessionPath, worktreeSessions } from "./tmux.ts";

interface Line {
  dir: string;
  session?: string;
  /** False on a line kept only for a repo's worktrees. */
  primary?: unknown;
  name?: string;
  account?: string;
}

export interface RosterEntry extends Line {
  session: string;
}

export interface RosterChange {
  dir: string;
  session?: string;
  name?: string;
  account?: string;
}

const isText = isOptional(isString);

const isLine = (value: unknown): value is Line =>
  isRecord(value) &&
  isString(value.dir) &&
  isText(value.session) &&
  isText(value.name) &&
  isText(value.account);

const isPrimaryEntry = (line: Line): line is RosterEntry =>
  line.session !== undefined && line.primary !== false;

/** A line that cannot be read stops the run, since the next write would drop it. */
function readLines(file: string): Result<Line[], Refusal> {
  const lines = (readText(file) ?? "")
    .split("\n")
    .map((text, index) => ({ text, at: `${file}:${index + 1}` }))
    .filter(({ text }) => text.trim() !== "");
  return Result.combine(
    lines.map(({ text, at }) =>
      decodeJson({ text, is: isLine }).mapErr((): Refusal => ({
        reason: "ROSTER_LINE_MALFORMED",
        at,
      }))
    )
  );
}

/** Returns the lines in the order it wrote them. */
function writeLines({ file, lines }: { file: string; lines: Line[] }): Line[] {
  mkdirSync(dirname(file), { recursive: true });
  const sorted = [...lines].sort((first, second) => first.dir.localeCompare(second.dir));
  writeFileAtomic({ file, content: sorted.map((line) => `${JSON.stringify(line)}\n`).join("") });
  return sorted;
}

const lineFor = ({ lines, dir }: { lines: Line[]; dir: string }) =>
  lines.find((line) => samePath(line.dir, dir));
const linesBut = ({ lines, dir }: { lines: Line[]; dir: string }) =>
  lines.filter((line) => !samePath(line.dir, dir));

/** Kept apart from the roster, which forgets a folder's name when its session is stopped. */
const namesFile = (rosterFile: string) => join(dirname(rosterFile), "names.jsonl");

/** The folders meant to have a session; no other record of them survives a reboot. */
export class Roster {
  readonly file: string;
  private lines: Line[];
  private names: Line[];

  constructor({ file, lines, names }: { file: string; lines: Line[]; names: Line[] }) {
    this.file = file;
    this.lines = lines;
    this.names = names;
  }

  static open(file: string): Result<Roster, Refusal> {
    return safeTry<Roster, Refusal>(function* () {
      const lines = yield* readLines(file);
      const names = yield* readLines(namesFile(file));
      return ok(new Roster({ file, lines, names }));
    });
  }

  primaries(): RosterEntry[] {
    return this.lines.filter(isPrimaryEntry);
  }

  dirs(): string[] {
    return this.lines.map((line) => line.dir);
  }

  byDir(dir: string): RosterEntry | undefined {
    return this.primaries().find((entry) => samePath(entry.dir, dir));
  }

  bySession(session: string): RosterEntry | undefined {
    return this.primaries().find((entry) => entry.session === session);
  }

  nameOf(dir: string): string | undefined {
    return this.byDir(dir)?.name || lineFor({ lines: this.names, dir })?.name;
  }

  /** A field left out keeps what the entry had. */
  upsert({ dir, ...change }: RosterChange) {
    this.rewrite((lines) => {
      const found = lineFor({ lines, dir });
      const previous = found?.primary === false ? undefined : found;
      const session = change.session ?? previous?.session;
      if (!session) throw new Error(`roster: no session name for ${dir}`);
      const name = change.name || previous?.name;
      const account = change.account || previous?.account;
      if (name) this.rememberName({ dir, name });
      const next = {
        ...previous,
        dir,
        session,
        ...(name && { name }),
        ...(account && { account }),
      };
      return [...linesBut({ lines, dir }), next];
    });
  }

  /** So `resume --all` finds a repo's worktrees when no root reaches it. */
  keepForWorktrees(dir: string) {
    this.rewrite((lines) => {
      const kept = lineFor({ lines, dir });
      if (kept && (kept.primary === false || kept.session !== undefined)) return lines;
      return [...linesBut({ lines, dir }), { dir, primary: false }];
    });
  }

  forgetIfOnlyWorktrees(dir: string) {
    this.rewrite((lines) =>
      lineFor({ lines, dir })?.primary === false ? linesBut({ lines, dir }) : lines
    );
  }

  /** By folder, else by session; answers with the folder it forgot. */
  forgetPrimary({ dir, session }: { dir: string; session: string }): string | undefined {
    let forgotten: string | undefined;
    this.rewrite((lines) => {
      const primaries = lines.filter(isPrimaryEntry);
      const entry =
        primaries.find((line) => samePath(line.dir, dir)) ??
        primaries.find((line) => line.session === session);
      forgotten = entry?.dir;
      return entry ? linesBut({ lines, dir: entry.dir }) : lines;
    });
    return forgotten;
  }

  /** Leaves a folder with no primary entry alone. */
  setAccount({ dir, account }: { dir: string; account: string }) {
    this.rewrite((lines) => {
      const entry = lines.filter(isPrimaryEntry).find((line) => samePath(line.dir, dir));
      if (!entry || entry.account === account) return lines;
      return lines.map((line) => (line === entry ? { ...line, account } : line));
    });
  }

  rename({ from, to }: { from: string; to: string }) {
    this.rewrite((lines) =>
      lines.some((line) => line.session === from)
        ? lines.map((line) => (line.session === from ? { ...line, session: to } : line))
        : lines
    );
  }

  private rememberName({ dir, name }: { dir: string; name: string }) {
    const file = namesFile(this.file);
    const others = linesBut({ lines: this.reread(file), dir });
    this.names = writeLines({ file, lines: [...others, { dir, name }] });
  }

  /** Decide inside `change`: `this.lines` is as old as the run. The same lines back is no write. */
  private rewrite(change: (lines: Line[]) => Line[]) {
    const lines = this.reread(this.file);
    const changed = change(lines);
    this.lines = changed === lines ? lines : writeLines({ file: this.file, lines: changed });
  }

  /** Every write starts from the file, so what another run wrote meanwhile is kept. */
  private reread(file: string): Line[] {
    return readLines(file).match(
      (lines) => lines,
      (refusal) => {
        throw new Error(describeRefusal(refusal));
      }
    );
  }
}

/** `api-gateway` → "Api Gateway". */
export const titleCase = (text: string) =>
  text
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/** `code-acme` in `ps-code-acme-web`, less a labelled root's own name, which the label gives. */
function scopeOf({
  dir,
  session = "",
  labelledRoot,
}: {
  dir: string;
  session?: string;
  labelledRoot?: string;
}): string {
  const scope =
    new RegExp(`^${PRIMARY_PREFIX}-(.+)-${sanitize(basename(dir))}$`).exec(session)?.[1] ?? "";
  if (labelledRoot === undefined) return scope;
  const root = sanitize(labelledRoot);
  return scope === root || scope.startsWith(`${root}-`) ? scope.slice(root.length + 1) : scope;
}

export function defaultName({
  roots,
  dir,
  session,
}: Pick<Places, "roots"> & { dir: string; session?: string }): string {
  const root = rootOf({ roots, dir })?.root;
  const scope = scopeOf({ dir, session, labelledRoot: root?.label && root.name });
  const title = titleCase(basename(dir)) || basename(dir);
  return [root?.label, scope && titleCase(scope), title].filter(Boolean).join(": ");
}

/** The harness's record comes first, since a rename in the app lands there at once. */
export function rememberedName({
  context: { config, accounts, roster, roots },
  dir,
  session,
}: {
  context: Pick<Context, "accounts"> & Places;
  dir: string;
  session?: string;
}): string {
  return (
    config.harness.recordedName({ accounts, dir, prefix: PRIMARY_PREFIX }) ||
    roster.nameOf(dir) ||
    defaultName({ roots, dir, session })
  );
}

type Machine = Pick<Context, "exec" | "config" | "accounts" | "registry" | "roster">;

function syncPrimaries({ exec, config, accounts, registry, roster }: Machine) {
  const live = primarySessions(exec);
  for (const session of live) {
    const at = sessionPath({ exec, target: session });
    const renamedByHand = () =>
      roster
        .primaries()
        .find((entry) => at && samePath(entry.dir, at) && !live.includes(entry.session));
    const entry = roster.bySession(session) ?? renamedByHand();
    const agent = registry.byPid(panePid({ exec, target: session }));
    const isNew = agent?.name && at && isFolder({ config, dir: at });
    const dir = entry?.dir ?? (isNew ? at : undefined);
    if (dir === undefined) continue;
    const account = accounts.implicit ? undefined : agent?.account;
    roster.upsert({ dir, session, name: agent?.name, account });
  }
}

function syncWorktrees({ exec, roster }: Machine) {
  for (const session of worktreeSessions(exec)) {
    const at = sessionPath({ exec, target: session });
    const repo = at && isDir(at) ? repoOfWorktree({ exec, dir: at }) : undefined;
    if (repo && worktreesOf({ exec, repo }).length) roster.keepForWorktrees(repo);
  }
}

/** Never removes: after a reboot nothing is live, which is when the roster is needed. */
export function rosterSync(machine: Machine) {
  syncPrimaries(machine);
  syncWorktrees(machine);
}
