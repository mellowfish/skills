import { dirname, join } from "node:path";
import { samePath } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { PRIMARY_PREFIX, WORKTREE_PREFIX } from "../machine/names.ts";
import { statusDetail } from "../machine/registry.ts";
import { info } from "../machine/report.ts";
import { type ListOptions } from "./list.ts";
import { type ListRow } from "./sessionRows.ts";

interface Table {
  context: Context;
  rows: ListRow[];
}

/** A worktree outside the usual place cannot be told from its label alone. */
const isElsewhere = ({ context: { config }, row }: { context: Context; row: ListRow }) =>
  !samePath(dirname(row.dir), join(row.repoDir, config.harness.worktreeRoot));

function notesFor({ context, row }: { context: Context; row: ListRow }): string {
  const isWorktree = row.kind === "worktree";
  return [
    isWorktree && isElsewhere({ context, row }) && row.dir,
    row.state === "pane" && `${row.otherName} — not started by this tool`,
    row.state === "held" && `${row.heldBy} is in this ${isWorktree ? "worktree" : "checkout"}`,
    row.enteredWorktree && `in worktree ${row.enteredWorktree}`,
    row.othersInCheckout > 0 && `${row.othersInCheckout} more in this checkout`,
    isForWorktreesOnly(row) && "no primary session — listed for its worktrees",
    isWorktree && row.residue && "no .git link — residue",
  ]
    .filter(Boolean)
    .join("; ");
}

const isForWorktreesOnly = (row: ListRow) => row.forWorktrees && row.state === "down";

function accountText({ account, accountChosen, accountError }: ListRow): string {
  if (!accountChosen) return account;
  return accountError ? `!${account}` : `(${account})`;
}

const statusText = ({ state, status, waitingFor, cleared }: ListRow) =>
  state === "down" ? "-" : statusDetail({ status, agent: { waitingFor }, cleared });

type Column = [heading: string, width: number, text: (row: ListRow) => string];

function columnsFor({ context, rows }: Table): Column[] {
  // Labels run long, and a review label is never shortened, so the column fits its rows.
  const worktreeWidth = Math.max(8, ...rows.map(({ worktree }) => (worktree ?? "-").length));
  const account: Column = ["ACCOUNT", 10, accountText];
  return [
    ["FOLDER", 26, ({ folder }) => folder],
    ["WORKTREE", worktreeWidth, ({ worktree }) => worktree ?? "-"],
    ["STATE", 5, ({ state }) => state],
    ...(context.accounts.implicit ? [] : [account]),
    ["REMOTE", 13, ({ remote }) => remote],
    ["VER", 9, ({ version }) => version],
    ["STATUS", 22, statusText],
    ["BRANCH", 46, ({ branch }) => branch],
    ["NOTE", 0, (row) => notesFor({ context, row })],
  ];
}

const countOf = ({ rows, state }: { rows: ListRow[]; state: ListRow["state"] }) =>
  rows.filter((row) => row.state === state).length;

function primarySummary(rows: ListRow[]): string {
  const count = (state: ListRow["state"]) => countOf({ rows, state });
  const held = count("held");
  return [
    `${count("up")} of ${rows.length} primary folders with a ${PRIMARY_PREFIX}- session; `,
    `${count("pane")} with a session started elsewhere`,
    held ? `, ${held} entered by another session of ours` : "",
  ].join("");
}

function worktreeSummary(rows: ListRow[]): string {
  const count = (state: ListRow["state"]) => countOf({ rows, state });
  const held = count("held");
  return [
    `${rows.length} linked worktrees: ${count("up")} with a ${WORKTREE_PREFIX}- session`,
    `${count("pane")} with a session started elsewhere`,
    ...(held ? [`${held} entered by a session of ours`] : []),
    `${count("down")} with none`,
  ].join(", ");
}

function sayCounts({
  context,
  rows,
  options: { disconnected, kind },
}: Table & { options: ListOptions }) {
  const primaries = rows.filter((row) => row.kind === "primary" && !isForWorktreesOnly(row));
  const worktrees = rows.filter((row) => row.kind === "worktree");
  if (disconnected && !rows.length) info({ context, text: "no disconnected sessions" });
  if (kind !== "worktree" && (!disconnected || primaries.length))
    info({ context, text: primarySummary(primaries) });
  if (kind !== "primary" && (!disconnected || worktrees.length))
    info({ context, text: worktreeSummary(worktrees) });
}

function sayLegend({ context, rows }: Table) {
  const { accounts, config, exec } = context;
  const say = (text: string) => info({ context, text });
  if (rows.some((row) => row.versionStale)) {
    const installed = config.harness.installedVersion(exec);
    say(
      `VER with *: older than the installed ${installed}; \`sessions restart\` moves a session onto it`
    );
  }
  if (rows.some((row) => row.remote === "auth"))
    say(
      "REMOTE auth: remote access gave up on its login — re-auth, then `sessions restart`; a running process never picks up a new token"
    );
  if (!accounts.implicit)
    say(
      "ACCOUNT in parentheses: nothing running, so the account a start would use; ! marks one the map lacks"
    );
}

export function printTable({ context, rows, options }: Table & { options: ListOptions }) {
  const columns = columnsFor({ context, rows });
  const print = (cells: string[]) => {
    const padded = cells.map((cell, index) => cell.padEnd(columns[index]?.[1] ?? 0));
    context.io.out(`${padded.join(" ").trimEnd()}\n`);
  };
  print(columns.map(([heading]) => heading));
  for (const row of rows) print(columns.map(([, , text]) => text(row)));
  sayCounts({ context, rows, options });
  sayLegend({ context, rows });
}
