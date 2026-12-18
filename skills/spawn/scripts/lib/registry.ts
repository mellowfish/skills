/**
 * The session registry: every session the harness knows, read once per run. How it is read is the
 * harness's; looking a session up by pid or directory, and telling who holds a checkout, are not.
 */
import type { Accounts } from "./accounts.ts";
import { type Config, OUR_PREFIXES } from "./config.ts";
import type { Exec } from "./exec.ts";
import type { Harness } from "./harness/index.ts";
import { type Pane, agentPaneAt, isOurs, ownSessionOf } from "./tmux.ts";
import { norm } from "./worktree-support.ts";

/** One session the harness reports, tagged with the account it was read from. */
export interface Agent {
  pid: number | string;
  account: string;
  sessionId?: string;
  startedAt?: number;
  status?: string;
  waitingFor?: string;
  name?: string;
  cwd?: string;
  [k: string]: unknown;
}

const samePid = (a: Agent, pid: string) => String(a.pid) === pid;

/**
 * Every account's sessions in one list, so a lookup by pid or cwd finds a session whichever
 * account it is on. Read once per run — the registry is a snapshot, not a live view.
 */
export class Registry {
  readonly agents: Agent[];

  /**
   * Each cwd is resolved to its real path here, once, so a folder named through a symlink — a root
   * registered by its link, a child linked under one — still matches the physical cwd the harness
   * reports.
   */
  constructor(agents: Agent[]) {
    this.agents = agents.map((a) => (a.cwd ? { ...a, cwd: norm(a.cwd) } : a));
  }

  static load(exec: Exec, cfg: Config, accts: Accounts): Registry {
    return new Registry(cfg.harness.agents(exec, accts));
  }

  byPid(pid: string | undefined): Agent | undefined {
    return pid ? this.agents.find((a) => samePid(a, pid)) : undefined;
  }

  /**
   * Whether the harness knows this pid at all — a different question from its status: an entry can
   * carry `waitingFor` while `status` is still absent. A stop guard needs registration, or it
   * refuses sessions it could kill cleanly.
   */
  isRegistered(pid: string | undefined): boolean {
    return this.byPid(pid) !== undefined;
  }

  status(pid: string | undefined): string {
    return this.byPid(pid)?.status ?? "unknown";
  }

  accountOf(pid: string | undefined): string | undefined {
    return this.byPid(pid)?.account;
  }

  /** The session id and start time (ms) of a live pid; empty and 0 when unregistered. */
  sessionRec(pid: string | undefined): { sessionId: string; startedAt: number } {
    const a = this.byPid(pid);
    return { sessionId: a?.sessionId ?? "", startedAt: Number(a?.startedAt ?? 0) || 0 };
  }

  /**
   * Sessions whose cwd IS this directory, other than `exceptPid`.
   *
   * Matching on cwd rather than tmux state is what sees a session this tool did not start — a
   * desktop app's pane has no tmux session at all, and starting a second session in the same
   * directory is the thing a sweep must never do.
   */
  inCwd(dir: string, exceptPid?: string): Agent[] {
    const d = norm(dir);
    return this.agents.filter((a) => a.cwd === d && (!exceptPid || !samePid(a, exceptPid)));
  }
}

/** A session running in a checkout without one of ours having been started there. */
export interface Occupant {
  pid: string;
  /** Its display name, or the tmux session it runs in when it is not registered yet. */
  name: string;
  /**
   * Set when it is one of our own sessions that moved here — a `ps-` primary that entered one of
   * its worktrees — rather than a desktop pane or a stranger's tmux. Its session name.
   */
  ours?: string;
}

/**
 * Who holds a checkout no session of ours was started in, or undefined. The registry by cwd first,
 * which sees a desktop pane; then a harness tmux pane sitting there, which sees one too new to be
 * registered. A stranger wins over one of ours when both are there: it is the one to warn about.
 * `except` names a session of ours that is allowed there — the one being reaped — so only another
 * occupant counts.
 */
export function occupantAt(
  exec: Exec,
  reg: Registry,
  dir: string,
  harness: Harness,
  table: Pane[],
  except?: string
): Occupant | undefined {
  const found = reg
    .inCwd(dir)
    .map((a) => {
      const pid = String(a.pid);
      return { pid, name: a.name ?? "-", ours: ownSessionOf(exec, pid, OUR_PREFIXES, table) };
    })
    .filter((o) => except === undefined || o.ours !== except);
  const hit = found.find((o) => !o.ours) ?? found[0];
  if (hit) return hit;
  const pane = agentPaneAt(exec, dir, harness, table, except);
  if (!pane) return undefined;
  return {
    pid: table.find((p) => p.session === pane)?.pid ?? "",
    name: pane,
    ours: isOurs(pane, OUR_PREFIXES) ? pane : undefined,
  };
}

/**
 * The status with its reason, for display: `waiting(dialog open)`, `idle(cleared)`.
 *
 * `waiting` alone is ambiguous: it covers "idle, ready for a message" and "parked on a modal
 * nobody is there to answer", so the harness's own reason goes with it. `cleared` joins the reason
 * when the session was cleared and not prompted since: restarting it loses nothing but the
 * process. Display only — branch on `status()`.
 */
export function statusDetail(status: string, agent: Agent | undefined, cleared: boolean): string {
  const why = [agent?.waitingFor ?? "", cleared ? "cleared" : ""].filter(Boolean).join(",");
  return why ? `${status}(${why})` : status;
}

/**
 * A version for display: `-` with nothing running, `?` when running but unreadable, and a
 * trailing `*` when it differs from the installed build — which only a restart moves onto.
 */
export function versionCol(v: string | null, installed: string): string {
  if (v === null) return "-";
  if (v === "") return "?";
  return installed === "-" || v === installed ? v : `${v}*`;
}
