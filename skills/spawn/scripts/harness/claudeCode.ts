import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Exec, output } from "../lib/exec.ts";
import { isExecutable } from "../lib/paths.ts";
import { type AccountEnv } from "../machine/accounts.ts";
import { loadAgents, recordDirs, recordedName } from "./agents.ts";
import { type Harness, type LaunchLine } from "./index.ts";
import { approveIncludes, warnUntrusted } from "./preLaunch.ts";
import { remoteControlState } from "./remoteControl.ts";
import { canContinue, sessionCleared } from "./transcripts.ts";
import { turnMark, turnSince } from "./turns.ts";
import { installedVersion, sessionVersion } from "./versions.ts";

export function claudeCode({ env, home }: { env: NodeJS.ProcessEnv; home: string }): Harness {
  const bin = env.SESSIONS_CLAUDE || join(home, ".local", "bin", "claude");
  const override = env.SESSIONS_RECORDS;
  const accountEnv = (dir: string) => configDirEnv({ dir, home });
  return {
    name: "claude",
    bin,
    marker: "CLAUDE.md",
    briefPath: ".claude/session-brief.md",
    worktreeRoot: ".claude/worktrees",
    branchPrefix: "claude/",
    restartNote:
      "Desktop may show restarted sessions as archived for a couple of minutes; most self-heal",
    notRunnable: () =>
      isExecutable(bin) ? undefined : `claude not executable at ${bin} — set SESSIONS_CLAUDE`,
    stablePath: marketplaceCopy,
    lockReason,
    defaultAccountDir: () => env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    accountEnv,
    agents: (options) => loadAgents({ ...options, env, bin, accountEnv }),
    runsIn: (options) => runsClaude({ ...options, bin }),
    launchArgv: (line) => launchArgv({ ...line, bin }),
    canContinue,
    cleared: ({ accounts, registry, pid }) =>
      sessionCleared({ accounts, sessionId: registry.sessionRecord(pid).sessionId }),
    turnMark,
    turnSince,
    remote: remoteControlState,
    sessionVersion,
    installedVersion: (exec) => installedVersion({ exec, claudeBin: bin }),
    recordedName: ({ accounts, dir: repoDir, prefix }) =>
      recordedName({ dirs: recordDirs({ override, accounts }), repoDir, prefix }),
    prepareWorktree({ context, worktree, account, session }) {
      approveIncludes({ context, worktree, account });
      warnUntrusted({ context, dir: worktree, account, session });
    },
    warnUnattended: warnUntrusted,
  };
}

/** From its arguments: Claude overwrites tmux's `pane_current_command` with its version. */
function runsClaude({ exec, pid, bin }: { exec: Exec; pid: string | undefined; bin: string }) {
  if (!pid) return false;
  const args = output({ exec, command: "ps", args: ["-o", "args=", "-p", pid] });
  return args?.includes(bin) ?? false;
}

/** The marketplace clone's copy keeps its path, where an update leaves the plugin cache's behind. */
export function marketplaceCopy(launcher: string): string | undefined {
  const [, plugins, marketplace, path] =
    /^(.*\/plugins)\/cache\/([^/]+)\/[^/]+\/[^/]+\/(.+)$/.exec(launcher) ?? [];
  if (!plugins || !marketplace || !path) return undefined;
  const copy = join(plugins, "marketplaces", marketplace, path);
  return existsSync(copy) ? copy : undefined;
}

/** Unset for the default folder: set to it, Claude reads a different and logged-out install. */
const configDirEnv = ({ dir, home }: { dir: string; home: string }): AccountEnv =>
  dir === join(home, ".claude")
    ? { unset: ["CLAUDE_CONFIG_DIR"], set: {} }
    : { unset: [], set: { CLAUDE_CONFIG_DIR: dir } };

// Never one Claude Code would write itself, or it deletes the worktree under a live session.
const lockReason = (session: string) => `worktree-session: live tmux session ${session}`;

const launchArgv = ({
  bin,
  name,
  continueConversation,
  extra,
  prompt,
}: { bin: string } & LaunchLine): string[] => [
  bin,
  "--remote-control",
  name,
  "--name",
  name,
  ...(continueConversation ? ["--continue"] : []),
  ...extra,
  // Without `--`, a forwarded flag that takes several values would take the prompt as one more.
  ...(prompt ? ["--", prompt] : []),
];
