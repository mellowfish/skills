/**
 * `list`: one table over both kinds of session, grouped by folder — the folder's primary row, then
 * its linked worktrees, every one on disk. By default it shows what is on the roster and anything
 * running, so a reboot's casualties and the cleanup queue both show; `--available` adds every
 * folder under the roots with no session, for browsing what to start.
 */
import fs from "node:fs";
import path from "node:path";
import { resolveAccount } from "./accounts.ts";
import { PRIMARY_PREFIX, WORKTREE_PREFIX } from "./config.ts";
import { branchAt, gitRepos, nameFor } from "./folders.ts";
import { type Ctx, type ListRow, listRows, primaryRow, sessionOf } from "./primary.ts";
import { occupantAt, statusDetail, versionCol } from "./registry.ts";
import { info } from "./report.ts";
import { type Pane, listSessions, panePid, panes, sessionPath } from "./tmux.ts";
import {
  ACCT_SRC,
  type Wt,
  labelForWorktree,
  norm,
  repoOfWorktree,
  worktreeAccount,
  worktreesOf,
} from "./worktree-support.ts";
import { shownBranch, wtSessFor } from "./worktree.ts";

export type Kind = "primary" | "worktree";

export interface ListOpts {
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

function worktreeRow(
  ctx: Ctx,
  repo: Home,
  w: Wt,
  installed: string,
  sessAt: Map<string, string>,
  table: Pane[]
): ListRow {
  const { exec, cfg, accts, reg } = ctx;
  const up = sessAt.get(norm(w.path));
  const label = up
    ? up.slice(WORKTREE_PREFIX.length + 1)
    : labelForWorktree(exec, cfg.harness, w.path, w.branch);
  const row: ListRow = {
    kind: "worktree",
    folder: repo.folder,
    repoDir: repo.dir,
    worktree: label,
    session: up ?? wtSessFor(label),
    dir: w.path,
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
    branch: shownBranch(ctx, w),
    othersInCheckout: 0,
    detached: !w.branch,
    residue: !fs.existsSync(path.join(w.path, ".git")),
  };
  let pid = "";
  let tmuxSession: string | undefined;
  if (up) {
    row.state = "up";
    pid = panePid(exec, up);
    tmuxSession = up;
  } else {
    // Matching on cwd rather than tmux state is what sees a desktop pane; a session under tmux
    // that is not ours and not registered yet is rarer, but `list` and `resume` must agree on
    // what counts as occupied. One of our own that entered the worktree is `held`, not `pane`.
    const occ = occupantAt(exec, reg, w.path, cfg.harness, table);
    if (occ) {
      row.state = occ.ours ? "held" : "pane";
      pid = occ.pid;
      row.otherName = occ.name;
      row.heldBy = occ.ours;
    }
  }
  if (row.state !== "down") {
    const agent = reg.byPid(pid);
    row.pid = pid;
    row.status = reg.status(pid);
    row.waitingFor = agent?.waitingFor ?? "";
    row.cleared = cfg.harness.cleared(accts, reg, pid);
    row.account = agent?.account ?? "";
    row.remote = cfg.harness.remote(exec, accts, reg, pid, tmuxSession);
    row.version = versionCol(
      cfg.harness.sessionVersion(exec, accts, reg, pid, tmuxSession),
      installed
    );
    row.versionStale = row.version.endsWith("*");
  }
  if (!accts.implicit && !row.account) {
    const c = resolveAccount(accts, exec, {
      remembered: worktreeAccount(exec, w.path),
      rememberedFrom: ACCT_SRC,
      dir: w.path,
    });
    row.accountChosen = true;
    if (c.ok) row.account = c.account;
    else {
      row.account = /'([^']*)'/.exec(c.error)?.[1] ?? "?";
      row.accountError = c.error;
    }
  }
  const others = reg.inCwd(w.path, pid || undefined).length;
  row.othersInCheckout = Math.max(
    0,
    row.state === "pane" || row.state === "held" ? others - 1 : others
  );
  return row;
}

interface Group {
  target: Home;
  primary?: ListRow;
  wts: ListRow[];
}

/**
 * Every row, in table order. Primary rows keep `listRows`' order (the roster, then running
 * sessions not on it, then with `--available` the rest); a repo that has worktrees but no primary
 * row gets one, so a worktree is never shown without the repo it belongs to.
 */
export function listAll(ctx: Ctx, o: ListOpts): ListRow[] {
  const { exec, cfg } = ctx;
  const groups = new Map<string, Group>();
  const installed = cfg.harness.installedVersion(exec);
  const group = (target: Home, primary?: ListRow) => {
    const key = norm(target.dir);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { target, primary, wts: [] }));
    return g;
  };
  // Both kinds are always gathered and narrowed at the end, so `--kind` shows exactly the rows
  // the full table would: a repo found only through its worktrees still has its primary row.
  for (const r of listRows(ctx, { available: o.available }))
    group({ folder: r.folder, dir: r.dir }, r);

  {
    const sessAt = new Map<string, string>();
    for (const s of listSessions(exec, WORKTREE_PREFIX)) sessAt.set(norm(sessionPath(exec, s)), s);
    const table = panes(exec);
    const seen = new Set<string>();
    const load = (dir: string) => {
      const key = norm(dir);
      if (seen.has(key)) return;
      seen.add(key);
      const wts = worktreesOf(exec, dir);
      if (!wts.length) return;
      const target = { folder: nameFor(cfg, dir), dir };
      const g =
        groups.get(key) ??
        group(target, {
          ...primaryRow(ctx, { dir, session: sessionOf(cfg, dir) }, installed),
          forWorktrees: true,
        });
      const repo = g.target;
      for (const w of wts) {
        g.wts.push(worktreeRow(ctx, repo, w, installed, sessAt, table));
        sessAt.delete(norm(w.path));
      }
    };
    for (const dir of gitRepos(cfg)) load(dir);
    // A live wts- session whose worktree sits in a repo the scan did not reach: find the repo from
    // where the session runs, so a session is never invisible to `list` yet reachable by `restart`.
    for (const [at] of [...sessAt]) {
      const main = fs.existsSync(at) ? repoOfWorktree(exec, at) : undefined;
      if (main) load(main);
    }
    for (const [at, sess] of sessAt) {
      // Its directory is gone, so there is no repo to group it under.
      const label = sess.slice(WORKTREE_PREFIX.length + 1);
      const orphan = { folder: "?", dir: at };
      const g = group(orphan);
      g.wts.push({
        ...worktreeRow(
          ctx,
          orphan,
          { path: at, branch: "", head: "" },
          installed,
          new Map([[norm(at), sess]]),
          table
        ),
        worktree: label,
        branch: branchAt(exec, at),
        residue: true,
      });
    }
  }

  // A session that entered a worktree shows on its own row too, so neither reads as a second one.
  const all = [...groups.values()].flatMap((g) => [...(g.primary ? [g.primary] : []), ...g.wts]);
  for (const r of all)
    if (r.heldBy && r.kind === "worktree") {
      const home = all.find((x) => x.state === "up" && x.session === r.heldBy);
      if (home) home.enteredWorktree = r.worktree ?? r.dir;
    }

  // Not `archived?`: someone may be using that session, so it stays out of the cleanup queue.
  const gone = (r: ListRow) =>
    r.remote === "archived" || r.remote === "auth" || r.remote === "failed";
  const rows: ListRow[] = [];
  for (const g of groups.values()) {
    const mine = [...(g.primary ? [g.primary] : []), ...g.wts].filter(
      (r) => (!o.kind || r.kind === o.kind) && (!o.disconnected || gone(r))
    );
    rows.push(...mine);
  }
  return rows;
}

const fmt = (cols: [string, number][]) => cols.map(([s, w]) => s.padEnd(w)).join(" ");

export function printTable(ctx: Ctx, rows: ListRow[], o: ListOpts) {
  const { accts, io } = ctx;
  // Labels run to 80 characters and a review label is never capped, so the column fits its rows.
  const wtWidth = Math.max(8, ...rows.map((r) => (r.worktree ?? "-").length));
  const line = (r: {
    folder: string;
    worktree: string;
    state: string;
    account: string;
    remote: string;
    ver: string;
    status: string;
    branch: string;
    note: string;
  }) =>
    `${fmt([
      [r.folder, 26],
      [r.worktree, wtWidth],
      [r.state, 5],
      ...(accts.implicit ? [] : ([[r.account, 10]] as [string, number][])),
      [r.remote, 13],
      [r.ver, 9],
      [r.status, 22],
      [r.branch, 46],
    ])} ${r.note}`.trimEnd() + "\n";
  io.out(
    line({
      folder: "FOLDER",
      worktree: "WORKTREE",
      state: "STATE",
      account: "ACCOUNT",
      remote: "REMOTE",
      ver: "VER",
      status: "STATUS",
      branch: "BRANCH",
      note: "NOTE",
    })
  );
  for (const r of rows) {
    const notes: string[] = [];
    if (r.state === "pane") notes.push(`${r.otherName} — not started by this tool`);
    if (r.state === "held")
      notes.push(`${r.heldBy} is in this ${r.kind === "worktree" ? "worktree" : "checkout"}`);
    if (r.enteredWorktree) notes.push(`in worktree ${r.enteredWorktree}`);
    if (r.othersInCheckout > 0) notes.push(`${r.othersInCheckout} more in this checkout`);
    // A repo listed for its worktrees, with no primary session meant: not one that went down.
    if (r.forWorktrees && r.state === "down")
      notes.push("no primary session — listed for its worktrees");
    if (r.kind === "worktree") {
      if (r.residue) notes.push("no .git link — residue");
      // A worktree outside the harness's worktree root cannot be told from its label alone.
      if (norm(path.dirname(r.dir)) !== norm(path.join(r.repoDir, ctx.cfg.harness.worktreeRoot)))
        notes.unshift(r.dir);
    }
    io.out(
      line({
        folder: r.folder,
        worktree: r.worktree ?? "-",
        state: r.state,
        account: !r.accountChosen ? r.account : r.accountError ? `!${r.account}` : `(${r.account})`,
        remote: r.remote,
        ver: r.version,
        status:
          r.state === "down"
            ? "-"
            : statusDetail(
                r.status,
                { pid: r.pid, account: r.account, waitingFor: r.waitingFor },
                r.cleared
              ),
        branch: r.branch,
        note: notes.join("; "),
      })
    );
  }
  // A repo shown only for its worktrees, with no primary session and none meant, is not counted.
  const prim = rows.filter((r) => r.kind === "primary" && !(r.forWorktrees && r.state === "down"));
  const wts = rows.filter((r) => r.kind === "worktree");
  const count = (rs: ListRow[], s: string) => rs.filter((r) => r.state === s).length;
  if (o.disconnected && !rows.length) info(ctx, "no disconnected sessions");
  if (o.kind !== "worktree" && (!o.disconnected || prim.length))
    info(
      ctx,
      `${count(prim, "up")} of ${prim.length} primary folders with a ${PRIMARY_PREFIX}- session; ${count(prim, "pane")} with a session started elsewhere${count(prim, "held") ? `, ${count(prim, "held")} entered by another session of ours` : ""}`
    );
  if (o.kind !== "primary" && (!o.disconnected || wts.length))
    info(
      ctx,
      `${wts.length} linked worktrees: ${count(wts, "up")} with a ${WORKTREE_PREFIX}- session, ${count(wts, "pane")} with a session started elsewhere, ${count(wts, "held") ? `${count(wts, "held")} entered by a session of ours, ` : ""}${count(wts, "down")} with none`
    );
  if (rows.some((r) => r.versionStale))
    info(
      ctx,
      `VER with *: older than the installed ${ctx.cfg.harness.installedVersion(ctx.exec)}; \`sessions restart\` moves a session onto it`
    );
  if (rows.some((r) => r.remote === "auth"))
    info(
      ctx,
      "REMOTE auth: remote access gave up on its login — re-auth, then `sessions restart`; a running process never picks up a new token"
    );
  if (!accts.implicit)
    info(
      ctx,
      "ACCOUNT in parentheses: nothing running, so the account a start would use; ! marks one the map lacks"
    );
}
