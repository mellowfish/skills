import { join } from "node:path";
import { type Exec, output } from "../lib/exec.ts";
import { namesIn, readText, samePath } from "../lib/paths.ts";
import { decodeJson, isNumber, isRecord, isString } from "../lib/shape.ts";
import { type AccountEnv, type Accounts, accountEnv, applyEnv } from "../machine/accounts.ts";
import { type Agent } from "../machine/registry.ts";

const textIn = (value: unknown) => (isString(value) && value ? value : undefined);

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/** A field of the wrong type reads as absent, and an entry with no pid still holds its folder. */
function toAgent({ entry, account }: { entry: Record<string, unknown>; account: string }): Agent {
  const { pid, sessionId, startedAt, status, waitingFor, name, cwd } = entry;
  return {
    pid: isNumber(pid) ? String(pid) : textIn(pid),
    account,
    sessionId: textIn(sessionId),
    startedAt: Number(startedAt) || undefined,
    status: textIn(status),
    waitingFor: textIn(waitingFor),
    name: textIn(name),
    cwd: textIn(cwd),
  };
}

/** One query per account, in that account's environment; one that fails is no sessions. */
export function loadAgents({
  exec,
  env,
  bin,
  accounts,
  accountEnv: envFor,
}: {
  exec: Exec;
  env: NodeJS.ProcessEnv;
  bin: string;
  accounts: Accounts;
  accountEnv: (dir: string) => AccountEnv;
}): Agent[] {
  return accounts.list.flatMap(({ name: account }) => {
    const change = accountEnv({ accounts, name: account, harness: { accountEnv: envFor } });
    const text = output({
      exec,
      command: bin,
      args: ["agents", "--json"],
      env: applyEnv({ base: env, change }),
    });
    const entries: unknown[] = decodeJson({ text: text ?? "[]", is: isList }).unwrapOr([]);
    return entries.filter(isRecord).map((entry) => toAgent({ entry, account }));
  });
}

/** Every account's, since a folder moved to another account keeps its name. */
export const recordDirs = ({
  override,
  accounts,
}: {
  override: string | undefined;
  accounts: Accounts;
}): string[] => (override ? [override] : accounts.list.map(({ dir }) => join(dir, "sessions")));

interface NameRecord {
  cwd: string;
  tmux: string;
  name: string;
  at: number;
}

function readRecord(file: string): NameRecord | undefined {
  const record = decodeJson({ text: readText(file) ?? "", is: isRecord }).unwrapOr(undefined);
  const [cwd, name] = [textIn(record?.cwd), textIn(record?.name)];
  if (!record || !cwd || !name) return undefined;
  const at = Number(record.updatedAt ?? record.startedAt) || 0;
  return { cwd, name, at, tmux: textIn(record.tmux) ?? "" };
}

/** Newest wins. The tmux prefix keeps out a desktop pane that ran in the same folder. */
export function recordedName({
  dirs,
  repoDir,
  prefix,
}: {
  dirs: string[];
  repoDir: string;
  prefix: string;
}): string | undefined {
  return dirs
    .flatMap((dir) => namesIn(dir).map((name) => join(dir, name)))
    .filter((file) => file.endsWith(".json"))
    .map(readRecord)
    .filter((record) => record !== undefined)
    .filter(({ cwd, tmux }) => tmux.startsWith(`${prefix}-`) && samePath(cwd, repoDir))
    .sort((first, second) => first.at - second.at)
    .at(-1)?.name;
}
