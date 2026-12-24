/**
 * Primary sessions: one detached, remotely reachable agent session per folder — a repo's main
 * checkout, or any folder holding the harness's marker — in a tmux session named `ps-<name>`.
 * Nothing here touches git state.
 *
 * Why tmux rather than a desktop app's pane: a desktop auto-update kills every pane's session
 * process, and panes do not exist at all until the machine is unlocked. A tmux session is a plain
 * process with a network connection to Remote Control, so neither applies.
 *
 * One session per folder, keyed by the tmux session name the roster records for it, so `start` is
 * idempotent: it reports an existing session rather than starting a second.
 */
import { basename, dirname, join } from "node:path";
import { type Accounts, accountEnv, envWords, resolveAccount } from "./accounts.ts";
import { type Config, OUR_PREFIXES, PRIMARY_PREFIX, SessionsError, sanitize } from "./config.ts";
import type { Exec } from "./exec.ts";
import { branchAt, dirFlag, nameFor, resolveFolder, tilde } from "./folders.ts";
import { type Registry, statusDetail, versionColumn } from "./registry.ts";
import {
  type Launch,
  type Outcome,
  type Planned,
  done,
  failed,
  info,
  launched,
  left,
  moveNote,
  paren,
  refused,
  shQuote,
  tmuxWhy,
} from "./report.ts";
import { allFolders, isDir, isFolder, isGit, rootOf } from "./roots.ts";
import {
  readRoster,
  rememberedName,
  rosterByDir,
  rosterBySession,
  rosterForget,
  rosterKeepForWorktrees,
  rosterRename,
  rosterUpsert,
} from "./roster.ts";
import { hasSession, listSessions, ownSessionOf, panePid, sessionPath } from "./tmux.ts";
import { resolvedPath, worktreesOf } from "./worktreeSupport.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** Everything a verb needs, read once per run. */
export interface Context {
  exec: Exec;
  config: Config;
  accounts: Accounts;
  registry: Registry;
  io: Io;
  /** Sessions launched this run, less any the survival check found gone (`report.ts`). */
  launched?: Launch[];
}

export { sanitize, shQuote };

export interface Target {
  dir: string;
  /** Its tmux session, `ps-…`: the roster's record, or what a first start names it. */
  session: string;
}

const same = ({ first, second }: { first: string; second: string }) =>
  resolvedPath(first) === resolvedPath(second);

/** A session name as typed, with or without its `ps-` prefix, as the full name. */
export const primarySession = (typed: string) =>
  typed.startsWith(`${PRIMARY_PREFIX}-`) ? typed : `${PRIMARY_PREFIX}-${typed}`;

/** The name a folder's session takes on a first start: `ps-<name>`, short, as tmux shows it. */
export const bareSession = (dir: string) => `${PRIMARY_PREFIX}-${sanitize(basename(dir))}`;

/**
 * The name that tells a folder apart from another of the same name: `ps-<root>-<name>`, or for a
 * folder under no root, its parent folder's name in place of the root's.
 */
export function scopedSession({ config, dir }: { config: Config; dir: string }): string {
  const under = rootOf({ config, dir });
  const scope = under ? under.root.name : basename(dirname(dir));
  return `${PRIMARY_PREFIX}-${sanitize(scope)}-${sanitize(under ? under.relativePath : basename(dir))}`;
}

/** The folder's session, whatever the roster says or a first start would name it. */
export const sessionOf = ({ config, dir }: { config: Config; dir: string }) =>
  rosterByDir({ file: config.rosterFile, dir })?.session ?? bareSession(dir);

/**
 * Another folder that already holds this session name — on the roster, or live in tmux somewhere
 * else — as its directory, or "" when a live session's directory cannot be read.
 */
function holderOf({
  context,
  session,
  dir,
}: {
  context: Context;
  session: string;
  dir: string;
}): string | undefined {
  const entry = rosterBySession({ file: context.config.rosterFile, session });
  if (entry && !same({ first: entry.dir, second: dir })) return entry.dir;
  if (hasSession({ exec: context.exec, name: session })) {
    const at = sessionPath({ exec: context.exec, target: session });
    if (!at || !same({ first: at, second: dir })) return at || "";
  }
  return undefined;
}

/**
 * Whether this folder's session is running: live, and this folder's rather than another's of the
 * same name, as a folder never started shares its would-be name with one that was.
 */
function holdsSession({
  context,
  session,
  dir,
}: {
  context: Context;
  session: string;
  dir: string;
}): boolean {
  if (!hasSession({ exec: context.exec, name: session })) return false;
  const entry = rosterBySession({ file: context.config.rosterFile, session });
  if (entry) return same({ first: entry.dir, second: dir });
  const at = sessionPath({ exec: context.exec, target: session });
  return !at || !dir || same({ first: at, second: dir });
}

/** A folder a stop or a restart names, with its session when it has one. */
export interface Named {
  dir: string;
  /** Absent for a folder with no session of its own: nothing to stop, and a restart is a start. */
  session?: string;
}

/**
 * What a caller typed for `--dir`, as the folder a stop or a restart acts on, with the session that
 * is this folder's: the one the roster records, else a live one of its bare name that no roster
 * entry claims and that tmux places in exactly this folder. Never a name merely derived for a
 * folder that was not started — that name may be another folder's session, and a kill must not
 * land there. A name that matches several folders is refused by `resolveFolder`, never guessed.
 */
export function resolveTarget({
  context,
  typed,
  cwd,
}: {
  context: Context;
  typed: string;
  cwd?: string;
}): Named {
  const folder = resolveFolder({ config: context.config, typed, cwd });
  if (folder.entry) return { dir: folder.dir, session: folder.entry.session };
  const bare = bareSession(folder.dir);
  const at = hasSession({ exec: context.exec, name: bare })
    ? sessionPath({ exec: context.exec, target: bare })
    : "";
  const live =
    at &&
    same({ first: at, second: folder.dir }) &&
    !rosterBySession({ file: context.config.rosterFile, session: bare });
  return live ? { dir: folder.dir, session: bare } : { dir: folder.dir };
}

/**
 * The targets a restart names: a folder with a session restarts it, and one without goes through
 * a first start's checks, its name clash refusal included.
 */
export function restartTargets({
  context,
  typed,
  cwd,
}: {
  context: Context;
  typed: string[];
  cwd?: string;
}): Target[] {
  return typed.map((name) => {
    const target = resolveTarget({ context, typed: name, cwd });
    return target.session
      ? { dir: target.dir, session: target.session }
      : startTargets({ context, typed: [name], cwd })[0]!;
  });
}

/**
 * The targets a start names, each checked before anything starts: the folder is there, and its
 * session name is its own. A first start takes the bare name, unless another folder holds it;
 * then it is refused with both ways out, since which of the two is more primary is the person's
 * call, not the tool's. `--session` names a first start's session outright.
 */
export function startTargets({
  context,
  typed,
  ...options
}: {
  context: Context;
  typed: string[];
  session?: string;
  cwd?: string;
}): Target[] {
  const { config } = context;
  if (options.session !== undefined && typed.length !== 1)
    throw new SessionsError("start: --session names one folder's session — give one --dir");
  const claimed = new Map<string, string>();
  return typed.map((name) => {
    const folder = resolveFolder({ config, typed: name, cwd: options.cwd });
    if (!isFolder({ config, dir: folder.dir }))
      throw new SessionsError(
        `${tilde({ config, path: folder.dir })} is gone or holds neither a .git nor a ${config.harness.marker} — \`sessions stop --dir ${name}\` takes it off the roster`
      );
    let session: string;
    if (options.session !== undefined) {
      session = primarySession(options.session);
      const bare = session.slice(PRIMARY_PREFIX.length + 1);
      if (!bare || sanitize(bare) !== bare)
        throw new SessionsError(
          `start: '${options.session}' is not a usable session name — letters, digits, - and _ after ${PRIMARY_PREFIX}-`
        );
      if (folder.entry && folder.entry.session !== session)
        throw new SessionsError(
          `start: ${tilde({ config, path: folder.dir })} is already ${folder.entry.session} — \`sessions rename ${folder.entry.session} ${session}\` renames it`
        );
      const holder = holderOf({ context, session, dir: folder.dir });
      if (holder !== undefined)
        throw new SessionsError(
          `start: ${session} is already taken${holder ? ` by ${tilde({ config, path: holder })}` : ""} — pick another --session`
        );
    } else if (folder.entry) {
      session = folder.entry.session;
    } else {
      session = bareSession(folder.dir);
      const other = claimed.get(session);
      const holder = other ?? holderOf({ context, session, dir: folder.dir });
      if (holder !== undefined) {
        const mine = scopedSession({ config, dir: folder.dir });
        const flag = dirFlag({ config, dir: folder.dir });
        const theirs = holder ? scopedSession({ config, dir: holder }) : `${session}-<other>`;
        throw new SessionsError(
          [
            `start: ${session} is already the session for ${holder ? tilde({ config, path: holder }) : "a folder whose path tmux would not give"} — tell the two apart one of two ways:`,
            `  scope both:     sessions rename ${session} ${theirs}, then sessions start ${flag} --session ${mine}`,
            `  scope this one: sessions start ${flag} --session ${mine}`,
          ].join("\n")
        );
      }
    }
    claimed.set(session, folder.dir);
    return { dir: folder.dir, session };
  });
}

/**
 * What a stop names. A folder moved or deleted since its session started is still found by name,
 * since `resolveFolder` matches roster entries by folder and session name whether or not the
 * folder is there; a live session the roster does not know is reached with `--all`.
 */
export function stopTargets({
  context,
  typed,
  cwd,
}: {
  context: Context;
  typed: string[];
  cwd?: string;
}): Named[] {
  return typed.map((name) => resolveTarget({ context, typed: name, cwd }));
}

// ── list ────────────────────────────────────────────────────────────────────

export interface ListRow {
  kind: "primary" | "worktree";
  /** What `--dir` takes to name the folder: the primary's, or for a worktree its repo's. */
  folder: string;
  /** The folder itself on a primary row; on a worktree's, the repo's main checkout. */
  repoDir: string;
  /** The worktree's label, or null on a primary row. */
  worktree: string | null;
  /** The tmux session of ours here (`ps-` or `wts-`), or what a start would name it when down. */
  session: string;
  /** Where the checkout is: the primary's directory, or the worktree's path. */
  dir: string;
  /**
   * up: our own session for this checkout; held: one of our sessions started elsewhere that has
   * moved in, such as a primary that entered its worktree; pane: a session we did not start;
   * down: nothing in the checkout.
   */
  state: "up" | "held" | "pane" | "down";
  /** A primary row: whether the folder is on the roster, meant to have a session. */
  onRoster?: boolean;
  /** A primary row `list` added only to hold a repo's worktrees, no primary being listed for it. */
  forWorktrees?: boolean;
  pid: string;
  /** The account it runs on, or — with `accountChosen` — the one a start would choose. */
  account: string;
  accountChosen: boolean;
  /** Set when the account a start would choose is not in the map. */
  accountError?: string;
  /** Remote-access state (`RemoteState`); `-` when nothing runs or the harness has none. */
  remote: string;
  version: string;
  versionStale: boolean;
  status: string;
  waitingFor: string;
  cleared: boolean;
  /** `-` for a folder that is not a git checkout. */
  branch: string;
  /** The display name of a session started elsewhere. */
  otherName?: string;
  /** `held` rows: the session of ours (`ps-…` or `wts-…`) holding this checkout. */
  heldBy?: string;
  /** An `up` row whose session has moved into a worktree: that worktree's label. */
  enteredWorktree?: string;
  /** Sessions in the checkout beyond the one this row describes. */
  othersInCheckout: number;
  /** Worktree rows only: a detached HEAD, and whether the `.git` link is gone (residue). */
  detached?: boolean;
  residue?: boolean;
}

/**
 * The primary rows: every folder on the roster, then every live `ps-` session not on it, then any
 * folder a session this tool did not start is running in (a Desktop pane), then — with
 * `available` — every folder under the roots that has none of those.
 */
export function listRows({
  context,
  available,
}: {
  context: Context;
  available: boolean;
}): ListRow[] {
  const { exec, config, registry } = context;
  const targets: Target[] = readRoster(config.rosterFile).map((entry) => ({
    dir: entry.dir,
    session: entry.session,
  }));
  const has = (dir: string) => targets.some((target) => same({ first: target.dir, second: dir }));
  for (const session of listSessions({ exec, prefix: PRIMARY_PREFIX }).sort())
    if (!targets.some((target) => target.session === session)) {
      const dir = sessionPath({ exec, target: session });
      if (!dir || !has(dir)) targets.push({ dir, session });
    }
  // A linked worktree's `.git` is a file: its strays are the worktree rows' business.
  for (const cwd of [...new Set(registry.agents.map((agent) => agent.cwd ?? ""))].sort())
    if (
      cwd &&
      isFolder({ config, dir: cwd }) &&
      isDir(join(cwd, ".git")) === isGit(cwd) &&
      !has(cwd)
    )
      targets.push({ dir: cwd, session: bareSession(cwd) });
  if (available)
    for (const found of allFolders(config))
      if (!has(found.dir)) targets.push({ dir: found.dir, session: bareSession(found.dir) });
  const installed = config.harness.installedVersion(exec);
  return targets.map((target) => primaryRow({ context, target, installed }));
}

/** One primary folder's row: what runs in it, on which account and build. */
export function primaryRow({
  context,
  target,
  installed,
}: {
  context: Context;
  target: Target;
  installed: string;
}): ListRow {
  const { dir, session } = target;
  const { exec, config, accounts, registry } = context;
  const entry = rosterByDir({ file: config.rosterFile, dir });
  const row: ListRow = {
    kind: "primary",
    folder: dir ? nameFor({ config, dir }) : "?",
    repoDir: dir,
    worktree: null,
    session,
    dir,
    state: "down",
    onRoster: !!entry,
    pid: "",
    account: "",
    accountChosen: false,
    remote: "-",
    version: "-",
    versionStale: false,
    status: "-",
    waitingFor: "",
    cleared: false,
    branch: branchAt({ exec, dir }),
    othersInCheckout: 0,
  };
  let pid = "";
  let tmuxSession: string | undefined;
  if (holdsSession({ context, session, dir })) {
    row.state = "up";
    pid = panePid({ exec, target: session });
    tmuxSession = session;
  } else if (dir) {
    // No session of ours, but a Desktop pane (or a shell started by hand) may be here.
    const other = registry.inCwd({ dir })[0];
    if (other) {
      pid = String(other.pid);
      row.otherName = other.name ?? "-";
      // One of our own sessions that moved here from another checkout is not a stranger.
      row.heldBy = ownSessionOf({ exec, pid, prefixes: OUR_PREFIXES });
      row.state = row.heldBy ? "held" : "pane";
    }
  }
  if (row.state !== "down") {
    const agent = registry.byPid(pid);
    row.pid = pid;
    row.status = registry.status(pid);
    row.waitingFor = agent?.waitingFor ?? "";
    row.cleared = config.harness.cleared({ accounts, registry, pid });
    row.account = agent?.account ?? "";
    row.remote = config.harness.remote({ exec, accounts, registry, pid, tmuxSession });
    row.version = versionColumn({
      version: config.harness.sessionVersion({ exec, accounts, registry, pid, tmuxSession }),
      installed,
    });
    row.versionStale = row.version.endsWith("*");
  }
  // What is running says which account it is on. With nothing running, or a session not
  // registered yet, show what a start would choose — marked, so it is not read as a claim
  // about a live process.
  if (!accounts.implicit && !row.account) {
    const choice = resolveAccount({
      accounts,
      exec,
      remembered: entry?.account,
      rememberedFrom: "roster",
      dir,
    });
    row.accountChosen = true;
    if (choice.ok) row.account = choice.account;
    else {
      row.account = /'([^']*)'/.exec(choice.error)?.[1] ?? "?";
      row.accountError = choice.error;
    }
  }
  const others = dir ? registry.inCwd({ dir, exceptPid: pid || undefined }).length : 0;
  // In the `pane` case the first one is the row itself, so only count what is left beyond it.
  row.othersInCheckout = Math.max(
    0,
    row.state === "pane" || row.state === "held" ? others - 1 : others
  );
  return row;
}

// ── start ───────────────────────────────────────────────────────────────────

export interface StartOptions {
  continueConversation: boolean;
  prompt?: string;
  dry: boolean;
  /** The account to launch on, already resolved. */
  account: string;
  /** What `--account` said, if anything. */
  explicit?: string;
  extra: string[];
}

/** The account a headline names, and nothing without a map. */
const onAccount = ({ context, account }: { context: Context; account: string }) =>
  context.accounts.implicit ? "" : `account ${account}`;

/**
 * What a primary launch runs, under the remembered name rather than the folder's, so a session
 * renamed once keeps that name through every later stop/start and reboot.
 */
function primaryLaunch({
  context,
  target,
  ...options
}: {
  context: Context;
  target: Target;
  continueConversation: boolean;
  account: string;
  prompt?: string;
  extra: string[];
}) {
  const { config, accounts } = context;
  const name = rememberedName({ config, accounts, dir: target.dir, session: target.session });
  const continueConversation = config.harness.canContinue({
    accounts,
    account: options.account,
    dir: target.dir,
    want: options.continueConversation,
  });
  // The account's `env` words lead the line, and are absent with no map.
  const argv = [
    ...envWords(accountEnv({ accounts, name: options.account, harness: config.harness })),
    ...config.harness.launchArgv({
      name,
      continueConversation,
      extra: options.extra,
      prompt: options.prompt,
    }),
  ];
  return { name, argv };
}

/**
 * Start one folder's session, or report the one already there — that is what makes re-running
 * over a list of folders safe. A launch that fails is reported and returns `failed`, never thrown:
 * the pass goes on to the next target.
 */
function startOne({
  context,
  target,
  ...options
}: { context: Context; target: Target } & StartOptions): Outcome {
  const { exec, config, accounts, registry } = context;
  const session = target.session;
  if (hasSession({ exec, name: session })) {
    const pid = panePid({ exec, target: session });
    const status = statusDetail({
      status: registry.status(pid),
      agent: registry.byPid(pid),
      cleared: config.harness.cleared({ accounts, registry, pid }),
    });
    const on = accounts.implicit ? "" : (registry.accountOf(pid) ?? "");
    // Asked for by name and not what it is on: say how to move it, since leaving it alone is
    // right but silently ignoring the flag is not.
    const moves =
      options.explicit && on && on !== options.account
        ? [
            `it is on ${on}, not ${options.account} — \`sessions restart ${dirFlag({ config, dir: target.dir })} --account ${options.account}\` moves it`,
          ]
        : [];
    return left({
      context,
      text: `already running ${session}${paren(`pid ${pid || "-"}`, status, on && `account ${on}`)} — left alone`,
      details: moves,
    });
  }

  const { name, argv } = primaryLaunch({ context, target, ...options });
  const accountDetail = onAccount({ context, account: options.account });
  // A resume says so, as a worktree's does, whether or not there was a conversation to pick up.
  const verb = options.continueConversation ? "resume" : "start";
  if (options.dry)
    return done({
      context,
      text: `would ${verb} ${session}${paren(accountDetail)}`,
      details: [`in ${target.dir}, named "${name}"`, argv.map(shQuote).join(" ")],
    });
  const sharing = registry.inCwd({ dir: target.dir }).length;
  // Several arguments after the options make tmux exec the command directly, with no shell to
  // quote a prompt for — and `env` execs too, so the pane pid is the harness's.
  const result = exec.run({
    command: "tmux",
    args: ["new-session", "-d", "-s", session, "-c", target.dir, ...argv],
  });
  // A resume is retried as a resume, so the retry continues the conversation the same way.
  const retry = `sessions ${options.continueConversation ? "resume" : "start"} ${dirFlag({ config, dir: target.dir })}`;
  if (result.code !== 0)
    return failed({ context, session, what: `tmux new-session failed: ${tmuxWhy(result)}`, retry });
  launched({ context, launch: { session, dir: target.dir, argv, retry } });
  // A folder nobody has opened by hand waits at a trust prompt nobody answers; said only then.
  config.harness.warnUnattended({
    context,
    dir: target.dir,
    account: options.account,
    session,
    hint: "trusting a folder above it covers every folder under it",
  });
  return done({
    context,
    text: `${verb === "resume" ? "resumed" : "started"} ${session}${paren(accountDetail)}`,
    details:
      sharing > 0
        ? [`this checkout already holds ${sharing} other session(s) (Desktop pane?)`]
        : [],
  });
}

/**
 * Plan a start for each target, recording each on the roster on the way in, so a folder joins the
 * roster the first time it is started. A stale roster entry — a folder since moved, or an account
 * the map has lost — is skipped when `fromRoster`, so it cannot take the rest of a resume down
 * with it; a folder named by the caller refuses before anything starts.
 */
export function planStart({
  context,
  targets,
  ...options
}: { context: Context; targets: Target[] } & Omit<StartOptions, "account" | "explicit"> & {
    account?: string;
    fromRoster: boolean;
  }): Planned[] {
  const { exec, config, accounts } = context;
  const plans: Planned[] = [];
  for (const target of targets) {
    if (options.fromRoster && !isFolder({ config, dir: target.dir })) {
      plans.push({
        session: target.session,
        run: () =>
          refused({
            context,
            session: target.session,
            reason: `${tilde({ config, path: target.dir })} is gone (stale roster entry)`,
            details: [
              `\`sessions stop ${dirFlag({ config, dir: target.dir })}\` takes it off the roster`,
            ],
          }),
      });
      continue;
    }
    const choice = resolveAccount({
      accounts,
      exec,
      explicit: options.account,
      remembered: rosterByDir({ file: config.rosterFile, dir: target.dir })?.account,
      rememberedFrom: "roster",
      dir: target.dir,
    });
    if (!choice.ok) {
      if (!options.fromRoster)
        throw new SessionsError(`${nameFor({ config, dir: target.dir })}: ${choice.error}`);
      plans.push({
        session: target.session,
        run: () => refused({ context, session: target.session, reason: choice.error }),
      });
      continue;
    }
    const account = choice.account;
    plans.push({
      session: target.session,
      dir: target.dir,
      run: () => {
        const out = startOne({ context, target, ...options, account, explicit: options.account });
        if (options.dry || out === "failed") return out;
        // The account only when this run put the session on it; one found already running keeps
        // the account the roster sync saw it on.
        rosterUpsert({
          file: config.rosterFile,
          entry: {
            dir: target.dir,
            session: target.session,
            name: rememberedName({ config, accounts, dir: target.dir, session: target.session }),
            account: out === "done" && !accounts.implicit ? account : undefined,
          },
        });
        return out;
      },
    });
  }
  return plans;
}

/** What `resume --all` brings back: every roster entry. */
export function rosterTargets(context: Context): Target[] {
  const entries = readRoster(context.config.rosterFile);
  if (entries.length === 0)
    throw new SessionsError(
      `the roster is empty (${context.config.rosterFile}) — start folders with \`sessions start --dir <name>\` once and they are remembered`
    );
  return entries.map((entry) => ({ dir: entry.dir, session: entry.session }));
}

// ── rename ──────────────────────────────────────────────────────────────────

/**
 * Rename a primary session's tmux name, live, and on the roster, so a later preference never
 * needs a restart. Both names stay inside the `ps-` prefix, the authorization boundary; the
 * display name is the harness's, and is left alone.
 */
export function renameSession({
  context,
  fromTyped,
  toTyped,
  dry,
}: {
  context: Context;
  fromTyped: string;
  toTyped: string;
  dry: boolean;
}) {
  const { exec, config } = context;
  for (const name of [fromTyped, toTyped])
    if (
      !name.startsWith(`${PRIMARY_PREFIX}-`) &&
      OUR_PREFIXES.some((prefix) => name.startsWith(`${prefix}-`))
    )
      throw new SessionsError(
        `rename: ${name} is a worktree session, named by its label — rename renames ${PRIMARY_PREFIX}- sessions`
      );
  const from = primarySession(fromTyped);
  const to = primarySession(toTyped);
  const bare = to.slice(PRIMARY_PREFIX.length + 1);
  if (!bare || sanitize(bare) !== bare)
    throw new SessionsError(
      `rename: '${toTyped}' is not a usable session name — letters, digits, - and _ after ${PRIMARY_PREFIX}-`
    );
  if (from === to) throw new SessionsError(`rename: ${from} is already called that`);
  const entry = rosterBySession({ file: config.rosterFile, session: from });
  const live = hasSession({ exec, name: from });
  if (!entry && !live)
    throw new SessionsError(
      `rename: no session ${from}, running or on the roster — \`sessions list\` shows them`
    );
  if (rosterBySession({ file: config.rosterFile, session: to }) || hasSession({ exec, name: to }))
    throw new SessionsError(`rename: ${to} is already taken — pick another name`);
  if (dry) {
    info({
      context,
      text: `would rename ${from} to ${to}${live ? "" : " (not running: on the roster only)"}`,
    });
    return;
  }
  if (live) {
    const result = exec.run({ command: "tmux", args: ["rename-session", "-t", `=${from}`, to] });
    if (result.code !== 0)
      throw new SessionsError(`tmux rename-session failed for '${from}': ${tmuxWhy(result)}`);
  }
  if (entry) rosterRename({ file: config.rosterFile, from, to });
  else if (live) {
    const dir = sessionPath({ exec, target: to });
    if (dir && isFolder({ config, dir }))
      rosterUpsert({ file: config.rosterFile, entry: { dir, session: to } });
  }
  info({
    context,
    text: `renamed ${from} to ${to}${live ? "" : " (not running: on the roster only)"}`,
  });
}

// ── stop / restart ──────────────────────────────────────────────────────────

/** What `killCheck` found: nothing to kill, a refusal and its reason, or a session to kill. */
export type KillCheck =
  | { kind: "absent" }
  | { kind: "refused"; why: string }
  | { kind: "ok"; pid: string; status: string };

/**
 * The checks every verb that kills a session makes first, for either kind, so `stop`, `restart`
 * and `reap` cannot drift. Refuses a `busy` session without --force, so a routine sweep never kills
 * work that is mid-task, and one the harness has not registered yet: a session is unknown to the
 * registry for its first few seconds, and killing inside that window can leave an entry in the
 * harness's session list that no local cleanup can clear. Says nothing; the caller reports.
 * `then` finishes the busy refusal's advice for a verb that does more than stop.
 */
export function killCheck({
  context,
  session,
  force,
  then = "",
}: {
  context: Context;
  session: string;
  force: boolean;
  then?: string;
}): KillCheck {
  const { exec, registry } = context;
  if (!hasSession({ exec, name: session })) return { kind: "absent" };
  const pid = panePid({ exec, target: session });
  const status = registry.status(pid);
  if (!force) {
    if (status === "busy")
      return { kind: "refused", why: `status busy (mid-task); pass --force${then}` };
    if (!registry.isRegistered(pid))
      return {
        kind: "refused",
        why: "not registered yet; wait a few seconds and retry (--force to override)",
      };
  }
  return { kind: "ok", pid, status };
}

/** Kill a session that passed its checks. A failed kill ends the run: nothing after it is safe. */
export function killSession({ context, session }: { context: Context; session: string }) {
  const result = context.exec.run({ command: "tmux", args: ["kill-session", "-t", `=${session}`] });
  if (result.code !== 0)
    throw new SessionsError(`tmux kill-session failed for '${session}': ${tmuxWhy(result)}`);
}

/**
 * Stop one session of either kind. `forgotten` runs when the session is gone or was never there —
 * a primary's roster entry — and never on a refusal or a dry run.
 */
export function stopSession({
  context,
  session,
  force,
  dry,
  forgotten,
}: {
  context: Context;
  session: string;
  force: boolean;
  dry: boolean;
  forgotten?: () => void;
}): Outcome {
  const check = killCheck({ context, session, force });
  if (check.kind === "absent") {
    if (!dry) forgotten?.();
    return left({ context, text: `${session} is not running — nothing to stop` });
  }
  if (check.kind === "refused") return refused({ context, session, reason: check.why });
  if (dry)
    return done({
      context,
      text: `would stop ${session}${paren(`pid ${check.pid || "-"}`, check.status)}`,
    });
  killSession({ context, session });
  forgotten?.();
  return done({
    context,
    text: `stopped ${session}${paren(`was pid ${check.pid || "-"}`, check.status)}`,
  });
}

/**
 * The live ps- sessions as targets, for `--all` on stop and restart: each in the folder the roster
 * records for it, else where tmux says it runs.
 */
export function runningTargets(context: Context): Target[] {
  return listSessions({ exec: context.exec, prefix: PRIMARY_PREFIX }).map((session) => ({
    session,
    dir:
      rosterBySession({ file: context.config.rosterFile, session })?.dir ??
      sessionPath({ exec: context.exec, target: session }),
  }));
}

/**
 * Plan a stop for each target. Stopping is the ONLY thing that takes a folder off the roster —
 * the one signal that a session is meant to be gone, as opposed to merely absent. A refused stop
 * leaves the entry alone.
 */
export function planStop({
  context,
  targets,
  ...options
}: {
  context: Context;
  targets: Named[];
  force: boolean;
  dry: boolean;
}): Planned[] {
  return targets.map((target) => {
    const session = target.session;
    if (!session)
      return {
        session: tilde({ config: context.config, path: target.dir }),
        dir: target.dir,
        run: () =>
          left({
            context,
            text: `${tilde({ config: context.config, path: target.dir })} has no session — nothing to stop`,
          }),
      };
    // The prefix guard: by construction, but it is the one thing a kill must never get wrong.
    if (!session.startsWith(`${PRIMARY_PREFIX}-`))
      throw new SessionsError(`refusing '${session}' — not a ${PRIMARY_PREFIX}-* session`);
    return {
      session,
      run: () =>
        stopSession({
          context,
          session,
          ...options,
          forgotten: () => {
            // The folder named, not whichever entry holds the session name.
            const entry =
              rosterByDir({ file: context.config.rosterFile, dir: target.dir }) ??
              rosterBySession({ file: context.config.rosterFile, session });
            if (!entry) return;
            rosterForget({ file: context.config.rosterFile, dir: entry.dir });
            // Its worktrees still need finding after a reboot, whether or not a root reaches it.
            if (worktreesOf({ exec: context.exec, repo: entry.dir }).length)
              rosterKeepForWorktrees({ file: context.config.rosterFile, dir: entry.dir });
          },
        }),
    };
  });
}

/**
 * Plan a restart for each target: stop and start, resuming its conversation. Never touches the
 * roster except to record an account `--account` moved it to: the folder is meant to have a
 * session before and after, and its remembered name carries across. A folder with no session is
 * started.
 *
 * Everything is resolved here, before anything is killed — the account, and whether the session
 * may be stopped — so a typo or a refusal kills nothing.
 */
export function planRestart({
  context,
  targets,
  ...options
}: {
  context: Context;
  targets: Target[];
  force: boolean;
  dry: boolean;
  account?: string;
  prompt?: string;
  extra: string[];
}): Planned[] {
  const { exec, config, accounts, registry } = context;
  // Always continues: a restart that drops the conversation is a reset nobody asks for. An
  // explicit --resume after -- names the conversation itself, and conflicts with --continue.
  const continueConversation = !options.extra.some((arg) => arg === "--resume" || arg === "-r");
  return targets.map((target) => {
    // Checked first, and whatever --force says: tmux starts a session whose folder is missing in
    // the home directory and reports success, so this would swap the session for a stray one there.
    if (!isDir(target.dir))
      return {
        session: target.session,
        run: () =>
          refused({
            context,
            session: target.session,
            reason: `its folder is gone (${tilde({ config, path: target.dir }) || "unknown"})`,
            details: ["if it moved, stop this session and start one at the new path"],
          }),
      };
    const choice = resolveAccount({
      accounts,
      exec,
      explicit: options.account,
      remembered: rosterByDir({ file: config.rosterFile, dir: target.dir })?.account,
      rememberedFrom: "roster",
      dir: target.dir,
    });
    if (!choice.ok)
      throw new SessionsError(`${nameFor({ config, dir: target.dir })}: ${choice.error}`);
    const account = choice.account;
    const session = target.session;
    const up = hasSession({ exec, name: session });
    const oldPid = up ? panePid({ exec, target: session }) : "";
    const was = accounts.implicit ? "" : (registry.accountOf(oldPid) ?? "");
    const check = up
      ? killCheck({ context, session, force: options.force, then: " to restart anyway" })
      : undefined;
    const retry = `sessions resume ${dirFlag({ config, dir: target.dir })}`;
    const run = (): Outcome => {
      if (check?.kind === "refused") return refused({ context, session, reason: check.why });
      const { name, argv } = primaryLaunch({
        context,
        target,
        ...options,
        continueConversation,
        account,
      });
      const moved =
        was && was !== account ? [moveNote({ was, to: account, continueConversation })] : [];
      const accountDetail = onAccount({ context, account });
      const previousProcess =
        check?.kind === "ok" ? paren(`pid ${check.pid || "-"}`, check.status) : "";
      if (options.dry)
        return done({
          context,
          text: up
            ? `would restart ${session}${previousProcess}`
            : `would start ${session}${paren(accountDetail)}`,
          details: [`in ${target.dir}, named "${name}"`, ...moved, argv.map(shQuote).join(" ")],
        });
      const others = registry.inCwd({ dir: target.dir, exceptPid: oldPid || undefined }).length;
      if (check?.kind === "ok") killSession({ context, session });
      const result = exec.run({
        command: "tmux",
        args: ["new-session", "-d", "-s", session, "-c", target.dir, ...argv],
      });
      if (result.code !== 0)
        return failed({
          context,
          session,
          what: `${up ? "killed, but it did not come back up" : "tmux new-session failed"}: ${tmuxWhy(result)}`,
          retry,
        });
      launched({ context, launch: { session, dir: target.dir, argv, retry } });
      const entry = rosterByDir({ file: config.rosterFile, dir: target.dir });
      if (!accounts.implicit && entry && entry.account !== account)
        rosterUpsert({ file: config.rosterFile, entry: { dir: target.dir, account } });
      const details = [
        ...moved,
        ...(others > 0
          ? [`this checkout already holds ${others} other session(s) (Desktop pane?)`]
          : []),
      ];
      return done({
        context,
        text: up
          ? `restarted ${session}${check?.kind === "ok" ? paren(`was pid ${check.pid || "-"}`, check.status) : ""}`
          : `started ${session}${paren(accountDetail)}`,
        details,
      });
    };
    return { session, dir: target.dir, run };
  });
}
