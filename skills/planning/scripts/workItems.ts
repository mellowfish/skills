#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Result, err, ok } from "./shared/result.ts";

const STATUSES = ["todo", "in flight", "done"] as const;
export type Status = (typeof STATUSES)[number];

export interface Prerequisite {
  name: string;
  isInTable: boolean;
}

export interface WorkItem {
  name: string;
  anchor: string;
  title: string | null;
  repo: string | null;
  buildsOn: Prerequisite[];
  shipsAfter: Prerequisite[];
  status: Status;
}

export type WorkItemError =
  | { reason: "NOT_A_SECTION_LINK"; cell: string }
  | { reason: "UNKNOWN_STATUS"; item: string; cell: string }
  | { reason: "LISTED_TWICE"; item: string }
  | { reason: "UNKNOWN_PREREQUISITE"; item: string; prerequisite: string }
  | { reason: "NO_TABLE" };

type UsageError = { reason: "NO_ROOTS" } | { reason: "NOT_A_DIRECTORY"; root: string };

const COLUMNS = ["item", "repo", "builds on", "ships after", "status"] as const;
type Column = (typeof COLUMNS)[number] | "title";
type Row = Record<Column, string>;

const EMPTY_CELLS = new Set(["", "—", "-", "–"]);
const SECTION_LINK = /^\[([^\]]+)\]\((#[^)]*)\)$/;
const COMMA_OUTSIDE_LINK_TEXT = /,(?![^[]*\])/;
const BLOCK = /<!-- work-items:(graph|ready) -->\n[\s\S]*?<!-- \/work-items:\1 -->/g;

export function describe(error: WorkItemError): string {
  switch (error.reason) {
    case "NOT_A_SECTION_LINK":
      return `item cell '${error.cell}' is not a link to its section`;
    case "UNKNOWN_STATUS":
      return `${error.item}: status '${error.cell}' must start with todo, in flight or done`;
    case "LISTED_TWICE":
      return `${error.item} is listed twice`;
    case "UNKNOWN_PREREQUISITE":
      return `${error.item} names '${error.prerequisite}', which is not an item in the table`;
    case "NO_TABLE":
      return "work-items markers found, but no work-item table";
  }
}

const isTableRow = (line: string) => line.trim().startsWith("|");

function cellsOf(row: string): string[] {
  const inner = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function isDelimiterRow(row: string): boolean {
  return cellsOf(row).every((cell) => /^:?-+:?$/.test(cell));
}

function columnNames(headerRow: string): string[] {
  return cellsOf(headerRow).map((cell) => cell.toLowerCase());
}

function readRow({ line, names }: { line: string; names: string[] }): Row {
  const cells = cellsOf(line);
  const cellAt = (column: Column) => cells[names.indexOf(column)] ?? "";
  return {
    item: cellAt("item"),
    title: cellAt("title"),
    repo: cellAt("repo"),
    "builds on": cellAt("builds on"),
    "ships after": cellAt("ships after"),
    status: cellAt("status"),
  };
}

function findRows(markdown: string): Row[] | null {
  const lines = markdown.split("\n");
  const headerIndex = lines.findIndex(
    (line, index) =>
      isTableRow(line) &&
      isDelimiterRow(lines[index + 1] ?? "") &&
      COLUMNS.every((column) => columnNames(line).includes(column))
  );
  if (headerIndex < 0) return null;
  const names = columnNames(lines[headerIndex] ?? "");
  const body = lines.slice(headerIndex + 2);
  const end = body.findIndex((line) => !isTableRow(line));
  return body.slice(0, end < 0 ? undefined : end).map((line) => readRow({ line, names }));
}

function parseStatus({
  cell,
  item,
}: {
  cell: string;
  item: string;
}): Result<Status, WorkItemError> {
  const text = cell.toLowerCase();
  const status = STATUSES.find(
    (candidate) => text.startsWith(candidate) && !/^[a-z]/.test(text.slice(candidate.length))
  );
  return status ? ok(status) : err({ reason: "UNKNOWN_STATUS", item, cell });
}

function parsePrerequisites(cell: string): Prerequisite[] {
  return cell
    .split(COMMA_OUTSIDE_LINK_TEXT)
    .map((part) => part.trim())
    .filter((part) => !EMPTY_CELLS.has(part))
    .map((part) => {
      const linkedName = SECTION_LINK.exec(part)?.[1];
      return { name: linkedName ?? part, isInTable: linkedName !== undefined };
    });
}

const cellOrNull = (cell: string) => (EMPTY_CELLS.has(cell) ? null : cell);

function parseRow(row: Row): Result<WorkItem, WorkItemError> {
  const [, name, anchor] = SECTION_LINK.exec(row.item) ?? [];
  if (!name || !anchor) return err({ reason: "NOT_A_SECTION_LINK", cell: row.item });
  return parseStatus({ cell: row.status, item: name }).map((status) => ({
    name,
    anchor,
    title: cellOrNull(row.title),
    repo: cellOrNull(row.repo),
    buildsOn: parsePrerequisites(row["builds on"]),
    shipsAfter: parsePrerequisites(row["ships after"]),
    status,
  }));
}

function refuseRepeats(items: WorkItem[]): Result<WorkItem[], WorkItemError> {
  const names = new Set<string>();
  for (const { name } of items) {
    if (names.has(name)) return err({ reason: "LISTED_TWICE", item: name });
    names.add(name);
  }
  return ok(items);
}

function refuseUnknownPrerequisites(items: WorkItem[]): Result<WorkItem[], WorkItemError> {
  const names = new Set(items.map((item) => item.name));
  for (const item of items) {
    const unknown = [...item.buildsOn, ...item.shipsAfter].find(
      (prerequisite) => prerequisite.isInTable && !names.has(prerequisite.name)
    );
    if (unknown) {
      return err({
        reason: "UNKNOWN_PREREQUISITE",
        item: item.name,
        prerequisite: unknown.name,
      });
    }
  }
  return ok(items);
}

export function parseWorkItems(markdown: string): Result<WorkItem[] | null, WorkItemError> {
  const rows = findRows(markdown);
  if (!rows) return ok(null);
  return Result.combine(rows.map(parseRow))
    .andThen(refuseRepeats)
    .andThen(refuseUnknownPrerequisites);
}

function nodeId(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, "_");
}

function prerequisiteId({ name, isInTable }: Prerequisite): string {
  return isInTable ? nodeId(name) : `ext_${nodeId(name)}`;
}

const THEME = `%%{init: ${JSON.stringify({
  theme: "base",
  // An HTML label takes the viewer's text color, which a dark-mode preview makes light.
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

const CLASS_DEFINITIONS = {
  done: "fill:#d3f0d8,stroke:#2e7d32,color:#1b3d20",
  inflight: "fill:#fff1c2,stroke:#b8860b,color:#4a3800",
  ready: "fill:#dbeafe,stroke:#2563eb,stroke-width:3px,color:#172554",
  held: "fill:#dbeafe,stroke:#2563eb,color:#172554,stroke-dasharray:6 3",
  todo: "fill:#f4f4f4,stroke:#8a8a8a,color:#333333",
  external: "fill:#ffffff,stroke:#8a8a8a,color:#555555,stroke-dasharray:4 3",
};
type NodeClass = keyof typeof CLASS_DEFINITIONS;

const LEGEND = [
  "Solid arrows are **builds on**; dashed arrows are **ships after**.",
  "Green is done, amber is in flight, blue is ready to build (a dashed blue outline can be built but not merged yet), grey is still blocked, and a dashed outline is outside this plan.",
];

function metBy(items: WorkItem[]): (prerequisites: Prerequisite[]) => boolean {
  const done = new Set(items.filter((item) => item.status === "done").map((item) => item.name));
  return (prerequisites) =>
    prerequisites.every((prerequisite) => prerequisite.isInTable && done.has(prerequisite.name));
}

function classifierFor(items: WorkItem[]): (item: WorkItem) => NodeClass {
  const isMet = metBy(items);
  const byStatus: Record<Status, (item: WorkItem) => NodeClass> = {
    done: () => "done",
    "in flight": () => "inflight",
    todo: (item) => {
      if (!isMet(item.buildsOn)) return "todo";
      return isMet(item.shipsAfter) ? "ready" : "held";
    },
  };
  return (item) => byStatus[item.status](item);
}

function externalNodes(items: WorkItem[]): string[] {
  const externals = items
    .flatMap((item) => [...item.buildsOn, ...item.shipsAfter])
    .filter((prerequisite) => !prerequisite.isInTable);
  const nodes = externals.map(
    (prerequisite) => `  ${prerequisiteId(prerequisite)}["${prerequisite.name}"]:::external`
  );
  return [...new Set(nodes)];
}

function itemNodes(items: WorkItem[]): string[] {
  const classOf = classifierFor(items);
  const node = (item: WorkItem) => {
    const label = item.title ? `${item.name}<br/>${item.title}` : item.name;
    return `${nodeId(item.name)}["${label.replace(/"/g, "#quot;")}"]:::${classOf(item)}`;
  };
  const repos = [...new Set(items.map((item) => item.repo))];
  return repos.flatMap((repo) => {
    const nodes = items.filter((item) => item.repo === repo).map(node);
    if (repo === null) return nodes.map((line) => `  ${line}`);
    return [
      `  subgraph ${nodeId(`repo_${repo}`)}["${repo}"]`,
      ...nodes.map((line) => `    ${line}`),
      "  end",
    ];
  });
}

function arrows(items: WorkItem[]): string[] {
  const buildsOn = items.flatMap((item) =>
    item.buildsOn.map(
      (prerequisite) => `  ${prerequisiteId(prerequisite)} --> ${nodeId(item.name)}`
    )
  );
  const shipsAfter = items.flatMap((item) =>
    item.shipsAfter.map(
      (prerequisite) => `  ${prerequisiteId(prerequisite)} -.-> ${nodeId(item.name)}`
    )
  );
  return [...buildsOn, ...shipsAfter];
}

export function renderGraph(items: WorkItem[]): string {
  return [
    "```mermaid",
    THEME,
    "flowchart LR",
    ...externalNodes(items),
    ...itemNodes(items),
    "",
    ...arrows(items),
    "",
    ...Object.entries(CLASS_DEFINITIONS).map(([name, style]) => `  classDef ${name} ${style}`),
    "```",
    "",
    ...LEGEND,
  ].join("\n");
}

export function renderReady(items: WorkItem[]): string {
  const isMet = metBy(items);
  const classOf = classifierFor(items);
  const link = (item: WorkItem) => `[${item.name}](${item.anchor})`;
  const list = (names: string[]) => (names.length ? names.join(", ") : "none");

  const ready = items.filter((item) => classOf(item) === "ready").map(link);
  const held = items
    .filter((item) => classOf(item) === "held")
    .map((item) => {
      const waiting = item.shipsAfter
        .filter((prerequisite) => !isMet([prerequisite]))
        .map((prerequisite) => prerequisite.name);
      return `${link(item)} (after ${waiting.join(", ")})`;
    });
  const clearToMerge = items
    .filter((item) => item.status === "in flight" && isMet(item.buildsOn) && isMet(item.shipsAfter))
    .map(link);

  return [
    `- **Ready to build:** ${list(ready)}`,
    `- **Ready to build, but can't merge yet:** ${list(held)}`,
    `- **In flight and clear to merge:** ${list(clearToMerge)}`,
  ].join("\n");
}

function fillBlocks({ markdown, items }: { markdown: string; items: WorkItem[] }): string {
  return markdown.replace(BLOCK, (_, kind: string) => {
    const body = kind === "graph" ? renderGraph(items) : renderReady(items);
    return `<!-- work-items:${kind} -->\n\n${body}\n\n<!-- /work-items:${kind} -->`;
  });
}

export function renderWorkItems(markdown: string): Result<string, WorkItemError> {
  if (!markdown.match(BLOCK)) return ok(markdown);
  return parseWorkItems(markdown).andThen((items): Result<string, WorkItemError> =>
    items ? ok(fillBlocks({ markdown, items })) : err({ reason: "NO_TABLE" })
  );
}

function markdownFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md") && !path.split(sep).includes("node_modules"))
    .map((path) => join(root, path))
    .sort();
}

export interface RenderedRoots {
  stale: string[];
  errors: string[];
}

export function renderRoots({ roots, write }: { roots: string[]; write: boolean }): RenderedRoots {
  const rendered: RenderedRoots = { stale: [], errors: [] };
  for (const file of roots.flatMap(markdownFiles)) {
    const before = readFileSync(file, "utf8");
    renderWorkItems(before).match(
      (after) => {
        if (after === before) return;
        rendered.stale.push(file);
        if (write) writeFileSync(file, after);
      },
      (error) => {
        rendered.errors.push(`${file}: ${describe(error)}`);
      }
    );
  }
  return rendered;
}

function parseRoots(args: string[]): Result<string[], UsageError> {
  const roots = args.filter((arg) => arg !== "--check");
  if (roots.length === 0) return err({ reason: "NO_ROOTS" });
  const wrong = roots.find((root) => !existsSync(root) || !statSync(root).isDirectory());
  return wrong === undefined ? ok(roots) : err({ reason: "NOT_A_DIRECTORY", root: wrong });
}

function explainUsage(error: UsageError): number {
  switch (error.reason) {
    case "NO_ROOTS":
      console.error("work-items: name at least one root, such as planning");
      return 2;
    case "NOT_A_DIRECTORY":
      console.error(`work-items: root '${error.root}' is not a directory`);
      return 2;
  }
}

function report({ rendered, check }: { rendered: RenderedRoots; check: boolean }): number {
  const { stale, errors } = rendered;
  for (const error of errors) console.error(error);
  if (errors.length) return 2;
  if (check && stale.length) {
    for (const file of stale) console.error(`${file}: work-item graph is stale`);
    console.error("\nRun this script again without --check to regenerate it.");
    return 1;
  }
  for (const file of stale) console.log(`work-items: regenerated ${file}`);
  return 0;
}

function main(): number {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  return parseRoots(args)
    .map((roots) => renderRoots({ roots, write: !check }))
    .match((rendered) => report({ rendered, check }), explainUsage);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
