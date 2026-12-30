import { type Harness } from "../harness/index.ts";
import { type Exec, type RunResult, linesOf, output } from "../lib/exec.ts";
import { resolvedPath } from "../lib/paths.ts";
import { PRIMARY_PREFIX, WORKTREE_PREFIX, isOurs } from "./names.ts";

interface Target {
  exec: Exec;
  target: string;
}

export const listSessions = ({ exec, prefix }: { exec: Exec; prefix: string }): string[] =>
  linesOf(
    output({ exec, command: "tmux", args: ["list-sessions", "-F", "#{session_name}"] })
  ).filter((session) => session.startsWith(`${prefix}-`));

export const primarySessions = (exec: Exec) => listSessions({ exec, prefix: PRIMARY_PREFIX });
export const worktreeSessions = (exec: Exec) => listSessions({ exec, prefix: WORKTREE_PREFIX });

export const hasSession = ({ exec, name }: { exec: Exec; name: string }): boolean =>
  exec.run({ command: "tmux", args: ["has-session", "-t", `=${name}`] }).code === 0;

// A pane target takes no `=`: tmux does not parse one there, and silently answers nothing.
const display = ({ exec, target, format }: Target & { format: string }): string | undefined =>
  output({
    exec,
    command: "tmux",
    args: ["display-message", "-p", "-t", target, format],
  })?.trim() || undefined;

/** tmux runs the harness as the pane's own process, so this is the harness's pid too. */
export const panePid = (target: Target) => display({ ...target, format: "#{pane_pid}" });
/** Where the session was started, whatever the pane has moved to since. */
export const sessionPath = (target: Target) => display({ ...target, format: "#{session_path}" });
export const paneCommand = (target: Target) =>
  display({ ...target, format: "#{pane_current_command}" });

export const capturePane = ({ exec, target }: Target): string =>
  output({ exec, command: "tmux", args: ["capture-pane", "-p", "-t", target] }) ?? "";

export const isLive = ({ harness, ...target }: Target & { harness: Harness }): boolean =>
  harness.runsIn({ exec: target.exec, pid: panePid(target) });

export interface NewSession {
  session: string;
  dir: string;
  argv: string[];
}

export const newSession = ({ exec, session, dir, argv }: { exec: Exec } & NewSession): RunResult =>
  exec.run({ command: "tmux", args: ["new-session", "-d", "-s", session, "-c", dir, ...argv] });

/** tmux's own words for why it refused, when it gave any. */
export const tmuxWhy = (result: RunResult) => result.stderr.trim() || `exit ${result.code}`;

export interface Pane {
  path: string;
  pid: string;
  session: string;
}

export const panes = (exec: Exec): Pane[] =>
  linesOf(
    output({
      exec,
      command: "tmux",
      args: ["list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_pid}\t#{session_name}"],
    })
  ).map((line) => {
    const [path = "", pid = "", session = ""] = line.split("\t");
    return { path: path && resolvedPath(path), pid, session };
  });

/** Any session name counts: the point is to see one this tool did not start. */
export function agentPaneAt({
  exec,
  dir,
  harness,
  table = panes(exec),
  except,
}: {
  exec: Exec;
  dir: string;
  harness: Harness;
  table?: Pane[];
  except?: string;
}): string | undefined {
  const resolved = resolvedPath(dir);
  return table.find(
    (pane) =>
      pane.path === resolved && pane.session !== except && harness.runsIn({ exec, pid: pane.pid })
  )?.session;
}

const parentPid = ({ exec, pid }: { exec: Exec; pid: string }): string | undefined =>
  output({ exec, command: "ps", args: ["-o", "ppid=", "-p", pid] })?.trim() || undefined;

const INIT = ["0", "1"];

/** The session of ours this process descends from, which a desktop pane never does. */
export function ownSessionOf({
  exec,
  pid,
  table = panes(exec),
}: {
  exec: Exec;
  pid: string | undefined;
  table?: Pane[];
}): string | undefined {
  const ours = new Map(
    table.filter((pane) => pane.pid && isOurs(pane.session)).map((pane) => [pane.pid, pane.session])
  );
  if (!ours.size) return undefined;
  const seen = new Set<string>();
  let current = pid;
  while (current && !INIT.includes(current) && !seen.has(current)) {
    const session = ours.get(current);
    if (session) return session;
    seen.add(current);
    current = parentPid({ exec, pid: current });
  }
  return undefined;
}
