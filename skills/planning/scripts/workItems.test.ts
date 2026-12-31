import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Result } from "./shared/result.ts";
import {
  type WorkItemError,
  describe as describeError,
  parseWorkItems,
  renderGraph,
  renderReady,
  renderRoots,
  renderWorkItems,
} from "./workItems.ts";

const TABLE = `
| Item | Repo | Builds on | Ships after | Status |
| ---- | ---- | --------- | ----------- | ------ |
| [lib-a](#lib-a) | lib-repo | — | — | done ([lib#1](https://example.com/1)) |
| [svc-b](#svc-b) | svc-repo | [lib-a](#lib-a) | — | in flight ([svc#2](https://example.com/2)) |
| [svc-c](#svc-c) | svc-repo | [lib-a](#lib-a), ABC-213 | — | todo |
| [svc-d](#svc-d) | svc-repo | [lib-a](#lib-a) | [svc-b](#svc-b) | todo |
| [ops-e](#ops-e) | — | — | — | todo |
| [svc-f](#svc-f) | svc-repo | [svc-b](#svc-b) | — | todo |
`;

function succeed<T>(result: Result<T, WorkItemError>): T {
  if (result.isErr()) throw new Error(`refused: ${describeError(result.error)}`);
  return result.value;
}

function refusal(result: Result<unknown, WorkItemError>): WorkItemError {
  if (result.isOk()) throw new Error("expected a refusal");
  return result.error;
}

const parse = (markdown: string) => succeed(parseWorkItems(markdown))!;

describe("parseWorkItems", () => {
  it("returns null for a doc without the table", () => {
    expect(succeed(parseWorkItems("| a | b |\n| - | - |\n| 1 | 2 |\n"))).toBeNull();
  });

  it("reads names, repos, statuses and prerequisites", () => {
    const items = parse(TABLE);
    expect(items.map((item) => [item.name, item.repo, item.status])).toEqual([
      ["lib-a", "lib-repo", "done"],
      ["svc-b", "svc-repo", "in flight"],
      ["svc-c", "svc-repo", "todo"],
      ["svc-d", "svc-repo", "todo"],
      ["ops-e", null, "todo"],
      ["svc-f", "svc-repo", "todo"],
    ]);
    expect(items[2]!.buildsOn).toEqual([
      { name: "lib-a", isInTable: true },
      { name: "ABC-213", isInTable: false },
    ]);
    expect(items[3]!.shipsAfter).toEqual([{ name: "svc-b", isInTable: true }]);
  });

  it("accepts the columns in any order", () => {
    const markdown =
      "| Status | Item | Ships after | Repo | Builds on |\n| - | - | - | - | - |\n| done | [x](#x) | — | r | — |\n";
    expect(parse(markdown)).toEqual([
      {
        name: "x",
        anchor: "#x",
        title: null,
        repo: "r",
        buildsOn: [],
        shipsAfter: [],
        status: "done",
      },
    ]);
  });

  it("reads an optional Title column and keeps each item's own anchor", () => {
    const markdown =
      '| Item | Title | Repo | Builds on | Ships after | Status |\n| - | - | - | - | - | - |\n| [ABC-1](#abc-1-model) | The "model" | r | — | — | todo |\n';
    const item = parse(markdown)[0]!;
    expect(item).toMatchObject({
      name: "ABC-1",
      anchor: "#abc-1-model",
      title: 'The "model"',
    });
    expect(renderGraph([item])).toContain('ABC_1["ABC-1<br/>The #quot;model#quot;"]:::ready');
    expect(renderReady([item])).toContain("**Ready to build:** [ABC-1](#abc-1-model)");
  });

  it("reads a status followed by punctuation, but not a longer word", () => {
    const row = (status: string) =>
      `| Item | Repo | Builds on | Ships after | Status |\n| - | - | - | - | - |\n| [x](#x) | r | — | — | ${status} |\n`;
    expect(parse(row("done, PR #21"))[0]!.status).toBe("done");
    expect(parse(row("done (#21)"))[0]!.status).toBe("done");
    expect(refusal(parseWorkItems(row("todone"))).reason).toBe("UNKNOWN_STATUS");
  });

  it("refuses an unknown status", () => {
    expect(refusal(parseWorkItems(TABLE.replace("| todo |", "| blocked |"))).reason).toBe(
      "UNKNOWN_STATUS"
    );
  });

  it("refuses a link to an item not in the table", () => {
    const markdown = TABLE.replace("[svc-b](#svc-b) | — | todo", "[nope](#nope) | — | todo");
    expect(describeError(refusal(parseWorkItems(markdown)))).toMatch(/names 'nope'/);
  });

  it("refuses an item cell that is not a link to its section", () => {
    expect(refusal(parseWorkItems(TABLE.replace("[ops-e](#ops-e)", "ops-e")))).toEqual({
      reason: "NOT_A_SECTION_LINK",
      cell: "ops-e",
    });
  });

  it("refuses an item listed twice", () => {
    const markdown = TABLE + "| [lib-a](#lib-a) | lib-repo | — | — | done |\n";
    expect(describeError(refusal(parseWorkItems(markdown)))).toMatch(/listed twice/);
  });
});

describe("renderGraph", () => {
  const graph = renderGraph(parse(TABLE));

  it("pins a light theme and SVG labels with dark text, whatever the viewer's mode", () => {
    const init = /^```mermaid\n%%\{init: (.*)\}%%\n/.exec(graph);
    expect(JSON.parse(init![1]!)).toMatchObject({
      theme: "base",
      flowchart: { htmlLabels: false },
      themeVariables: { primaryTextColor: "#1f2328" },
    });
  });

  it("groups items by repo and leaves repo-less items ungrouped", () => {
    expect(graph).toContain('  subgraph repo_svc_repo["svc-repo"]\n    svc_b["svc-b"]:::inflight');
    expect(graph).toMatch(/\n {2}ops_e\["ops-e"\]:::ready\n/);
  });

  it("colors each item by its status", () => {
    expect(graph).toContain('lib_a["lib-a"]:::done');
    expect(graph).toContain('svc_c["svc-c"]:::todo');
  });

  it("colors a todo item with nothing left to build on as ready, or held when it can't merge yet", () => {
    expect(graph).toContain('ops_e["ops-e"]:::ready');
    expect(graph).toContain('svc_d["svc-d"]:::held');
    expect(graph).toContain('svc_f["svc-f"]:::todo');
  });

  it("draws builds-on solid and ships-after dashed, and external prerequisites as their own nodes", () => {
    expect(graph).toContain("  lib_a --> svc_b");
    expect(graph).toContain("  ext_ABC_213 --> svc_c");
    expect(graph).toContain("  svc_b -.-> svc_d");
    expect(graph).toContain('  ext_ABC_213["ABC-213"]:::external');
  });
});

describe("renderReady", () => {
  const ready = renderReady(parse(TABLE));

  it("lists todo items whose builds-on and ships-after are all done as ready to build", () => {
    expect(ready).toContain("- **Ready to build:** [ops-e](#ops-e)\n");
  });

  it("holds back an item whose ships-after is not done, naming what it waits on", () => {
    expect(ready).toContain(
      "- **Ready to build, but can't merge yet:** [svc-d](#svc-d) (after svc-b)\n"
    );
  });

  it("never treats an external prerequisite or an unfinished item as done", () => {
    expect(ready).not.toContain("svc-c");
    expect(ready).not.toContain("svc-f");
  });

  it("lists in-flight items whose prerequisites are all done as clear to merge", () => {
    expect(ready).toContain("- **In flight and clear to merge:** [svc-b](#svc-b)");
  });

  it("says none for an empty list", () => {
    expect(renderReady(parse(TABLE.replace(/\| todo \|/g, "| done |")))).toContain(
      "- **Ready to build:** none"
    );
  });
});

describe("renderWorkItems", () => {
  const doc = `# Plan\n${TABLE}\n<!-- work-items:ready -->\nstale\n<!-- /work-items:ready -->\n\n<!-- work-items:graph -->\n<!-- /work-items:graph -->\n`;

  it("leaves a doc without markers untouched, table or not", () => {
    expect(succeed(renderWorkItems(`# Plan\n${TABLE}`))).toBe(`# Plan\n${TABLE}`);
  });

  it("fills every marker block", () => {
    const out = succeed(renderWorkItems(doc));
    expect(out).not.toContain("stale");
    expect(out).toContain("<!-- work-items:ready -->\n\n- **Ready to build:**");
    expect(out).toContain("<!-- work-items:graph -->\n\n```mermaid\n%%{init: ");
    expect(out).toContain("}}%%\nflowchart LR\n");
  });

  it("is idempotent", () => {
    const once = succeed(renderWorkItems(doc));
    expect(succeed(renderWorkItems(once))).toBe(once);
  });

  it("refuses markers with no table", () => {
    const markdown = "<!-- work-items:graph -->\n<!-- /work-items:graph -->\n";
    expect(describeError(refusal(renderWorkItems(markdown)))).toMatch(/no work-item table/);
  });
});

describe("renderRoots", () => {
  const doc = `# Plan\n${TABLE}\n<!-- work-items:ready -->\n<!-- /work-items:ready -->\n`;

  function tree(): string {
    const root = mkdtempSync(join(tmpdir(), "work-items-"));
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "nested", "README.md"), doc);
    writeFileSync(join(root, "plain.md"), "# No markers\n");
    return root;
  }

  it("reports a stale doc under --check without writing it", () => {
    const root = tree();
    const file = join(root, "nested", "README.md");
    expect(renderRoots({ roots: [root], write: false })).toEqual({ stale: [file], errors: [] });
    expect(readFileSync(file, "utf8")).toBe(doc);
  });

  it("rewrites a stale doc, after which it is clean", () => {
    const root = tree();
    renderRoots({ roots: [root], write: true });
    expect(renderRoots({ roots: [root], write: false })).toEqual({ stale: [], errors: [] });
  });

  it("collects a malformed table as an error rather than throwing", () => {
    const root = tree();
    writeFileSync(join(root, "bad.md"), doc.replace("| todo |", "| blocked |"));
    expect(renderRoots({ roots: [root], write: false }).errors).toEqual([
      expect.stringMatching(/bad\.md: .*must start with todo/),
    ]);
  });
});
