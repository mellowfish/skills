import { existsSync, readFileSync } from "node:fs";
import { type Harness } from "../harness/index.ts";
import { type Exec } from "../lib/exec.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Config } from "./config.ts";
import { type Refusal, type RefusalOf, refuse } from "./refusal.ts";

export interface Account {
  name: string;
  dir: string;
}

export interface Accounts {
  /** No map: sessions inherit the environment's login, and nothing about accounts is shown. */
  implicit: boolean;
  file: string;
  list: [Account, ...Account[]];
}

function parseAccount({
  line,
  at,
  home,
}: {
  line: string;
  at: string;
  home: string;
}): Result<Account, Refusal> {
  const tab = line.indexOf("\t");
  if (tab < 0) return refuse({ reason: "ACCOUNT_LINE_MALFORMED", at });
  const name = line.slice(0, tab);
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return refuse({ reason: "ACCOUNT_NAME_INVALID", at, name });
  const dir = line
    .slice(tab + 1)
    .replace(/^~(?=\/|$)/, () => home)
    .replace(/\/$/, "");
  return dir.startsWith("/")
    ? ok({ name, dir })
    : refuse({ reason: "ACCOUNT_DIR_NOT_ABSOLUTE", at, name });
}

function readMap({ file, home }: { file: string; home: string }): Result<Accounts, Refusal> {
  return safeTry<Accounts, Refusal>(function* () {
    const list: Account[] = [];
    for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
      if (/^\s*(#|$)/.test(line)) continue;
      const at = `${file}:${index + 1}`;
      const account = yield* parseAccount({ line: line.replace(/\r$/, ""), at, home });
      if (list.some(({ name }) => name === account.name))
        return refuse({ reason: "ACCOUNT_LISTED_TWICE", at, name: account.name });
      list.push(account);
    }
    const [first, ...others] = list;
    return first
      ? ok({ implicit: false, file, list: [first, ...others] })
      : refuse({ reason: "NO_ACCOUNTS", file });
  });
}

export function loadAccounts({
  accountsFile: file,
  harness,
  home,
}: Pick<Config, "accountsFile" | "harness" | "home">): Result<Accounts, Refusal> {
  if (existsSync(file)) return readMap({ file, home });
  return ok({
    implicit: true,
    file,
    list: [{ name: "default", dir: harness.defaultAccountDir() }],
  });
}

export const accountDir = ({
  accounts,
  name,
}: {
  accounts: Accounts;
  name: string;
}): string | undefined => accounts.list.find((account) => account.name === name)?.dir;

/** What putting a process on an account changes in its environment. */
export interface AccountEnv {
  unset: string[];
  set: Record<string, string>;
}

/** `name` comes from `resolveAccount`, so one the map lacks is a bug. */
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
  if (dir === undefined) throw new Error(`unknown account '${name}'`);
  return harness.accountEnv(dir);
}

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

/** `env` rather than `tmux new-session -e`, which can set a variable but not remove one. */
export function envWords({ unset, set }: AccountEnv): string[] {
  const words = [
    ...unset.flatMap((name) => ["-u", name]),
    ...Object.entries(set).map(([name, value]) => `${name}=${value}`),
  ];
  return words.length ? ["env", ...words] : [];
}

export interface AccountChoice {
  account: string;
  from: string;
}

export interface AccountSources {
  explicit?: string;
  remembered?: string;
  rememberedFrom?: string;
  dir: string;
}

function chooseAccount({
  accounts,
  exec,
  explicit,
  remembered,
  rememberedFrom = "the remembered account",
  dir,
}: { accounts: Accounts; exec: Exec } & AccountSources): AccountChoice {
  if (explicit) return { account: explicit, from: "--account" };
  // An entry left from when there was a map must not make a run without one fail.
  if (remembered && !accounts.implicit) return { account: remembered, from: rememberedFrom };
  const args = ["-C", dir, "config", "--get", "sessions.account"];
  const asked = exec.run({ command: "git", args });
  const configured = asked.code === 0 && asked.stdout.trim();
  if (configured) return { account: configured, from: "git config sessions.account" };
  return {
    account: accounts.list[0].name,
    from: accounts.implicit ? "no account map" : `first line of ${accounts.file}`,
  };
}

/** A name the map lacks never falls through to the next source, which is another subscription. */
export function resolveAccount({
  accounts,
  ...sources
}: { accounts: Accounts; exec: Exec } & AccountSources): Result<
  AccountChoice,
  RefusalOf<"ACCOUNT_UNKNOWN">
> {
  const choice = chooseAccount({ accounts, ...sources });
  if (accountDir({ accounts, name: choice.account }) !== undefined) return ok(choice);
  const known = accounts.implicit ? undefined : accounts.list.map((account) => account.name);
  return refuse({ reason: "ACCOUNT_UNKNOWN", ...choice, file: accounts.file, known });
}
