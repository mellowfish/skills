/**
 * Where things live, from the environment. Read once per run and passed down, so nothing below
 * reaches for `process.env` or the real home directory on its own and every test can redirect it.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Harness, loadHarness } from "./harness/index.ts";

export class SessionsError extends Error {}

export interface Config {
  home: string;
  /** The environment a launched or queried harness inherits, before any account adjusts it. */
  env: NodeJS.ProcessEnv;
  /** The agent CLI sessions run: its binary, records and every fact specific to it. */
  harness: Harness;
  /** The named roots folders are found under (`roots.ts`). */
  rootsFile: string;
  /** Which logins sessions may launch on (`accounts.ts`); absent means one implicit account. */
  accountsFile: string;
  /** Run before a new worktree's session launches, when present and executable (`hook.ts`). */
  worktreeCreatedHook: string;
  /** This install's launcher, the file `setup --link` links onto PATH. */
  launcher: string;
  /**
   * Folders meant to have a primary session (`roster.ts`). Other local tooling may read it to find
   * a folder's session.
   */
  rosterFile: string;
  /** Where a session reaping itself and the process doing it leave each other word (`selfReap.ts`). */
  selfReapDir: string;
  /** A line for each self-reap that was anything but a clean one of merged work. */
  selfReapLog: string;
  /**
   * How long a pass waits after its launches before checking each session is still up. A session
   * that cannot start — no conversation for --continue, a bad flag — exits within a couple of
   * seconds, and tmux drops the session with it.
   */
  settleMs: number;
  /**
   * How long the sessions a bulk restart or resume launched are watched for a late archive
   * (`watch.ts`). The latest seen came 172 seconds after its launch.
   */
  watchMs: number;
  /** The last such watch: what it is watching, and how it ended. */
  watchFile: string;
}

/** A wait in milliseconds from the environment, or its default; 0 skips the wait. */
function waitMs({ raw, fallback }: { raw: string | undefined; fallback: number }): number {
  const milliseconds = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : fallback;
}

/** The launcher beside `sessions.ts`, one folder up from here. */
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

/**
 * LOAD-BEARING. These prefixes are the authorization boundary: they are the only way the tool
 * discovers its sessions, and every verb that kills one refuses a name outside them, so a typo
 * cannot reach an unrelated tmux session. A primary verb never acts on a `wts-` session or the
 * reverse. Changing a value while sessions are live orphans them.
 */
export const PRIMARY_PREFIX = "ps";
export const WORKTREE_PREFIX = "wts";
/** Every prefix this tool names its tmux sessions with. */
export const OUR_PREFIXES = [PRIMARY_PREFIX, WORKTREE_PREFIX];

/** tmux forbids `.` and `:` in session names, and a folder's name may hold either. */
export function sanitize(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}
