import { basename, dirname } from "node:path";
import { samePath, tilde } from "../lib/paths.ts";
import { type Context, type Places } from "../machine/context.ts";
import { type Folder, dirFlag, resolveFolder } from "../machine/folders.ts";
import {
  PRIMARY_PREFIX,
  bareSession,
  isUsablePrimaryName,
  primarySession,
  sanitize,
} from "../machine/names.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { isFolder, rootOf } from "../machine/roots.ts";
import { hasSession, primarySessions, sessionPath } from "../machine/tmux.ts";
import { Result, ok, safeTry } from "../shared/result.ts";

export interface Target {
  dir: string;
  session: string;
}

/** A folder a stop or a restart names; with no session there is nothing to stop. */
export interface Named {
  dir: string;
  session?: string;
}

/** `ps-<root>-<name>`, or the parent folder's name where there is no root. */
export function scopedSession({ roots, dir }: Pick<Places, "roots"> & { dir: string }): string {
  const under = rootOf({ roots, dir });
  const [scope, name] = under
    ? [under.root.name, under.relativePath]
    : [basename(dirname(dir)), basename(dir)];
  return `${PRIMARY_PREFIX}-${sanitize(scope)}-${sanitize(name)}`;
}

export const sessionOf = ({ roster, dir }: Pick<Places, "roster"> & { dir: string }) =>
  roster.byDir(dir)?.session ?? bareSession(dir);

/** Another folder with this session name; its `dir` is absent when tmux will not say. */
function holderOf({
  context: { exec, roster },
  session,
  dir,
}: { context: Context } & Target): { dir?: string } | undefined {
  const entry = roster.bySession(session);
  if (entry && !samePath(entry.dir, dir)) return { dir: entry.dir };
  if (!hasSession({ exec, name: session })) return undefined;
  const at = sessionPath({ exec, target: session });
  return at && samePath(at, dir) ? undefined : { dir: at };
}

// Only its own session: the name it would be given may be another folder's, and be killed for it.
function resolveTarget({
  context,
  typed,
}: {
  context: Context;
  typed: string;
}): Result<Named, Refusal> {
  const { exec, roster } = context;
  return resolveFolder({ context, typed }).map(({ dir, entry }) => {
    if (entry) return { dir, session: entry.session };
    const session = bareSession(dir);
    const at = hasSession({ exec, name: session })
      ? sessionPath({ exec, target: session })
      : undefined;
    const isItsOwn = at && samePath(at, dir) && !roster.bySession(session);
    return isItsOwn ? { dir, session } : { dir };
  });
}

function requestedSession({
  context,
  folder: { dir, entry },
  requested,
}: {
  context: Context;
  folder: Folder;
  requested: string;
}): Result<string, Refusal> {
  const { config } = context;
  const session = primarySession(requested);
  if (!isUsablePrimaryName(session))
    return refuse({ reason: "SESSION_NAME_INVALID", verb: "start", typed: requested });
  if (entry && entry.session !== session)
    return refuse({
      reason: "ALREADY_NAMED",
      dir: tilde({ config, path: dir }),
      current: entry.session,
      wanted: session,
    });
  const holder = holderOf({ context, session, dir });
  if (!holder) return ok(session);
  const shown = holder.dir && tilde({ config, path: holder.dir });
  return refuse({ reason: "SESSION_NAME_TAKEN", session, holder: shown });
}

/** The person picks which of two folders keeps the short name, so a clash is refused. */
function firstSession({
  context,
  dir,
  claimed,
}: {
  context: Context;
  dir: string;
  claimed: Map<string, string>;
}): Result<string, Refusal> {
  const { config, roots } = context;
  const session = bareSession(dir);
  const claimant = claimed.get(session);
  const holder = claimant ? { dir: claimant } : holderOf({ context, session, dir });
  if (!holder) return ok(session);
  return refuse({
    reason: "SESSION_NAME_CLASH",
    session,
    holder: holder.dir && tilde({ config, path: holder.dir }),
    mine: scopedSession({ roots, dir }),
    theirs: holder.dir ? scopedSession({ roots, dir: holder.dir }) : `${session}-<other>`,
    flag: dirFlag({ context, dir }),
  });
}

function startTarget({
  context,
  typed,
  requested,
  claimed,
}: {
  context: Context;
  typed: string;
  requested?: string;
  claimed: Map<string, string>;
}): Result<Target, Refusal> {
  const { config } = context;
  return safeTry<Target, Refusal>(function* () {
    const folder = yield* resolveFolder({ context, typed });
    const { dir, entry } = folder;
    if (!isFolder({ config, dir }))
      return refuse({
        reason: "FOLDER_GONE",
        dir: tilde({ config, path: dir }),
        typed,
        marker: config.harness.marker,
      });
    const session =
      requested !== undefined
        ? yield* requestedSession({ context, folder, requested })
        : (entry?.session ?? (yield* firstSession({ context, dir, claimed })));
    claimed.set(session, dir);
    return ok({ dir, session });
  });
}

export function startTargets({
  context,
  typed,
  session: requested,
}: {
  context: Context;
  typed: string[];
  session?: string;
}): Result<Target[], Refusal> {
  if (requested !== undefined && typed.length !== 1)
    return refuse({ reason: "SESSION_NEEDS_ONE_DIR" });
  const claimed = new Map<string, string>();
  return safeTry<Target[], Refusal>(function* () {
    const targets: Target[] = [];
    for (const name of typed)
      targets.push(yield* startTarget({ context, typed: name, requested, claimed }));
    return ok(targets);
  });
}

/** A folder with no session goes through a first start's checks. */
export function restartTargets({
  context,
  typed,
}: {
  context: Context;
  typed: string[];
}): Result<Target[], Refusal> {
  const targetOf = (name: string): Result<Target, Refusal> =>
    resolveTarget({ context, typed: name }).andThen(({ dir, session }) =>
      session
        ? ok<Target, Refusal>({ dir, session })
        : startTarget({ context, typed: name, claimed: new Map() })
    );
  return Result.combine(typed.map(targetOf));
}

export function stopTargets({
  context,
  typed,
}: {
  context: Context;
  typed: string[];
}): Result<Named[], Refusal> {
  return Result.combine(typed.map((name) => resolveTarget({ context, typed: name })));
}

export function rosterTargets({ roster }: Context): Result<Target[], Refusal> {
  const entries = roster.primaries();
  return entries.length
    ? ok(entries.map(({ dir, session }) => ({ dir, session })))
    : refuse({ reason: "ROSTER_EMPTY", file: roster.file });
}

export const runningTargets = ({ exec, roster }: Context): Target[] =>
  primarySessions(exec).map((session) => ({
    session,
    dir: roster.bySession(session)?.dir ?? sessionPath({ exec, target: session }) ?? "",
  }));
