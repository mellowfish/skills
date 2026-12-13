#!/usr/bin/env node
/**
 * Renders a planning doc's work-item table into a Mermaid dependency graph and a
 * "ready" summary, so both stay in step with the table instead of being edited
 * beside it.
 *
 * Usage:  node work-items.ts [--check] <root>...
 *
 * Walks every Markdown file under each root and rewrites the marker blocks in any
 * doc that has them. With `--check` it rewrites nothing and fails when a block is
 * stale. Exits 0 when clean (or after rewriting), 1 when `--check` finds stale
 * docs, 2 on a malformed table or a bad argument.
 *
 * Runs on Node's built-in type stripping with no dependencies, so it works from an
 * installed copy of the skill.
 *
 * The table is the source of truth. It is a GFM table whose header names the
 * columns `Item`, `Repo`, `Builds on`, `Ships after` and `Status`, in any order,
 * plus an optional `Title`:
 *
 * - **Item** is a link to the item's section, `[users-lookup](#users-lookup)`; its
 *   text is the item's name.
 * - **Builds on** and **Ships after** list prerequisites, comma-separated. A link
 *   names another item in the table; plain text names something outside it, such as
 *   another ticket, which is never treated as done. `—` or an empty cell means none.
 * - **Status** starts with `todo`, `in flight` or `done`; anything after that word (a PR
 *   link, a note), after a space or punctuation, is ignored.
 *
 * Generated content sits between marker comments, which the doc places where it
 * wants each part:
 *
 *     <!-- work-items:graph -->
 *     <!-- /work-items:graph -->
 *
 *     <!-- work-items:ready -->
 *     <!-- /work-items:ready -->
 *
 * A doc with no markers is left alone, so the table shape alone opts nothing in.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export type Status = "todo" | "in flight" | "done";

export interface Prerequisite {
  name: string;
  /** True when the name is another item in the same table. */
  internal: boolean;
}

export interface WorkItem {
  name: string;
  /** The item's section, from its link: `#users-lookup`. */
  anchor: string;
  /** From the optional `Title` column; shown under the name in the graph. */
  title: string | null;
  repo: string | null;
  buildsOn: Prerequisite[];
  shipsAfter: Prerequisite[];
  status: Status;
}

export class WorkItemError extends Error {}

const COLUMNS = ["item", "repo", "builds on", "ships after", "status"] as const;
type Column = (typeof COLUMNS)[number];

const NONE = new Set(["", "—", "-", "–"]);
const LINK = /^\[([^\]]+)\]\((#[^)]*)\)$/;
const BLOCK = /<!-- work-items:(graph|ready) -->\n[\s\S]*?<!-- \/work-items:\1 -->/g;

/** Splits a table row into trimmed cells, honoring `\|` escapes. */
function cells(row: string): string[] {
  const inner = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.trim());
}

function isDelimiterRow(row: string): boolean {
  return cells(row).every((c) => /^:?-+:?$/.test(c));
}

/** Finds the work-item table and returns its header map and body rows. */
function findTable(
  markdown: string
): { header: Map<Column, number>; title: number; rows: string[][] } | null {
  const lines = markdown.split("\n");
  for (let i = 0; i + 1 < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim().startsWith("|") || !isDelimiterRow(lines[i + 1] ?? "")) continue;
    const names = cells(line).map((c) => c.toLowerCase());
    if (!COLUMNS.every((c) => names.includes(c))) continue;
    const header = new Map(COLUMNS.map((c) => [c, names.indexOf(c)] as const));
    const rows: string[][] = [];
    for (let j = i + 2; j < lines.length && (lines[j] ?? "").trim().startsWith("|"); j++) {
      rows.push(cells(lines[j] ?? ""));
    }
    return { header, title: names.indexOf("title"), rows };
  }
  return null;
}

function parseStatus(cell: string, item: string): Status {
  const text = cell.toLowerCase();
  for (const status of ["in flight", "todo", "done"] as const) {
    // Anything after the status word may follow a space or punctuation: `done, #21`, `done (#21)`.
    if (text.startsWith(status) && !/^[a-z]/.test(text.slice(status.length))) return status;
  }
  throw new WorkItemError(`${item}: status '${cell}' must start with todo, in flight or done`);
}

function parsePrerequisites(cell: string): Prerequisite[] {
  if (NONE.has(cell)) return [];
  return cell
    .split(/,(?![^[]*\])/)
    .map((part) => part.trim())
    .filter((part) => !NONE.has(part))
    .map((part) => {
      const link = LINK.exec(part);
      return link?.[1] ? { name: link[1], internal: true } : { name: part, internal: false };
    });
}

/** Parses the work-item table, or returns null when the doc has none. */
export function parseWorkItems(markdown: string): WorkItem[] | null {
  const table = findTable(markdown);
  if (!table) return null;
  const col = (row: string[], c: Column) => row[table.header.get(c) ?? -1] ?? "";
  const items = table.rows.map((row): WorkItem => {
    const link = LINK.exec(col(row, "item"));
    if (!link?.[1] || !link[2])
      throw new WorkItemError(`item cell '${col(row, "item")}' is not a link to its section`);
    const name = link[1];
    const repo = col(row, "repo");
    const title = table.title < 0 ? "" : (row[table.title] ?? "");
    return {
      name,
      anchor: link[2],
      title: NONE.has(title) ? null : title,
      repo: NONE.has(repo) ? null : repo,
      buildsOn: parsePrerequisites(col(row, "builds on")),
      shipsAfter: parsePrerequisites(col(row, "ships after")),
      status: parseStatus(col(row, "status"), name),
    };
  });
  const names = new Set<string>();
  for (const item of items) {
    if (names.has(item.name)) throw new WorkItemError(`${item.name} is listed twice`);
    names.add(item.name);
  }
  for (const item of items) {
    for (const p of [...item.buildsOn, ...item.shipsAfter]) {
      if (p.internal && !names.has(p.name)) {
        throw new WorkItemError(
          `${item.name} names '${p.name}', which is not an item in the table`
        );
      }
    }
  }
  return items;
}

function nodeId(name: string, external = false): string {
  return `${external ? "ext_" : ""}${name.replace(/[^A-Za-z0-9]/g, "_")}`;
}

const THEME = `%%{init: ${JSON.stringify({
  theme: "base",
  // SVG text rather than HTML labels: an HTML label inherits the viewer's page color,
  // which a dark-mode preview sets light, and no theme variable reaches it.
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  themeVariables: {
    primaryColor: "#f4f4f4",
    primaryTextColor: "#1f2328",
    primaryBorderColor: "#8a8a8a",
    lineColor: "#8c959f",
    clusterBkg: "#f6f8fa",
    clusterBorder: "#d0d7de",
    titleColor: "#1f2328",
  },
})}}%%`;

/** A node label: the name, with the title on a second line when there is one. */
function label(item: WorkItem): string {
  const text = item.title ? `${item.name}<br/>${item.title}` : item.name;
  return text.replace(/"/g, "#quot;");
}

const STATUS_CLASS: Record<Status, string> = {
  todo: "todo",
  "in flight": "inflight",
  done: "done",
};

/** The Mermaid flowchart: items grouped by repo, colored by status. */
export function renderGraph(items: WorkItem[]): string {
  // A todo item with nothing left to build on is ready, or held when it still can't merge,
  // and either is drawn apart from one still blocked.
  const met = metBy(items);
  const unblocked = new Set(readyToBuild(items).map((i) => i.name));
  const cls = (i: WorkItem) => {
    if (i.status !== "todo" || !unblocked.has(i.name)) return STATUS_CLASS[i.status];
    return met(i.shipsAfter) ? "ready" : "held";
  };
  // A pinned theme with SVG labels, so the labels keep their dark text on a dark-mode
  // viewer rather than taking its light default, which the status fills would wash out.
  const out = ["```mermaid", THEME, "flowchart LR"];
  const externals = [
    ...new Set(
      items
        .flatMap((i) => [...i.buildsOn, ...i.shipsAfter])
        .filter((p) => !p.internal)
        .map((p) => p.name)
    ),
  ];
  for (const name of externals) out.push(`  ${nodeId(name, true)}["${name}"]:::external`);

  const node = (i: WorkItem) => `${nodeId(i.name)}["${label(i)}"]:::${cls(i)}`;
  const repos = [...new Set(items.map((i) => i.repo))];
  for (const repo of repos) {
    const members = items.filter((i) => i.repo === repo);
    if (repo === null) {
      for (const i of members) out.push(`  ${node(i)}`);
      continue;
    }
    out.push(`  subgraph ${nodeId(`repo_${repo}`)}["${repo}"]`);
    for (const i of members) out.push(`    ${node(i)}`);
    out.push("  end");
  }

  out.push("");
  const ref = (p: Prerequisite) => nodeId(p.name, !p.internal);
  for (const i of items) {
    for (const p of i.buildsOn) out.push(`  ${ref(p)} --> ${nodeId(i.name)}`);
  }
  for (const i of items) {
    for (const p of i.shipsAfter) out.push(`  ${ref(p)} -.-> ${nodeId(i.name)}`);
  }

  out.push(
    "",
    "  classDef done fill:#d3f0d8,stroke:#2e7d32,color:#1b3d20",
    "  classDef inflight fill:#fff1c2,stroke:#b8860b,color:#4a3800",
    "  classDef ready fill:#dbeafe,stroke:#2563eb,stroke-width:3px,color:#172554",
    "  classDef held fill:#dbeafe,stroke:#2563eb,color:#172554,stroke-dasharray:6 3",
    "  classDef todo fill:#f4f4f4,stroke:#8a8a8a,color:#333333",
    "  classDef external fill:#ffffff,stroke:#8a8a8a,color:#555555,stroke-dasharray:4 3",
    "```",
    "",
    "Solid arrows are **builds on**; dashed arrows are **ships after**.",
    "Green is done, amber is in flight, blue is ready to build (a dashed blue outline can be built but not merged yet), grey is still blocked, and a dashed outline is outside this plan."
  );
  return out.join("\n");
}

/** True for a prerequisite list whose every entry is an item marked done. */
function metBy(items: WorkItem[]): (ps: Prerequisite[]) => boolean {
  const done = new Set(items.filter((i) => i.status === "done").map((i) => i.name));
  return (ps) => ps.every((p) => p.internal && done.has(p.name));
}

/** Todo items whose builds-on are all done, whether or not they may merge yet. */
function readyToBuild(items: WorkItem[]): WorkItem[] {
  const met = metBy(items);
  return items.filter((i) => i.status === "todo" && met(i.buildsOn));
}

/** The ready summary: what can be built now, what is built but held, and what can merge. */
export function renderReady(items: WorkItem[]): string {
  const met = metBy(items);
  const link = (i: WorkItem) => `[${i.name}](${i.anchor})`;
  const list = (names: string[]) => (names.length ? names.join(", ") : "none");

  const buildable = readyToBuild(items);
  const build = buildable.filter((i) => met(i.shipsAfter)).map(link);
  const held = buildable
    .filter((i) => !met(i.shipsAfter))
    .map((i) => {
      const waiting = i.shipsAfter.filter((p) => !met([p])).map((p) => p.name);
      return `${link(i)} (after ${waiting.join(", ")})`;
    });
  const merge = items
    .filter((i) => i.status === "in flight" && met(i.buildsOn) && met(i.shipsAfter))
    .map(link);

  return [
    `- **Ready to build:** ${list(build)}`,
    `- **Ready to build, but can't merge yet:** ${list(held)}`,
    `- **In flight and clear to merge:** ${list(merge)}`,
  ].join("\n");
}

/** Rewrites every marker block in the doc; a doc with no markers comes back unchanged. */
export function renderWorkItems(markdown: string): string {
  if (!markdown.match(BLOCK)) return markdown;
  const items = parseWorkItems(markdown);
  if (!items) throw new WorkItemError("work-items markers found, but no work-item table");
  return markdown.replace(BLOCK, (_, kind: string) => {
    const body = kind === "graph" ? renderGraph(items) : renderReady(items);
    return `<!-- work-items:${kind} -->\n\n${body}\n\n<!-- /work-items:${kind} -->`;
  });
}

/** Every Markdown file under a root, skipping dependency folders. */
function markdownFiles(root: string): string[] {
  return fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((rel) => rel.endsWith(".md") && !rel.split(path.sep).includes("node_modules"))
    .map((rel) => path.join(root, rel))
    .sort();
}

export interface RenderResult {
  stale: string[];
  errors: string[];
}

/** Renders every doc under the roots, writing the changes back when `write` is set. */
export function renderRoots(roots: string[], write: boolean): RenderResult {
  const result: RenderResult = { stale: [], errors: [] };
  for (const root of roots) {
    for (const file of markdownFiles(root)) {
      const before = fs.readFileSync(file, "utf8");
      let after: string;
      try {
        after = renderWorkItems(before);
      } catch (e) {
        if (!(e instanceof WorkItemError)) throw e;
        result.errors.push(`${file}: ${e.message}`);
        continue;
      }
      if (after === before) continue;
      result.stale.push(file);
      if (write) fs.writeFileSync(file, after);
    }
  }
  return result;
}

function main(): void {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const roots = args.filter((a) => a !== "--check");
  if (roots.length === 0) {
    console.error("work-items: name at least one root, such as planning");
    process.exit(2);
  }
  for (const root of roots) {
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      console.error(`work-items: root '${root}' is not a directory`);
      process.exit(2);
    }
  }
  const { stale, errors } = renderRoots(roots, !check);
  for (const error of errors) console.error(error);
  if (errors.length) process.exit(2);
  if (check && stale.length) {
    for (const file of stale) console.error(`${file}: work-item graph is stale`);
    console.error("\nRun this script again without --check to regenerate it.");
    process.exit(1);
  }
  for (const file of stale) console.log(`work-items: regenerated ${file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
