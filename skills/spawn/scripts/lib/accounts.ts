/**
 * Accounts. An account is a harness config folder: the session registry, transcripts and session
 * records are all scoped to one, so every launch has to say which it runs on and every lookup has
 * to ask all of them. The map is one `name<TAB>folder` line per account, per machine, never
 * committed; its first line is the fallback for a repo whose git config names none.
 *
 * NO MAP MEANS THE OLD BEHAVIOUR, EXACTLY. There is then one implicit account, `default`, and
 * nothing is passed to the harness on its behalf: the session inherits whatever environment
 * selects its folder, the way it always has; the roster keeps two columns; listings carry no
 * account. Everything account-specific is gated on `implicit`.
 *
 * The map is the tool's; what an account changes in a process's environment is the harness's.
 */
import { existsSync, readFileSync } from "node:fs";
import { type Config, SessionsError } from "./config.ts";
import { type Exec, output } from "./exec.ts";
import type { Harness } from "./harness/index.ts";

export interface Account {
  name: string;
  dir: string;
}

export interface Accounts {
  implicit: boolean;
  file: string;
  list: Account[];
}

export function loadAccounts(config: Config): Accounts {
  const file = config.accountsFile;
  if (!existsSync(file)) {
    return {
      implicit: true,
      file,
      list: [{ name: "default", dir: config.harness.defaultAccountDir() }],
    };
  }
  const list: Account[] = [];
  const lines = readFileSync(file, "utf8").split("\n");
  // A trailing newline leaves one empty element that is not a line of the file.
  if (lines.at(-1) === "") lines.pop();
  lines.forEach((raw, index) => {
    const at = `${file}:${index + 1}`;
    const line = raw.replace(/\r$/, "");
    if (/^\s*(#|$)/.test(line)) return;
    const tab = line.indexOf("\t");
    if (tab < 0) throw new SessionsError(`${at}: expected name<TAB>config-folder`);
    const name = line.slice(0, tab);
    let dir = line.slice(tab + 1);
    if (!/^[A-Za-z0-9_-]+$/.test(name))
      throw new SessionsError(`${at}: bad account name '${name}'`);
    if (dir === "~" || dir.startsWith("~/")) dir = config.home + dir.slice(1);
    if (dir.endsWith("/")) dir = dir.slice(0, -1);
    if (!dir.startsWith("/"))
      throw new SessionsError(`${at}: folder for '${name}' must be absolute or ~/…`);
    if (list.some((account) => account.name === name))
      throw new SessionsError(`${at}: account '${name}' is listed twice`);
    list.push({ name, dir });
  });
  if (list.length === 0)
    throw new SessionsError(`${file} lists no accounts — add one, or delete the file`);
  return { implicit: false, file, list };
}

/** The folder for an account name, or undefined for a name the map lacks. */
export function accountDir({
  accounts,
  name,
}: {
  accounts: Accounts;
  name: string;
}): string | undefined {
  return accounts.list.find((account) => account.name === name)?.dir;
}

/** What putting a process on an account changes in its environment. */
export interface AccountEnv {
  unset: string[];
  set: Record<string, string>;
}

/**
 * The environment change that puts a process on an account: nothing for the implicit account,
 * which inherits, and otherwise whatever the harness says selects that folder.
 */
export function accountEnv({
  accounts,
  name,
  harness,
}: {
  accounts: Accounts;
  name: string;
  harness: Pick<Harness, "accountEnv">;
}): AccountEnv {
  if (accounts.implicit) return { unset: [], set: {} };
  const dir = accountDir({ accounts, name });
  if (dir === undefined) throw new SessionsError(`unknown account '${name}'`);
  return harness.accountEnv(dir);
}

/** A child environment with the account's change applied, for `Exec`. */
export function applyEnv({
  base,
  change,
}: {
  base: NodeJS.ProcessEnv;
  change: AccountEnv;
}): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const name of change.unset) delete env[name];
  return Object.assign(env, change.set);
}

/**
 * The leading `env` words of a tmux command line, empty when nothing changes.
 *
 * `env` rather than `tmux new-session -e`, because -e can set a variable but not remove one — and
 * the tmux server's own environment is whatever the shell that first started it had, which is how
 * a work account's folder once ended up under a personal repo's session. `env` execs, so the pane
 * pid is still the harness's.
 */
export function envWords(change: AccountEnv): string[] {
  if (change.unset.length === 0 && Object.keys(change.set).length === 0) return [];
  return [
    "env",
    ...change.unset.flatMap((name) => ["-u", name]),
    ...Object.entries(change.set).map(([name, value]) => `${name}=${value}`),
  ];
}

export type AccountChoice =
  { ok: true; account: string; from: string } | { ok: false; error: string };

/**
 * Choose the account for a launch: `--account`, else the remembered one, else the repo's
 * `sessions.account` git config, else the map's first line.
 *
 * A name the map lacks is an error. It never falls through to the next source instead: a typo
 * silently launching on the other subscription is the one failure the map exists to rule out.
 */
export function resolveAccount({
  accounts,
  exec,
  ...options
}: {
  accounts: Accounts;
  exec: Exec;
  explicit?: string;
  remembered?: string;
  rememberedFrom?: string;
  dir: string;
}): AccountChoice {
  // Nothing can be remembered with one account, and an entry left behind from when there was a
  // map must not make a map-less run fail.
  const remembered = accounts.implicit ? "" : (options.remembered ?? "");
  let account: string;
  let from: string;
  const fromGit = () =>
    output({
      exec,
      command: "git",
      args: ["-C", options.dir, "config", "--get", "sessions.account"],
    })?.trim() ?? "";
  let git: string;
  if (options.explicit) {
    account = options.explicit;
    from = "--account";
  } else if (remembered) {
    account = remembered;
    from = options.rememberedFrom ?? "the remembered account";
  } else if ((git = fromGit())) {
    account = git;
    from = "git config sessions.account";
  } else {
    account = accounts.list[0]!.name;
    from = accounts.implicit ? "no account map" : `first line of ${accounts.file}`;
  }
  if (accountDir({ accounts, name: account }) !== undefined) return { ok: true, account, from };
  const error = accounts.implicit
    ? `unknown account '${account}' (from ${from}) — there is no ${accounts.file}, so the only account is 'default'`
    : `unknown account '${account}' (from ${from}) — ${accounts.file} has: ${accounts.list.map((account) => account.name).join(" ")}`;
  return { ok: false, error };
}
