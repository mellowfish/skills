import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fetchCrossRepo } from "../lib/fetch.ts";
import { parseRequests } from "../lib/requests.ts";
import { commit, harness, initRepo, read, tmp } from "./helpers.ts";

function runWith(requests: string) {
  const run = tmp();
  fs.mkdirSync(path.join(run, "context"), { recursive: true });
  fs.writeFileSync(path.join(run, "context/cross-repo-requests.md"), requests);
  return run;
}

describe("parseRequests", () => {
  it("parses sections, backticks, multi-valued keys", () => {
    const r = parseRequests(
      "# Cross-repo requests\n\n## svc\n- checkout: ~/x\n- ref: origin/main\n- why: stale\n- show: a.ts\n- show: `b.ts`\n- grep: `ERR_` -- src/a src/b\n- grep: plain\n"
    );
    expect(r).toEqual([
      {
        repo: "svc",
        checkout: "~/x",
        ref: "origin/main",
        why: "stale",
        show: ["a.ts", "b.ts"],
        grep: [
          { pattern: "ERR_", paths: ["src/a", "src/b"] },
          { pattern: "plain", paths: [] },
        ],
        errors: [],
      },
    ]);
  });
  it("has no sections for the explicit empty answer", () => {
    expect(
      parseRequests("# Cross-repo requests\n\nNone — no sibling repo is in scope for this diff.\n")
    ).toEqual([]);
  });
});

describe("fetch", () => {
  function sibling() {
    const repo = initRepo();
    commit(repo, {
      "src/errors.ts": "export const ERROR_CODE_A = 1;\nexport const ERROR_CODE_B = 2;\n",
    });
    const sha = commit(repo, { "src/other.ts": "x\n" });
    // working tree diverges from the ref: the ref is what must be read
    fs.writeFileSync(path.join(repo, "src/errors.ts"), "stale working tree\n");
    return { repo, sha };
  }

  it("does nothing with no sections", () => {
    const run = runWith("None — no sibling repo is in scope for this diff.\n");
    const h = harness(tmp());
    expect(fetchCrossRepo(h.deps, run)).toBe(0);
    expect(h.out[0]).toMatch(/nothing to fetch/);
    expect(fs.existsSync(path.join(run, "context/cross-repo"))).toBe(false);
  });

  it("reads show and grep at the ref, records the resolved sha and a best-effort fetch failure", () => {
    const { repo, sha } = sibling();
    const run = runWith(
      `## svc\n- checkout: ${repo}\n- ref: HEAD\n- why: the plan names it\n- show: src/errors.ts\n- show: nope.ts\n- grep: \`ERROR_CODE_\` -- src\n- grep: absent_thing -- src\n- grep: \`absent_thing|ERROR_CODE_A\` -- src\n`
    );
    const h = harness(tmp());
    expect(fetchCrossRepo(h.deps, run)).toBe(0);
    const md = read(run, "context/cross-repo/svc.md");
    expect(md).toContain(`- resolved: ${sha}`);
    expect(md).toContain("- why: the plan names it");
    expect(md).toMatch(/- fetch: failed — .*local copy/); // no origin remote
    expect(md).toContain("export const ERROR_CODE_A = 1;");
    expect(md).not.toContain("stale working tree");
    expect(md).toContain("### show nope.ts");
    expect(md).toMatch(/error: .*nope\.ts/);
    expect(md).toContain("src/errors.ts:1:export const ERROR_CODE_A");
    expect(md).not.toContain("HEAD:src/errors.ts");
    expect(md).toContain("### grep absent_thing -- src\n\nno matches");
    // alternation is extended regex, not a literal `|`
    expect(md).toMatch(/### grep absent_thing\|ERROR_CODE_A -- src\n\n```\nsrc\/errors\.ts:1:/);
  });

  it("caps an item at 400 lines with a note", () => {
    const repo = initRepo();
    commit(repo, {
      "big.txt": Array.from({ length: 450 }, (_, i) => `line${i}`).join("\n") + "\n",
    });
    const run = runWith(`## big\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n- show: big.txt\n`);
    fetchCrossRepo(harness(tmp()).deps, run);
    const md = read(run, "context/cross-repo/big.md");
    expect(md).toContain("line399");
    expect(md).not.toContain("line400\n");
    expect(md).toContain("[truncated: 50 more lines");
  });

  it("fails one bad repo but still writes the others, exiting non-zero", () => {
    const { repo } = sibling();
    const notRepo = tmp();
    const run = runWith(
      `## bad\n- checkout: ${notRepo}\n- ref: HEAD\n- why: w\n\n## badref\n- checkout: ${repo}\n- ref: no-such\n- why: w\n\n## good\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n- show: src/other.ts\n`
    );
    const h = harness(tmp());
    expect(fetchCrossRepo(h.deps, run)).toBe(1);
    expect(h.err.join("\n")).toMatch(/bad: .* is not a git repository/);
    expect(h.err.join("\n")).toMatch(/badref: ref 'no-such' does not resolve/);
    expect(fs.existsSync(path.join(run, "context/cross-repo/good.md"))).toBe(true);
    expect(fs.existsSync(path.join(run, "context/cross-repo/bad.md"))).toBe(false);
  });

  it("names an owner/repo section's file for its last segment, and refuses two that collide", () => {
    const { repo } = sibling();
    const run = runWith(
      `## acme/svc\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n\n## acme/dup\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n\n## other/dup\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n\n## acme/..\n- checkout: ${repo}\n- ref: HEAD\n- why: w\n`
    );
    const h = harness(tmp());
    expect(fetchCrossRepo(h.deps, run)).toBe(1);
    expect(read(run, "context/cross-repo/svc.md")).toContain("- repo: acme/svc");
    expect(fs.existsSync(path.join(run, "context/cross-repo/dup.md"))).toBe(false);
    expect(h.err.join("\n")).toMatch(/acme\/dup: more than one section names a repo ending 'dup'/);
    expect(h.err.join("\n")).toMatch(/acme\/\.\.: its last path segment is not a safe file name/);
  });
});
