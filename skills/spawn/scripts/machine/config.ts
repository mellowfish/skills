import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Harness, loadHarness } from "../harness/index.ts";

export interface Config {
  home: string;
  env: NodeJS.ProcessEnv;
  harness: Harness;
  rootsFile: string;
  accountsFile: string;
  worktreeCreatedHook: string;
  launcher: string;
  /** Other local tooling may read it to find a folder's session. */
  rosterFile: string;
  selfReapDir: string;
  selfReapLog: string;
  /** How long a pass waits before checking that what it launched is still up. */
  settleMs: number;
  /** How long a bulk pass's launches are watched for a late archive; 0 turns the watch off. */
  watchMs: number;
  watchFile: string;
}

function waitMs({ raw, fallback }: { raw: string | undefined; fallback: number }): number {
  const milliseconds = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : fallback;
}

const LAUNCHER = join(import.meta.dirname, "..", "sessions");

export function loadConfig({
  env = process.env,
  home = homedir(),
}: { env?: NodeJS.ProcessEnv; home?: string } = {}): Config {
  const configDir = join(home, ".config", "sessions");
  const rosterFile =
    env.SESSIONS_ROSTER || join(home, ".local", "state", "sessions", "roster.jsonl");
  const state = dirname(rosterFile);
  return {
    home,
    env,
    harness: loadHarness({ env, home }),
    rootsFile: join(configDir, "roots"),
    accountsFile: join(configDir, "accounts"),
    worktreeCreatedHook: join(configDir, "hooks", "worktree-created"),
    launcher: LAUNCHER,
    rosterFile,
    selfReapDir: join(state, "self-reap"),
    selfReapLog: join(state, "self-reap.log"),
    watchFile: join(state, "watch.json"),
    settleMs: waitMs({ raw: env.SESSIONS_SETTLE_MS, fallback: 5000 }),
    watchMs: waitMs({ raw: env.SESSIONS_WATCH_MS, fallback: 240_000 }),
  };
}
