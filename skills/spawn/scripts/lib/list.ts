/**
 * `list`: one table over both kinds of session, grouped by folder — the folder's primary row, then
 * its linked worktrees, every one on disk. By default it shows what is on the roster and anything
 * running, so a reboot's casualties and the cleanup queue both show; `--available` adds every
 * folder under the roots with no session, for browsing what to start.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveAccount } from "./accounts.ts";
import { PRIMARY_PREFIX, WORKTREE_PREFIX } from "./config.ts";
import { branchAt, gitRepos, nameFor } from "./folders.ts";
import { type Context, type ListRow, listRows, primaryRow, sessionOf } from "./primary.ts";
import { occupantAt, statusDetail, versionColumn } from "./registry.ts";
import { info } from "./report.ts";
import { type Pane, listSessions, panePid, panes, sessionPath } from "./tmux.ts";
import { shownBranch, worktreeSessionFor } from "./worktree.ts";
import {
  ACCOUNT_SOURCE,
  type Worktree,
  labelForWorktree,
  repoOfWorktree,
  resolvedPath,
  worktreeAccount,
  worktreesOf,
} from "./worktreeSupport.ts";

export type Kind = "primary" | "worktree";

export interface ListOptions {
  /** Add every folder under the roots that has no session. */
  available: boolean;
  /** Narrow to one kind of row. */
  kind?: Kind;
  /** Only sessions whose Remote Control transport is gone — the cleanup queue. */
  disconnected: boolean;
}

/** A row group's folder: what `--dir` takes to name it, and where it is. */
interface Home {
  folder: string;
  dir: string;
}

function worktreeRow({
  context,
  repo,
  worktree,
  installed,
  sessionAt,
  table,
}: {
  context: Context;
  repo: Home;
  worktree: Worktree;
  installed: string;
  sessionAt: Map<string, string>;
  table: Pane[];
}): ListRow {
  const { exec, config, accounts, registry } = context;
  const up = sessionAt.get(resolvedPath(worktree.path));
  const label = up
    ? up.slice(WORKTREE_PREFIX.length + 1)
    : labelForWorktree({
        exec,
        harness: config.harness,
        dir: worktree.path,
        branch: worktree.branch,
      });
  const row: ListRow = {
    kind: "worktree",
    folder: repo.folder,
    repoDir: repo.dir,
    worktree: label,
    session: up ?? worktreeSessionFor(label),
    dir: worktree.path,
    state: "down",
    pid: "",
    account: "",
    accountChosen: false,
    remote: "-",
    version: "-",
    versionStale: false,
    status: "-",
    waitingFor: "",
    cleared: false,
    branch: shownBranch({ context, worktree }),
    othersInCheckout: 0,
    detached: !worktree.branch,
    residue: !existsSync(join(worktree.path, ".git")),
  };
  let pid = "";
  let tmuxSession: string | undefined;
  if (up) {
    row.state = "up";
    pid = panePid({ exec, target: up });
    tmuxSession = up;
  } else {
    // Matching on cwd rather than tmux state is what sees a desktop pane; a session under tmux
    // that is not ours and not registered yet is rarer, but `list` and `resume` must agree on
    // what counts as occupied. One of our own that entered the worktree is `held`, not `pane`.
    const occupant = occupantAt({
      exec,
      registry,
      dir: worktree.path,
      harness: config.harness,
      table,
    });
    if (occupant) {
      row.state = occupant.ours ? "held" : "pane";
      pid = occupant.pid;
      row.otherName = occupant.name;
      row.heldBy = occupant.ours;
    }
  }
  if (row.state !== "down") {
    const agent = registry.byPid(pid);
    row.pid = pid;
    row.status = registry.status(pid);
    row.waitingFor = agent?.waitingFor ?? "";
    row.cleared = config.harness.cleared({ accounts, registry, pid });
    row.account = agent?.account ?? "";
    row.remote = config.harness.remote({ exec, accounts, registry, pid, tmuxSession });
    row.version = versionColumn({
      version: config.harness.sessionVersion({ exec, accounts, registry, pid, tmuxSession }),
      installed,
    });
    row.versionStale = row.version.endsWith("*");
  }
  if (!accounts.implicit && !row.account) {
    const choice = resolveAccount({
      accounts,
      exec,
      remembered: worktreeAccount({ exec, worktree: worktree.path }),
      rememberedFrom: ACCOUNT_SOURCE,
      dir: worktree.path,
    });
    row.accountChosen = true;
    if (choice.ok) row.account = choice.account;
    else {
      row.account = /'([^']*)'/.exec(choice.error)?.[1] ?? "?";
      row.accountError = choice.error;
    }
  }
  const others = registry.inCwd({ dir: worktree.path, exceptPid: pid || undefined }).length;
  row.othersInCheckout = Math.max(
    0,
    row.state === "pane" || row.state === "held" ? others - 1 : others
  );
  return row;
}

interface Group {
  target: Home;
  primary?: ListRow;
  worktrees: ListRow[];
}

/**
 * Every row, in table order. Primary rows keep `listRows`' order (the roster, then running
 * sessions not on it, then with `--available` the rest); a repo that has worktrees but no primary
 * row gets one, so a worktree is never shown without the repo it belongs to.
 */
export function listAll({
  context,
  available,
  kind,
  disconnected,
}: { context: Context } & ListOptions): ListRow[] {
  const { exec, config } = context;
  const groups = new Map<string, Group>();
  const installed = config.harness.installedVersion(exec);
  const groupFor = ({ target, primary }: { target: Home; primary?: ListRow }) => {
    const key = resolvedPath(target.dir);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { target, primary, worktrees: [] }));
    return group;
  };
  // Both kinds are always gathered and narrowed at the end, so `--kind` shows exactly the rows
  // the full table would: a repo found only through its worktrees still has its primary row.
  for (const row of listRows({ context, available }))
    groupFor({ target: { folder: row.folder, dir: row.dir }, primary: row });

  {
    const sessionAt = new Map<string, string>();
    for (const session of listSessions({ exec, prefix: WORKTREE_PREFIX }))
      sessionAt.set(resolvedPath(sessionPath({ exec, target: session })), session);
    const table = panes(exec);
    const seen = new Set<string>();
    const load = (dir: string) => {
      const key = resolvedPath(dir);
      if (seen.has(key)) return;
      seen.add(key);
      const worktrees = worktreesOf({ exec, repo: dir });
      if (!worktrees.length) return;
      const target = { folder: nameFor({ config, dir }), dir };
      const group =
        groups.get(key) ??
        groupFor({
          target,
          primary: {
            ...primaryRow({
              context,
              target: { dir, session: sessionOf({ config, dir }) },
              installed,
            }),
            forWorktrees: true,
          },
        });
      const repo = group.target;
      for (const worktree of worktrees) {
        group.worktrees.push(worktreeRow({ context, repo, worktree, installed, sessionAt, table }));
        sessionAt.delete(resolvedPath(worktree.path));
      }
    };
    for (const dir of gitRepos(config)) load(dir);
    // A live wts- session whose worktree sits in a repo the scan did not reach: find the repo from
    // where the session runs, so a session is never invisible to `list` yet reachable by `restart`.
    for (const [at] of [...sessionAt]) {
      const main = existsSync(at) ? repoOfWorktree({ exec, dir: at }) : undefined;
      if (main) load(main);
    }
    for (const [at, session] of sessionAt) {
      // Its directory is gone, so there is no repo to group it under.
      const label = session.slice(WORKTREE_PREFIX.length + 1);
      const orphan = { folder: "?", dir: at };
      const group = groupFor({ target: orphan });
      group.worktrees.push({
        ...worktreeRow({
          context,
          repo: orphan,
          worktree: { path: at, branch: "", head: "" },
          installed,
          sessionAt: new Map([[resolvedPath(at), session]]),
          table,
        }),
        worktree: label,
        branch: branchAt({ exec, dir: at }),
        residue: true,
      });
    }
  }

  // A session that entered a worktree shows on its own row too, so neither reads as a second one.
  const all = [...groups.values()].flatMap((group) => [
    ...(group.primary ? [group.primary] : []),
    ...group.worktrees,
  ]);
  for (const row of all)
    if (row.heldBy && row.kind === "worktree") {
      const home = all.find((other) => other.state === "up" && other.session === row.heldBy);
      if (home) home.enteredWorktree = row.worktree ?? row.dir;
    }

  // Not `archived?`: someone may be using that session, so it stays out of the cleanup queue.
  const gone = (row: ListRow) =>
    row.remote === "archived" || row.remote === "auth" || row.remote === "failed";
  const rows: ListRow[] = [];
  for (const group of groups.values()) {
    const mine = [...(group.primary ? [group.primary] : []), ...group.worktrees].filter(
      (row) => (!kind || row.kind === kind) && (!disconnected || gone(row))
    );
    rows.push(...mine);
  }
  return rows;
}

const formatColumns = (columns: [string, number][]) =>
  columns.map(([text, width]) => text.padEnd(width)).join(" ");

export function printTable({
  context,
  rows,
  disconnected,
  kind,
}: { context: Context; rows: ListRow[] } & ListOptions) {
  const { accounts, io } = context;
  // Labels run to 80 characters and a review label is never capped, so the column fits its rows.
  const worktreeWidth = Math.max(8, ...rows.map((row) => (row.worktree ?? "-").length));
  const line = (columns: {
    folder: string;
    worktree: string;
    state: string;
    account: string;
    remote: string;
    version: string;
    status: string;
    branch: string;
    note: string;
  }) =>
    `${formatColumns([
      [columns.folder, 26],
      [columns.worktree, worktreeWidth],
      [columns.state, 5],
      ...(accounts.implicit ? [] : ([[columns.account, 10]] as [string, number][])),
      [columns.remote, 13],
      [columns.version, 9],
      [columns.status, 22],
      [columns.branch, 46],
    ])} ${columns.note}`.trimEnd() + "\n";
  io.out(
    line({
      folder: "FOLDER",
      worktree: "WORKTREE",
      state: "STATE",
      account: "ACCOUNT",
      remote: "REMOTE",
      version: "VER",
      status: "STATUS",
      branch: "BRANCH",
      note: "NOTE",
    })
  );
  for (const row of rows) {
    const notes: string[] = [];
    if (row.state === "pane") notes.push(`${row.otherName} — not started by this tool`);
    if (row.state === "held")
      notes.push(`${row.heldBy} is in this ${row.kind === "worktree" ? "worktree" : "checkout"}`);
    if (row.enteredWorktree) notes.push(`in worktree ${row.enteredWorktree}`);
    if (row.othersInCheckout > 0) notes.push(`${row.othersInCheckout} more in this checkout`);
    // A repo listed for its worktrees, with no primary session meant: not one that went down.
    if (row.forWorktrees && row.state === "down")
      notes.push("no primary session — listed for its worktrees");
    if (row.kind === "worktree") {
      if (row.residue) notes.push("no .git link — residue");
      // A worktree outside the harness's worktree root cannot be told from its label alone.
      if (
        resolvedPath(dirname(row.dir)) !==
        resolvedPath(join(row.repoDir, context.config.harness.worktreeRoot))
      )
        notes.unshift(row.dir);
    }
    io.out(
      line({
        folder: row.folder,
        worktree: row.worktree ?? "-",
        state: row.state,
        account: !row.accountChosen
          ? row.account
          : row.accountError
            ? `!${row.account}`
            : `(${row.account})`,
        remote: row.remote,
        version: row.version,
        status:
          row.state === "down"
            ? "-"
            : statusDetail({
                status: row.status,
                agent: { pid: row.pid, account: row.account, waitingFor: row.waitingFor },
                cleared: row.cleared,
              }),
        branch: row.branch,
        note: notes.join("; "),
      })
    );
  }
  // A repo shown only for its worktrees, with no primary session and none meant, is not counted.
  const primaries = rows.filter(
    (row) => row.kind === "primary" && !(row.forWorktrees && row.state === "down")
  );
  const worktrees = rows.filter((row) => row.kind === "worktree");
  const count = ({ listed, state }: { listed: ListRow[]; state: ListRow["state"] }) =>
    listed.filter((row) => row.state === state).length;
  if (disconnected && !rows.length) info({ context, text: "no disconnected sessions" });
  if (kind !== "worktree" && (!disconnected || primaries.length))
    info({
      context,
      text: `${count({ listed: primaries, state: "up" })} of ${primaries.length} primary folders with a ${PRIMARY_PREFIX}- session; ${count({ listed: primaries, state: "pane" })} with a session started elsewhere${count({ listed: primaries, state: "held" }) ? `, ${count({ listed: primaries, state: "held" })} entered by another session of ours` : ""}`,
    });
  if (kind !== "primary" && (!disconnected || worktrees.length))
    info({
      context,
      text: `${worktrees.length} linked worktrees: ${count({ listed: worktrees, state: "up" })} with a ${WORKTREE_PREFIX}- session, ${count({ listed: worktrees, state: "pane" })} with a session started elsewhere, ${count({ listed: worktrees, state: "held" }) ? `${count({ listed: worktrees, state: "held" })} entered by a session of ours, ` : ""}${count({ listed: worktrees, state: "down" })} with none`,
    });
  if (rows.some((row) => row.versionStale))
    info({
      context,
      text: `VER with *: older than the installed ${context.config.harness.installedVersion(context.exec)}; \`sessions restart\` moves a session onto it`,
    });
  if (rows.some((row) => row.remote === "auth"))
    info({
      context,
      text: "REMOTE auth: remote access gave up on its login — re-auth, then `sessions restart`; a running process never picks up a new token",
    });
  if (!accounts.implicit)
    info({
      context,
      text: "ACCOUNT in parentheses: nothing running, so the account a start would use; ! marks one the map lacks",
    });
}
