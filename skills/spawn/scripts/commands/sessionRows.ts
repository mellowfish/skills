import { type RemoteState } from "../harness/index.ts";
import {
  type Worktree,
  branchAt,
  branchPointingAt,
  isGit,
  isMainCheckout,
  shortSha,
} from "../lib/git.ts";
import { resolvedPath, samePath } from "../lib/paths.ts";
import { type AccountChoice } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { nameFor } from "../machine/folders.ts";
import { bareSession, labelOf, worktreeSessionFor } from "../machine/names.ts";
import { type RefusalOf, describeRefusal } from "../machine/refusal.ts";
import { type Occupant, occupantAt, versionColumn } from "../machine/registry.ts";
import { allFolders, isFolder } from "../machine/roots.ts";
import {
  type Pane,
  hasSession,
  ownSessionOf,
  panePid,
  panes,
  primarySessions,
  sessionPath,
} from "../machine/tmux.ts";
import { primaryAccountChoice } from "../primary/start.ts";
import { type Target } from "../primary/targets.ts";
import { type Result } from "../shared/result.ts";
import { worktreeAccount } from "../worktree/account.ts";
import { labelForWorktree } from "../worktree/labels.ts";

/** `list --json` prints these as they are. */
export interface ListRow {
  kind: "primary" | "worktree";
  /** What `--dir` takes: the primary's folder, or a worktree's repo. */
  folder: string;
  repoDir: string;
  /** The worktree's label. */
  worktree: string | null;
  /** The session here, or the one a start would make. */
  session: string;
  dir: string;
  /** held: one of our sessions, started elsewhere, has moved in; pane: one we did not start. */
  state: "up" | "held" | "pane" | "down";
  onRoster?: boolean;
  /** A primary row that is there only to hold a repo's worktrees. */
  forWorktrees?: boolean;
  pid: string;
  /** The account it runs on or, with `accountChosen`, the one a start would choose. */
  account: string;
  accountChosen: boolean;
  accountError?: string;
  remote: RemoteState;
  version: string;
  versionStale: boolean;
  status: string;
  waitingFor: string;
  cleared: boolean;
  branch: string;
  otherName?: string;
  heldBy?: string;
  /** The label of the worktree this session has moved into. */
  enteredWorktree?: string;
  /** Sessions in the checkout beyond this row's. */
  othersInCheckout: number;
  detached?: boolean;
  residue?: boolean;
}

/** A row group's folder: what `--dir` takes to name it, and where it is. */
export interface Home {
  folder: string;
  dir: string;
}

/** What runs in a checkout: our own session there, else whoever else holds it. */
interface Holder {
  state: ListRow["state"];
  pid?: string;
  tmuxSession?: string;
  occupant?: Occupant;
}

const heldBy = (occupant: Occupant | undefined): Holder =>
  occupant
    ? { state: occupant.ours ? "held" : "pane", pid: occupant.pid, occupant }
    : { state: "down" };

type Live = Pick<
  ListRow,
  "pid" | "account" | "remote" | "version" | "versionStale" | "status" | "waitingFor" | "cleared"
>;

const NOTHING_RUNNING: Live = {
  pid: "",
  account: "",
  remote: "-",
  version: "-",
  versionStale: false,
  status: "-",
  waitingFor: "",
  cleared: false,
};

function liveFields({
  context: { exec, config, accounts, registry },
  holder: { state, pid, tmuxSession },
  installed,
}: {
  context: Context;
  holder: Holder;
  installed: string;
}): Live {
  if (state === "down") return NOTHING_RUNNING;
  const { harness } = config;
  const agent = registry.byPid(pid);
  const session = { exec, accounts, registry, pid, tmuxSession };
  const version = versionColumn({ version: harness.sessionVersion(session), installed });
  return {
    pid: pid ?? "",
    account: agent?.account ?? "",
    remote: harness.remote(session),
    version,
    versionStale: version.endsWith("*"),
    status: registry.status(pid),
    waitingFor: agent?.waitingFor ?? "",
    cleared: harness.cleared({ accounts, registry, pid }),
  };
}

/** Marked as chosen, so it is not read as a claim about a live process. */
function chosenAccount(
  choice: Result<AccountChoice, RefusalOf<"ACCOUNT_UNKNOWN">>
): Pick<ListRow, "account" | "accountChosen" | "accountError"> {
  return choice.match<Pick<ListRow, "account" | "accountChosen" | "accountError">>(
    ({ account }) => ({ account, accountChosen: true }),
    (refusal) => ({
      account: refusal.account,
      accountChosen: true,
      accountError: describeRefusal(refusal),
    })
  );
}

function othersIn({
  context: { registry },
  dir,
  holder: { state, pid },
}: {
  context: Context;
  dir: string;
  holder: Holder;
}): number {
  const others = dir ? registry.inCwd({ dir, exceptPid: pid }).length : 0;
  return Math.max(0, state === "pane" || state === "held" ? others - 1 : others);
}

type Identity = Pick<
  ListRow,
  "kind" | "folder" | "repoDir" | "worktree" | "session" | "dir" | "onRoster"
>;

function rowFor({
  context,
  identity,
  holder,
  installed,
  chooseAccount,
  branch,
}: {
  context: Context;
  identity: Identity;
  holder: Holder;
  installed: string;
  chooseAccount: () => Result<AccountChoice, RefusalOf<"ACCOUNT_UNKNOWN">>;
  branch: string;
}): ListRow {
  const { occupant } = holder;
  const live = liveFields({ context, holder, installed });
  const { pid, account, ...rest } = live;
  const chooses = !context.accounts.implicit && !account;
  return {
    ...identity,
    state: holder.state,
    pid,
    account,
    accountChosen: false,
    ...rest,
    branch,
    othersInCheckout: othersIn({ context, dir: identity.dir, holder }),
    ...(occupant && { otherName: occupant.name, heldBy: occupant.ours }),
    ...(chooses && chosenAccount(chooseAccount())),
  };
}

/** A folder never started shares its would-be name with one that was, which is not its session. */
function holdsSession({ context, dir, session }: { context: Context } & Target): boolean {
  const { exec, roster } = context;
  if (!hasSession({ exec, name: session })) return false;
  const at = roster.bySession(session)?.dir ?? sessionPath({ exec, target: session });
  return !at || !dir || samePath(at, dir);
}

function primaryHolder({ context, dir, session }: { context: Context } & Target): Holder {
  const { exec, registry } = context;
  if (holdsSession({ context, dir, session }))
    return { state: "up", pid: panePid({ exec, target: session }), tmuxSession: session };
  const [other] = dir ? registry.inCwd({ dir }) : [];
  if (!other) return { state: "down" };
  const { pid, name = "-" } = other;
  return heldBy({ pid, name, ours: ownSessionOf({ exec, pid }) });
}

export function primaryRow({
  context,
  target: { dir, session },
  installed,
}: {
  context: Context;
  target: Target;
  installed: string;
}): ListRow {
  const { exec, roster } = context;
  return rowFor({
    context,
    identity: {
      kind: "primary",
      folder: dir ? nameFor({ context, dir }) : "?",
      repoDir: dir,
      worktree: null,
      session,
      dir,
      onRoster: roster.byDir(dir) !== undefined,
    },
    holder: primaryHolder({ context, dir, session }),
    installed,
    chooseAccount: () => primaryAccountChoice({ context, dir }),
    branch: branchAt({ exec, dir }),
  });
}

/** The roster, then live sessions not on it, then strangers' folders, then the rest if asked. */
export function primaryRows({
  context,
  available,
}: {
  context: Context;
  available: boolean;
}): ListRow[] {
  const { exec, config, registry, roster, roots } = context;
  const targets: Target[] = roster.primaries().map(({ dir, session }) => ({ dir, session }));
  const isListed = (dir: string) => targets.some((target) => samePath(target.dir, dir));
  for (const session of primarySessions(exec).sort()) {
    const dir = sessionPath({ exec, target: session }) ?? "";
    const isKnown = targets.some((target) => target.session === session);
    if (!isKnown && !(dir && isListed(dir))) targets.push({ dir, session });
  }
  const add = (dir: string) => {
    if (!isListed(dir)) targets.push({ dir, session: bareSession(dir) });
  };
  const occupied = new Set(registry.agents.flatMap(({ cwd }) => (cwd ? [cwd] : [])));
  // A linked worktree is a git checkout too, and has a row of its own.
  const isPrimaryFolder = (dir: string) =>
    isFolder({ config, dir }) && (isMainCheckout(dir) || !isGit(dir));
  [...occupied].sort().filter(isPrimaryFolder).forEach(add);
  if (available) allFolders({ config, roots }).forEach(({ dir }) => add(dir));
  const installed = config.harness.installedVersion(exec);
  return targets.map((target) => primaryRow({ context, target, installed }));
}

/** What every worktree row of one listing shares. */
export interface Listing {
  context: Context;
  installed: string;
  /** The `wts-` session started at each path. */
  sessionAt: Map<string, string>;
  table: Pane[];
}

export const newListing = ({
  context,
  sessionAt,
}: Pick<Listing, "context" | "sessionAt">): Listing => ({
  context,
  installed: context.config.harness.installedVersion(context.exec),
  sessionAt,
  table: panes(context.exec),
});

function detachedText({
  context: { exec },
  worktree: { path, head },
}: {
  context: Context;
  worktree: Worktree;
}): string {
  const at = branchPointingAt({ exec, dir: path });
  return `(detached ${at ? `-> ${at}` : shortSha(head)})`;
}

export function worktreeRow({
  context,
  installed,
  sessionAt,
  table,
  repo,
  worktree,
}: Listing & { repo: Home; worktree: Worktree }): ListRow {
  const { exec, config, registry } = context;
  const { harness } = config;
  const { path: dir, branch } = worktree;
  const up = sessionAt.get(resolvedPath(dir));
  const label = up ? labelOf(up) : labelForWorktree({ exec, harness, dir, branch });
  const row = rowFor({
    context,
    identity: {
      kind: "worktree",
      folder: repo.folder,
      repoDir: repo.dir,
      worktree: label,
      session: up ?? worktreeSessionFor(label),
      dir,
    },
    holder: up
      ? { state: "up", pid: panePid({ exec, target: up }), tmuxSession: up }
      : heldBy(occupantAt({ exec, registry, dir, harness, table })),
    installed,
    chooseAccount: () => worktreeAccount({ context, worktree: dir }),
    branch: branch ?? detachedText({ context, worktree }),
  });
  return { ...row, detached: !branch, residue: !isGit(dir) };
}
