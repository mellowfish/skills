import { type Harness } from "../harness/index.ts";
import { type Exec } from "../lib/exec.ts";
import { resolvedPath } from "../lib/paths.ts";
import { type Accounts } from "./accounts.ts";
import { type Config } from "./config.ts";
import { isOurs } from "./names.ts";
import { type Pane, agentPaneAt, ownSessionOf } from "./tmux.ts";

/** One session the harness reports. */
export interface Agent {
  pid?: string;
  account: string;
  sessionId?: string;
  startedAt?: number;
  status?: string;
  waitingFor?: string;
  name?: string;
  cwd?: string;
}

/** A snapshot of every account's sessions, not a live view. */
export class Registry {
  readonly agents: Agent[];

  constructor(agents: Agent[]) {
    this.agents = agents.map((agent) =>
      agent.cwd ? { ...agent, cwd: resolvedPath(agent.cwd) } : agent
    );
  }

  static load({
    exec,
    config,
    accounts,
  }: {
    exec: Exec;
    config: Config;
    accounts: Accounts;
  }): Registry {
    return new Registry(config.harness.agents({ exec, accounts }));
  }

  byPid(pid: string | undefined): Agent | undefined {
    return pid ? this.agents.find((agent) => agent.pid === pid) : undefined;
  }

  /** Not the same as having a status: a registered session may have none yet. */
  isRegistered(pid: string | undefined): boolean {
    return this.byPid(pid) !== undefined;
  }

  status(pid: string | undefined): string {
    return this.byPid(pid)?.status ?? "unknown";
  }

  accountOf(pid: string | undefined): string | undefined {
    return this.byPid(pid)?.account;
  }

  sessionRecord(pid: string | undefined): { sessionId?: string; startedAt: number } {
    const agent = this.byPid(pid);
    return { sessionId: agent?.sessionId, startedAt: agent?.startedAt ?? 0 };
  }

  /** By directory, which also finds a desktop app's pane, where there is no tmux session. */
  inCwd({ dir, exceptPid }: { dir: string; exceptPid?: string }): Agent[] {
    const resolved = resolvedPath(dir);
    return this.agents.filter(
      (agent) => agent.cwd === resolved && (!exceptPid || agent.pid !== exceptPid)
    );
  }
}

/** A session running in a checkout where none of ours was started. */
export interface Occupant {
  pid?: string;
  name: string;
  /** Its session, when it is one of ours that moved here. */
  ours?: string;
}

/** Who holds a checkout; a stranger before one of ours, and never `except`. */
export function occupantAt({
  exec,
  registry,
  dir,
  harness,
  table,
  except,
}: {
  exec: Exec;
  registry: Registry;
  dir: string;
  harness: Harness;
  table: Pane[];
  except?: string;
}): Occupant | undefined {
  const registered = registry
    .inCwd({ dir })
    .map(({ pid, name = "-" }) => ({ pid, name, ours: ownSessionOf({ exec, pid, table }) }))
    .filter((occupant) => except === undefined || occupant.ours !== except);
  const hit = registered.find((occupant) => !occupant.ours) ?? registered[0];
  if (hit) return hit;
  // The registry does not know a session for its first few seconds; its pane is there at once.
  const session = agentPaneAt({ exec, dir, harness, table, except });
  if (!session) return undefined;
  const pid = table.find((pane) => pane.session === session)?.pid;
  return { pid, name: session, ours: isOurs(session) ? session : undefined };
}

/** For display only: `waiting(dialog open)`, `idle(cleared)`. */
export function statusDetail({
  status,
  agent,
  cleared,
}: {
  status: string;
  agent: Pick<Agent, "waitingFor"> | undefined;
  cleared: boolean;
}): string {
  const why = [agent?.waitingFor, cleared && "cleared"].filter(Boolean).join(",");
  return why ? `${status}(${why})` : status;
}

/** `-` with nothing running, `?` when unreadable, and a `*` on a build a restart would change. */
export function versionColumn({
  version,
  installed,
}: {
  version: string | null;
  installed: string;
}): string {
  if (version === null) return "-";
  if (version === "") return "?";
  return installed === "-" || version === installed ? version : `${version}*`;
}
