import { type Context } from "../machine/context.ts";
import { isUsablePrimaryName, isWorktreeSession, primarySession } from "../machine/names.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { info } from "../machine/report.ts";
import { isFolder } from "../machine/roots.ts";
import { hasSession, sessionPath, tmuxWhy } from "../machine/tmux.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

interface Names {
  from: string;
  to: string;
}

function checkNames({ from: typed, to: wanted }: Names): Result<Names, Refusal> {
  const worktree = [typed, wanted].find(isWorktreeSession);
  if (worktree) return refuse({ reason: "RENAME_WORKTREE", session: worktree });
  const [from, to] = [primarySession(typed), primarySession(wanted)];
  if (!isUsablePrimaryName(to))
    return refuse({ reason: "SESSION_NAME_INVALID", verb: "rename", typed: wanted });
  return from === to ? refuse({ reason: "RENAME_TO_ITSELF", session: from }) : ok({ from, to });
}

function renameLive({ context: { exec }, from, to }: { context: Context } & Names) {
  const result = exec.run({ command: "tmux", args: ["rename-session", "-t", `=${from}`, to] });
  return result.code === 0
    ? ok<void, Refusal>()
    : refuse({ reason: "RENAME_FAILED", session: from, detail: tmuxWhy(result) });
}

function renameOnRoster({
  context: { exec, config, roster },
  from,
  to,
}: { context: Context } & Names) {
  if (roster.bySession(from)) return roster.rename({ from, to });
  const dir = sessionPath({ exec, target: to });
  if (dir && isFolder({ config, dir })) roster.upsert({ dir, session: to });
}

export function renameSession({
  context,
  dry,
  ...typed
}: { context: Context; dry: boolean } & Names): Result<void, Refusal> {
  const { exec, roster } = context;
  return safeTry<void, Refusal>(function* () {
    const { from, to } = yield* checkNames(typed);
    const live = hasSession({ exec, name: from });
    if (!live && !roster.bySession(from))
      return refuse({ reason: "RENAME_UNKNOWN", session: from });
    if (roster.bySession(to) || hasSession({ exec, name: to }))
      return refuse({ reason: "RENAME_TAKEN", session: to });
    if (!dry) {
      if (live) yield* renameLive({ context, from, to });
      renameOnRoster({ context, from, to });
    }
    const note = live ? "" : " (not running: on the roster only)";
    info({ context, text: `${dry ? "would rename" : "renamed"} ${from} to ${to}${note}` });
    return ok();
  });
}
