/**
 * tmux, read-only. Killing and creating sessions belongs to the verbs, behind the prefix guard.
 *
 * Facts this rests on:
 *  - tmux runs the harness as the pane's own process, so a pane's pid IS the harness's pid.
 *    Liveness is read from that pid's argv, by the harness, never from `pane_current_command`,
 *    which a harness may overwrite with a process title of its own.
 *  - If the harness exits, tmux tears down the pane and the session with it, so dead husks do not
 *    accumulate.
 *  - Pane queries take no `=` exact-match prefix: display-message takes a *pane* target, where
 *    `=` does not parse and silently yields nothing. Session targets (has-session, kill-session)
 *    keep theirs, since exactness matters there.
 */
import { type Exec, output } from "./exec.ts";
import type { Harness } from "./harness/index.ts";
import { resolvedPath } from "./worktreeSupport.ts";

/** Our sessions under one prefix, by name. */
export function listSessions({ exec, prefix }: { exec: Exec; prefix: string }): string[] {
  const out =
    output({ exec, command: "tmux", args: ["list-sessions", "-F", "#{session_name}"] }) ?? "";
  return out.split("\n").filter((session) => session.startsWith(`${prefix}-`));
}

export function hasSession({ exec, name }: { exec: Exec; name: string }): boolean {
  return exec.run({ command: "tmux", args: ["has-session", "-t", `=${name}`] }).code === 0;
}

function display({ exec, target, format }: { exec: Exec; target: string; format: string }): string {
  return (
    output({ exec, command: "tmux", args: ["display-message", "-p", "-t", target, format] }) ?? ""
  ).trim();
}

/** The pane's pid, or "" when there is no such session. */
export const panePid = ({ exec, target }: { exec: Exec; target: string }) =>
  display({ exec, target, format: "#{pane_pid}" });
export const panePath = ({ exec, target }: { exec: Exec; target: string }) =>
  display({ exec, target, format: "#{pane_current_path}" });
/** Where the session was started — its `-c` directory, whatever the pane has cd'd to since. */
export const sessionPath = ({ exec, target }: { exec: Exec; target: string }) =>
  display({ exec, target, format: "#{session_path}" });
export const paneCommand = ({ exec, target }: { exec: Exec; target: string }) =>
  display({ exec, target, format: "#{pane_current_command}" });

export function capturePane({ exec, target }: { exec: Exec; target: string }): string {
  return output({ exec, command: "tmux", args: ["capture-pane", "-p", "-t", target] }) ?? "";
}

/** Liveness from the pane process's argv, not from pane_current_command (see the header). */
export function isLive({
  exec,
  target,
  harness,
}: {
  exec: Exec;
  target: string;
  harness: Harness;
}): boolean {
  return harness.runsIn({ exec, pid: panePid({ exec, target }) });
}

export interface Pane {
  path: string;
  pid: string;
  session: string;
}

/** Every pane on the server, any session name. */
export function panes(exec: Exec): Pane[] {
  const out =
    output({
      exec,
      command: "tmux",
      args: ["list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_pid}\t#{session_name}"],
    }) ?? "";
  return out
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [path, pid, session] = line.split("\t");
      // Resolved once here, so a folder named through a symlink matches tmux's physical path.
      return { path: path ? resolvedPath(path) : "", pid: pid ?? "", session: session ?? "" };
    });
}

/**
 * The tmux session of any pane sitting in this directory whose process is the harness.
 *
 * It looks past the prefixes on purpose — the point is to notice a session this tool did not
 * start — which is safe because it is read-only. It backs up a registry lookup by cwd: a session
 * started seconds ago may not be registered yet, and that window is exactly when a sweep would
 * otherwise start a second session in a directory that already has one.
 */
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

/** The parent of a pid, or "" when there is none or `ps` cannot say. */
export function parentPid({ exec, pid }: { exec: Exec; pid: string }): string {
  return (output({ exec, command: "ps", args: ["-o", "ppid=", "-p", pid] }) ?? "").trim();
}

/**
 * The session of ours whose pane process is this pid or one of its ancestors, or undefined.
 *
 * A session that enters a worktree from inside stays the process tmux started in the main
 * checkout, so the registry reports a session in the worktree that looks like one this tool did
 * not start. Walking up the process tree tells the two apart: a desktop pane never descends from a
 * `ps-`/`wts-` pane (once seen as a primary session showing up in another repo's pane list).
 */
export function ownSessionOf({
  exec,
  pid,
  prefixes,
  table = panes(exec),
}: {
  exec: Exec;
  pid: string;
  prefixes: string[];
  table?: Pane[];
}): string | undefined {
  const ours = new Map<string, string>();
  for (const pane of table)
    if (pane.pid && isOurs({ session: pane.session, prefixes })) ours.set(pane.pid, pane.session);
  if (!ours.size) return undefined;
  const seen = new Set<string>();
  // Bounded by the seen set, so a `ps` that answers in a loop cannot hang the walk.
  for (
    let at = pid;
    at && at !== "0" && at !== "1" && !seen.has(at);
    at = parentPid({ exec, pid: at })
  ) {
    const session = ours.get(at);
    if (session) return session;
    seen.add(at);
  }
  return undefined;
}

/** Whether a tmux session is one of ours, by its prefix. */
export const isOurs = ({ session, prefixes }: { session: string; prefixes: string[] }) =>
  prefixes.some((prefix) => session.startsWith(`${prefix}-`));
