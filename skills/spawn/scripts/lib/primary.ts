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
import path from "node:path";
import { type Accounts, accountEnv, envWords, resolveAccount } from "./accounts.ts";
import { type Config, OUR_PREFIXES, PRIMARY_PREFIX, SessionsError, sanitize } from "./config.ts";
import type { Exec } from "./exec.ts";
import { branchAt, dirFlag, nameFor, resolveFolder, tilde } from "./folders.ts";
import { type Registry, statusDetail, versionCol } from "./registry.ts";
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
import { norm, worktreesOf } from "./worktree-support.ts";

export interface Io {
  out(s: string): void;
  err(s: string): void;
}

/** Everything a verb needs, read once per run. */
export interface Ctx {
  exec: Exec;
  cfg: Config;
  accts: Accounts;
  reg: Registry;
  io: Io;
  /** Sessions launched this run, waiting on the survival check (`report.ts`, `launched`). */
  launched?: Launch[];
}

export { sanitize, shQuote };

export interface Target {
  dir: string;
  /** Its tmux session, `ps-…`: the roster's record, or what a first start names it. */
  session: string;
}

const same = (a: string, b: string) => norm(a) === norm(b);

/** A session name as typed, with or without its `ps-` prefix, as the full name. */
export const primarySession = (typed: string) =>
  typed.startsWith(`${PRIMARY_PREFIX}-`) ? typed : `${PRIMARY_PREFIX}-${typed}`;

/** The name a folder's session takes on a first start: `ps-<name>`, short, as tmux shows it. */
export const bareSession = (dir: string) => `${PRIMARY_PREFIX}-${sanitize(path.basename(dir))}`;

/**
 * The name that tells a folder apart from another of the same name: `ps-<root>-<name>`, or for a
 * folder under no root, its parent folder's name in place of the root's.
 */
export function scopedSession(cfg: Config, dir: string): string {
  const under = rootOf(cfg, dir);
  const scope = under ? under.root.name : path.basename(path.dirname(dir));
  return `${PRIMARY_PREFIX}-${sanitize(scope)}-${sanitize(under ? under.rel : path.basename(dir))}`;
}

/** The folder's session, whatever the roster says or a first start would name it. */
export const sessionOf = (cfg: Config, dir: string) =>
  rosterByDir(cfg.rosterFile, dir)?.session ?? bareSession(dir);

/**
 * Another folder that already holds this session name — on the roster, or live in tmux somewhere
 * else — as its directory, or "" when a live session's directory cannot be read.
 */
function holderOf(ctx: Ctx, session: string, dir: string): string | undefined {
  const e = rosterBySession(ctx.cfg.rosterFile, session);
  if (e && !same(e.dir, dir)) return e.dir;
  if (hasSession(ctx.exec, session)) {
    const at = sessionPath(ctx.exec, session);
    if (!at || !same(at, dir)) return at || "";
  }
  return undefined;
}

/**
 * Whether this folder's session is running: live, and this folder's rather than another's of the
 * same name, as a folder never started shares its would-be name with one that was.
 */
function holdsSession(ctx: Ctx, session: string, dir: string): boolean {
  if (!hasSession(ctx.exec, session)) return false;
  const e = rosterBySession(ctx.cfg.rosterFile, session);
  if (e) return same(e.dir, dir);
  const at = sessionPath(ctx.exec, session);
  return !at || !dir || same(at, dir);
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
export function resolveTarget(ctx: Ctx, typed: string, cwd?: string): Named {
  const f = resolveFolder(ctx.cfg, typed, cwd);
  if (f.entry) return { dir: f.dir, session: f.entry.session };
  const bare = bareSession(f.dir);
  const at = hasSession(ctx.exec, bare) ? sessionPath(ctx.exec, bare) : "";
  const live = at && same(at, f.dir) && !rosterBySession(ctx.cfg.rosterFile, bare);
  return live ? { dir: f.dir, session: bare } : { dir: f.dir };
}

/**
 * The targets a restart names: a folder with a session restarts it, and one without goes through
 * a first start's checks, its name clash refusal included.
 */
export function restartTargets(ctx: Ctx, typed: string[], cwd?: string): Target[] {
  return typed.map((name) => {
    const t = resolveTarget(ctx, name, cwd);
    return t.session ? { dir: t.dir, session: t.session } : startTargets(ctx, [name], { cwd })[0]!;
  });
}

/**
 * The targets a start names, each checked before anything starts: the folder is there, and its
 * session name is its own. A first start takes the bare name, unless another folder holds it;
 * then it is refused with both ways out, since which of the two is more primary is the person's
 * call, not the tool's. `--session` names a first start's session outright.
 */
export function startTargets(
  ctx: Ctx,
  typed: string[],
  o: { session?: string; cwd?: string }
): Target[] {
  const { cfg } = ctx;
  if (o.session !== undefined && typed.length !== 1)
    throw new SessionsError("start: --session names one folder's session — give one --dir");
  const claimed = new Map<string, string>();
  return typed.map((name) => {
    const f = resolveFolder(cfg, name, o.cwd);
    if (!isFolder(cfg, f.dir))
      throw new SessionsError(
        `${tilde(cfg, f.dir)} is gone or holds neither a .git nor a ${cfg.harness.marker} — \`sessions stop --dir ${name}\` takes it off the roster`
      );
    let session: string;
    if (o.session !== undefined) {
      session = primarySession(o.session);
      const bare = session.slice(PRIMARY_PREFIX.length + 1);
      if (!bare || sanitize(bare) !== bare)
        throw new SessionsError(
          `start: '${o.session}' is not a usable session name — letters, digits, - and _ after ${PRIMARY_PREFIX}-`
        );
      if (f.entry && f.entry.session !== session)
        throw new SessionsError(
          `start: ${tilde(cfg, f.dir)} is already ${f.entry.session} — \`sessions rename ${f.entry.session} ${session}\` renames it`
        );
      const holder = holderOf(ctx, session, f.dir);
      if (holder !== undefined)
        throw new SessionsError(
          `start: ${session} is already taken${holder ? ` by ${tilde(cfg, holder)}` : ""} — pick another --session`
        );
    } else if (f.entry) {
      session = f.entry.session;
    } else {
      session = bareSession(f.dir);
      const other = claimed.get(session);
      const holder = other ?? holderOf(ctx, session, f.dir);
      if (holder !== undefined) {
        const mine = scopedSession(cfg, f.dir);
        const flag = dirFlag(cfg, f.dir);
        const theirs = holder ? scopedSession(cfg, holder) : `${session}-<other>`;
        throw new SessionsError(
          [
            `start: ${session} is already the session for ${holder ? tilde(cfg, holder) : "a folder whose path tmux would not give"} — tell the two apart one of two ways:`,
            `  scope both:     sessions rename ${session} ${theirs}, then sessions start ${flag} --session ${mine}`,
            `  scope this one: sessions start ${flag} --session ${mine}`,
          ].join("\n")
        );
      }
    }
    claimed.set(session, f.dir);
    return { dir: f.dir, session };
  });
}

/**
 * What a stop names. A folder moved or deleted since its session started is still found by name,
 * since `resolveFolder` matches roster entries by folder and session name whether or not the
 * folder is there; a live session the roster does not know is reached with `--all`.
 */
export function stopTargets(ctx: Ctx, typed: string[], cwd?: string): Named[] {
  return typed.map((name) => resolveTarget(ctx, name, cwd));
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
export function listRows(ctx: Ctx, o: { available: boolean }): ListRow[] {
  const { exec, cfg, reg } = ctx;
  const targets: Target[] = readRoster(cfg.rosterFile).map((e) => ({
    dir: e.dir,
    session: e.session,
  }));
  const has = (dir: string) => targets.some((t) => same(t.dir, dir));
  for (const s of listSessions(exec, PRIMARY_PREFIX).sort())
    if (!targets.some((t) => t.session === s)) {
      const dir = sessionPath(exec, s);
      if (!dir || !has(dir)) targets.push({ dir, session: s });
    }
  // A linked worktree's `.git` is a file: its strays are the worktree rows' business.
  for (const cwd of [...new Set(reg.agents.map((x) => x.cwd ?? ""))].sort())
    if (cwd && isFolder(cfg, cwd) && isDir(path.join(cwd, ".git")) === isGit(cwd) && !has(cwd))
      targets.push({ dir: cwd, session: bareSession(cwd) });
  if (o.available)
    for (const f of allFolders(cfg))
      if (!has(f.dir)) targets.push({ dir: f.dir, session: bareSession(f.dir) });
  const installed = cfg.harness.installedVersion(exec);
  return targets.map((t) => primaryRow(ctx, t, installed));
}

/** One primary folder's row: what runs in it, on which account and build. */
export function primaryRow(ctx: Ctx, { dir, session }: Target, installed: string): ListRow {
  const { exec, cfg, accts, reg } = ctx;
  const entry = rosterByDir(cfg.rosterFile, dir);
  const row: ListRow = {
    kind: "primary",
    folder: dir ? nameFor(cfg, dir) : "?",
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
    branch: branchAt(exec, dir),
    othersInCheckout: 0,
  };
  let pid = "";
  let tmuxSession: string | undefined;
  if (holdsSession(ctx, session, dir)) {
    row.state = "up";
    pid = panePid(exec, session);
    tmuxSession = session;
  } else if (dir) {
    // No session of ours, but a Desktop pane (or a shell started by hand) may be here.
    const other = reg.inCwd(dir)[0];
    if (other) {
      pid = String(other.pid);
      row.otherName = other.name ?? "-";
      // One of our own sessions that moved here from another checkout is not a stranger.
      row.heldBy = ownSessionOf(exec, pid, OUR_PREFIXES);
      row.state = row.heldBy ? "held" : "pane";
    }
  }
  if (row.state !== "down") {
    const agent = reg.byPid(pid);
    row.pid = pid;
    row.status = reg.status(pid);
    row.waitingFor = agent?.waitingFor ?? "";
    row.cleared = cfg.harness.cleared(accts, reg, pid);
    row.account = agent?.account ?? "";
    row.remote = cfg.harness.remote(exec, accts, reg, pid, tmuxSession);
    row.version = versionCol(
      cfg.harness.sessionVersion(exec, accts, reg, pid, tmuxSession),
      installed
    );
    row.versionStale = row.version.endsWith("*");
  }
  // What is running says which account it is on. With nothing running, or a session not
  // registered yet, show what a start would choose — marked, so it is not read as a claim
  // about a live process.
  if (!accts.implicit && !row.account) {
    const c = resolveAccount(accts, exec, {
      remembered: entry?.account,
      rememberedFrom: "roster",
      dir,
    });
    row.accountChosen = true;
    if (c.ok) row.account = c.account;
    else {
      row.account = /'([^']*)'/.exec(c.error)?.[1] ?? "?";
      row.accountError = c.error;
    }
  }
  const others = dir ? reg.inCwd(dir, pid || undefined).length : 0;
  // In the `pane` case the first one is the row itself, so only count what is left beyond it.
  row.othersInCheckout = Math.max(
    0,
    row.state === "pane" || row.state === "held" ? others - 1 : others
  );
  return row;
}

// ── start ───────────────────────────────────────────────────────────────────

export interface StartOpts {
  cont: boolean;
  prompt?: string;
  dry: boolean;
  /** The account to launch on, already resolved. */
  account: string;
  /** What `--account` said, if anything. */
  explicit?: string;
  extra: string[];
}

/** The account a headline names, and nothing without a map. */
const onAccount = (ctx: Ctx, account: string) => (ctx.accts.implicit ? "" : `account ${account}`);

/**
 * What a primary launch runs, under the remembered name rather than the folder's, so a session
 * renamed once keeps that name through every later stop/start and reboot.
 */
function primaryLaunch(
  ctx: Ctx,
  t: Target,
  o: { cont: boolean; account: string; prompt?: string; extra: string[] }
) {
  const { cfg, accts } = ctx;
  const name = rememberedName(cfg, accts, t.dir, t.session);
  const cont = cfg.harness.canContinue(accts, o.account, t.dir, o.cont);
  // The account's `env` words lead the line, and are absent with no map.
  const argv = [
    ...envWords(accountEnv(accts, o.account, cfg.harness)),
    ...cfg.harness.launchArgv({ name, cont, extra: o.extra, prompt: o.prompt }),
  ];
  return { name, argv };
}

/**
 * Start one folder's session, or report the one already there — that is what makes re-running
 * over a list of folders safe. A launch that fails is reported and returns `failed`, never thrown:
 * the pass goes on to the next target.
 */
function startOne(ctx: Ctx, t: Target, o: StartOpts): Outcome {
  const { exec, cfg, accts, reg } = ctx;
  const sess = t.session;
  if (hasSession(exec, sess)) {
    const pid = panePid(exec, sess);
    const st = statusDetail(reg.status(pid), reg.byPid(pid), cfg.harness.cleared(accts, reg, pid));
    const on = accts.implicit ? "" : (reg.accountOf(pid) ?? "");
    // Asked for by name and not what it is on: say how to move it, since leaving it alone is
    // right but silently ignoring the flag is not.
    const moves =
      o.explicit && on && on !== o.account
        ? [
            `it is on ${on}, not ${o.account} — \`sessions restart ${dirFlag(cfg, t.dir)} --account ${o.account}\` moves it`,
          ]
        : [];
    return left(
      ctx,
      `already running ${sess}${paren(`pid ${pid || "-"}`, st, on && `account ${on}`)} — left alone`,
      moves
    );
  }

  const { name, argv } = primaryLaunch(ctx, t, o);
  const acct = onAccount(ctx, o.account);
  // A resume says so, as a worktree's does, whether or not there was a conversation to pick up.
  const verb = o.cont ? "resume" : "start";
  if (o.dry)
    return done(ctx, `would ${verb} ${sess}${paren(acct)}`, [
      `in ${t.dir}, named "${name}"`,
      argv.map(shQuote).join(" "),
    ]);
  const n = reg.inCwd(t.dir).length;
  // Several arguments after the options make tmux exec the command directly, with no shell to
  // quote a prompt for — and `env` execs too, so the pane pid is the harness's.
  const r = exec.run("tmux", ["new-session", "-d", "-s", sess, "-c", t.dir, ...argv]);
  // A resume is retried as a resume, so the retry continues the conversation the same way.
  const retry = `sessions ${o.cont ? "resume" : "start"} ${dirFlag(cfg, t.dir)}`;
  if (r.code !== 0) return failed(ctx, sess, `tmux new-session failed: ${tmuxWhy(r)}`, retry);
  launched(ctx, { sess, dir: t.dir, argv, retry });
  // A folder nobody has opened by hand waits at a trust prompt nobody answers; said only then.
  cfg.harness.warnUnattended(
    ctx,
    t.dir,
    o.account,
    sess,
    "trusting a folder above it covers every folder under it"
  );
  return done(
    ctx,
    `${verb === "resume" ? "resumed" : "started"} ${sess}${paren(acct)}`,
    n > 0 ? [`this checkout already holds ${n} other session(s) (Desktop pane?)`] : []
  );
}

/**
 * Plan a start for each target, recording each on the roster on the way in, so a folder joins the
 * roster the first time it is started. A stale roster entry — a folder since moved, or an account
 * the map has lost — is skipped when `fromRoster`, so it cannot take the rest of a resume down
 * with it; a folder named by the caller refuses before anything starts.
 */
export function planStart(
  ctx: Ctx,
  targets: Target[],
  o: Omit<StartOpts, "account" | "explicit"> & {
    account?: string;
    fromRoster: boolean;
  }
): Planned[] {
  const { exec, cfg, accts } = ctx;
  const plans: Planned[] = [];
  for (const t of targets) {
    if (o.fromRoster && !isFolder(cfg, t.dir)) {
      plans.push({
        sess: t.session,
        run: () =>
          refused(ctx, t.session, `${tilde(cfg, t.dir)} is gone (stale roster entry)`, [
            `\`sessions stop ${dirFlag(cfg, t.dir)}\` takes it off the roster`,
          ]),
      });
      continue;
    }
    const c = resolveAccount(accts, exec, {
      explicit: o.account,
      remembered: rosterByDir(cfg.rosterFile, t.dir)?.account,
      rememberedFrom: "roster",
      dir: t.dir,
    });
    if (!c.ok) {
      if (!o.fromRoster) throw new SessionsError(`${nameFor(cfg, t.dir)}: ${c.error}`);
      plans.push({ sess: t.session, run: () => refused(ctx, t.session, c.error) });
      continue;
    }
    const account = c.account;
    plans.push({
      sess: t.session,
      dir: t.dir,
      run: () => {
        const out = startOne(ctx, t, { ...o, account, explicit: o.account });
        if (o.dry || out === "failed") return out;
        // The account only when this run put the session on it; one found already running keeps
        // the account the roster sync saw it on.
        rosterUpsert(cfg.rosterFile, {
          dir: t.dir,
          session: t.session,
          name: rememberedName(cfg, accts, t.dir, t.session),
          account: out === "done" && !accts.implicit ? account : undefined,
        });
        return out;
      },
    });
  }
  return plans;
}

/** What `resume --all` brings back: every roster entry. */
export function rosterTargets(ctx: Ctx): Target[] {
  const entries = readRoster(ctx.cfg.rosterFile);
  if (entries.length === 0)
    throw new SessionsError(
      `the roster is empty (${ctx.cfg.rosterFile}) — start folders with \`sessions start --dir <name>\` once and they are remembered`
    );
  return entries.map((e) => ({ dir: e.dir, session: e.session }));
}

// ── rename ──────────────────────────────────────────────────────────────────

/**
 * Rename a primary session's tmux name, live, and on the roster, so a later preference never
 * needs a restart. Both names stay inside the `ps-` prefix, the authorization boundary; the
 * display name is the harness's, and is left alone.
 */
export function renameSession(ctx: Ctx, fromTyped: string, toTyped: string, dry: boolean) {
  const { exec, cfg } = ctx;
  for (const n of [fromTyped, toTyped])
    if (!n.startsWith(`${PRIMARY_PREFIX}-`) && OUR_PREFIXES.some((p) => n.startsWith(`${p}-`)))
      throw new SessionsError(
        `rename: ${n} is a worktree session, named by its label — rename renames ${PRIMARY_PREFIX}- sessions`
      );
  const from = primarySession(fromTyped);
  const to = primarySession(toTyped);
  const bare = to.slice(PRIMARY_PREFIX.length + 1);
  if (!bare || sanitize(bare) !== bare)
    throw new SessionsError(
      `rename: '${toTyped}' is not a usable session name — letters, digits, - and _ after ${PRIMARY_PREFIX}-`
    );
  if (from === to) throw new SessionsError(`rename: ${from} is already called that`);
  const entry = rosterBySession(cfg.rosterFile, from);
  const live = hasSession(exec, from);
  if (!entry && !live)
    throw new SessionsError(
      `rename: no session ${from}, running or on the roster — \`sessions list\` shows them`
    );
  if (rosterBySession(cfg.rosterFile, to) || hasSession(exec, to))
    throw new SessionsError(`rename: ${to} is already taken — pick another name`);
  if (dry) {
    info(ctx, `would rename ${from} to ${to}${live ? "" : " (not running: on the roster only)"}`);
    return;
  }
  if (live) {
    const r = exec.run("tmux", ["rename-session", "-t", `=${from}`, to]);
    if (r.code !== 0)
      throw new SessionsError(`tmux rename-session failed for '${from}': ${tmuxWhy(r)}`);
  }
  if (entry) rosterRename(cfg.rosterFile, from, to);
  else if (live) {
    const dir = sessionPath(exec, to);
    if (dir && isFolder(cfg, dir)) rosterUpsert(cfg.rosterFile, { dir, session: to });
  }
  info(ctx, `renamed ${from} to ${to}${live ? "" : " (not running: on the roster only)"}`);
}

// ── stop / restart ──────────────────────────────────────────────────────────

/** What `killCheck` found: nothing to kill, a refusal and its reason, or a session to kill. */
export type KillCheck =
  { kind: "absent" } | { kind: "refused"; why: string } | { kind: "ok"; pid: string; st: string };

/**
 * The checks every verb that kills a session makes first, for either kind, so `stop`, `restart`
 * and `reap` cannot drift. Refuses a `busy` session without --force, so a routine sweep never kills
 * work that is mid-task, and one the harness has not registered yet: a session is unknown to the
 * registry for its first few seconds, and killing inside that window can leave an entry in the
 * harness's session list that no local cleanup can clear. Says nothing; the caller reports.
 * `then` finishes the busy refusal's advice for a verb that does more than stop.
 */
export function killCheck(ctx: Ctx, sess: string, force: boolean, then = ""): KillCheck {
  const { exec, reg } = ctx;
  if (!hasSession(exec, sess)) return { kind: "absent" };
  const pid = panePid(exec, sess);
  const st = reg.status(pid);
  if (!force) {
    if (st === "busy")
      return { kind: "refused", why: `status busy (mid-task); pass --force${then}` };
    if (!reg.isRegistered(pid))
      return {
        kind: "refused",
        why: "not registered yet; wait a few seconds and retry (--force to override)",
      };
  }
  return { kind: "ok", pid, st };
}

/** Kill a session that passed its checks. A failed kill ends the run: nothing after it is safe. */
export function killSession(ctx: Ctx, sess: string) {
  const r = ctx.exec.run("tmux", ["kill-session", "-t", `=${sess}`]);
  if (r.code !== 0)
    throw new SessionsError(`tmux kill-session failed for '${sess}': ${tmuxWhy(r)}`);
}

/**
 * Stop one session of either kind. `forgotten` runs when the session is gone or was never there —
 * a primary's roster entry — and never on a refusal or a dry run.
 */
export function stopSession(
  ctx: Ctx,
  sess: string,
  o: { force: boolean; dry: boolean },
  forgotten?: () => void
): Outcome {
  const g = killCheck(ctx, sess, o.force);
  if (g.kind === "absent") {
    if (!o.dry) forgotten?.();
    return left(ctx, `${sess} is not running — nothing to stop`);
  }
  if (g.kind === "refused") return refused(ctx, sess, g.why);
  if (o.dry) return done(ctx, `would stop ${sess}${paren(`pid ${g.pid || "-"}`, g.st)}`);
  killSession(ctx, sess);
  forgotten?.();
  return done(ctx, `stopped ${sess}${paren(`was pid ${g.pid || "-"}`, g.st)}`);
}

/**
 * The live ps- sessions as targets, for `--all` on stop and restart: each in the folder the roster
 * records for it, else where tmux says it runs.
 */
export function runningTargets(ctx: Ctx): Target[] {
  return listSessions(ctx.exec, PRIMARY_PREFIX).map((s) => ({
    session: s,
    dir: rosterBySession(ctx.cfg.rosterFile, s)?.dir ?? sessionPath(ctx.exec, s),
  }));
}

/**
 * Plan a stop for each target. Stopping is the ONLY thing that takes a folder off the roster —
 * the one signal that a session is meant to be gone, as opposed to merely absent. A refused stop
 * leaves the entry alone.
 */
export function planStop(
  ctx: Ctx,
  targets: Named[],
  o: { force: boolean; dry: boolean }
): Planned[] {
  return targets.map((t) => {
    const session = t.session;
    if (!session)
      return {
        sess: tilde(ctx.cfg, t.dir),
        dir: t.dir,
        run: () => left(ctx, `${tilde(ctx.cfg, t.dir)} has no session — nothing to stop`),
      };
    // The prefix guard: by construction, but it is the one thing a kill must never get wrong.
    if (!session.startsWith(`${PRIMARY_PREFIX}-`))
      throw new SessionsError(`refusing '${session}' — not a ${PRIMARY_PREFIX}-* session`);
    return {
      sess: session,
      run: () =>
        stopSession(ctx, session, o, () => {
          // The folder named, not whichever entry holds the session name.
          const e =
            rosterByDir(ctx.cfg.rosterFile, t.dir) ?? rosterBySession(ctx.cfg.rosterFile, session);
          if (!e) return;
          rosterForget(ctx.cfg.rosterFile, e.dir);
          // Its worktrees still need finding after a reboot, whether or not a root reaches it.
          if (worktreesOf(ctx.exec, e.dir).length)
            rosterKeepForWorktrees(ctx.cfg.rosterFile, e.dir);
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
export function planRestart(
  ctx: Ctx,
  targets: Target[],
  o: { force: boolean; dry: boolean; account?: string; prompt?: string; extra: string[] }
): Planned[] {
  const { exec, cfg, accts, reg } = ctx;
  // Always continues: a restart that drops the conversation is a reset nobody asks for. An
  // explicit --resume after -- names the conversation itself, and conflicts with --continue.
  const cont = !o.extra.some((a) => a === "--resume" || a === "-r");
  return targets.map((t) => {
    // Checked first, and whatever --force says: tmux starts a session whose folder is missing in
    // the home directory and reports success, so this would swap the session for a stray one there.
    if (!isDir(t.dir))
      return {
        sess: t.session,
        run: () =>
          refused(ctx, t.session, `its folder is gone (${tilde(cfg, t.dir) || "unknown"})`, [
            "if it moved, stop this session and start one at the new path",
          ]),
      };
    const c = resolveAccount(accts, exec, {
      explicit: o.account,
      remembered: rosterByDir(cfg.rosterFile, t.dir)?.account,
      rememberedFrom: "roster",
      dir: t.dir,
    });
    if (!c.ok) throw new SessionsError(`${nameFor(cfg, t.dir)}: ${c.error}`);
    const account = c.account;
    const sess = t.session;
    const up = hasSession(exec, sess);
    const oldPid = up ? panePid(exec, sess) : "";
    const was = accts.implicit ? "" : (reg.accountOf(oldPid) ?? "");
    const check = up ? killCheck(ctx, sess, o.force, " to restart anyway") : undefined;
    const retry = `sessions resume ${dirFlag(cfg, t.dir)}`;
    const run = (): Outcome => {
      if (check?.kind === "refused") return refused(ctx, sess, check.why);
      const { name, argv } = primaryLaunch(ctx, t, { ...o, cont, account });
      const moved = was && was !== account ? [moveNote(was, account, cont)] : [];
      const acct = onAccount(ctx, account);
      const was_ = check?.kind === "ok" ? paren(`pid ${check.pid || "-"}`, check.st) : "";
      if (o.dry)
        return done(
          ctx,
          up ? `would restart ${sess}${was_}` : `would start ${sess}${paren(acct)}`,
          [`in ${t.dir}, named "${name}"`, ...moved, argv.map(shQuote).join(" ")]
        );
      const others = reg.inCwd(t.dir, oldPid || undefined).length;
      if (check?.kind === "ok") killSession(ctx, sess);
      const r = exec.run("tmux", ["new-session", "-d", "-s", sess, "-c", t.dir, ...argv]);
      if (r.code !== 0)
        return failed(
          ctx,
          sess,
          `${up ? "killed, but it did not come back up" : "tmux new-session failed"}: ${tmuxWhy(r)}`,
          retry
        );
      launched(ctx, { sess, dir: t.dir, argv, retry });
      const entry = rosterByDir(cfg.rosterFile, t.dir);
      if (!accts.implicit && entry && entry.account !== account)
        rosterUpsert(cfg.rosterFile, { dir: t.dir, account });
      const subs = [
        ...moved,
        ...(others > 0
          ? [`this checkout already holds ${others} other session(s) (Desktop pane?)`]
          : []),
      ];
      return done(
        ctx,
        up
          ? `restarted ${sess}${check?.kind === "ok" ? paren(`was pid ${check.pid || "-"}`, check.st) : ""}`
          : `started ${sess}${paren(acct)}`,
        subs
      );
    };
    return { sess, dir: t.dir, run };
  });
}
