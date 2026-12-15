import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assemble, parseAreas, validateAreas } from "../lib/assemble.ts";
import { parseManifest } from "../lib/manifest.ts";
import { prepare } from "../lib/prepare.ts";
import { armFence, featureRepo, harness, read, runDirOf } from "./helpers.ts";

function prepared(extraCal = false) {
  const repo = featureRepo(
    "abc-5-thing",
    {
      "src/api/routes.ts": "routes v2\n",
      "src/api/schema.ts": "schema\n",
      "src/web/page.tsx": "page\n",
      "package-lock.json": "{}\n",
    },
    { "README.md": "x\n", "src/api/routes.ts": "routes v1\n" }
  );
  if (extraCal) {
    fs.mkdirSync(path.join(repo, ".ai"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".ai/review-calibration.md"), "filed calibration\n");
  }
  const h = harness(repo);
  prepare(h.deps, { output: "planning/out-code-review.md" });
  const run = runDirOf(repo, h.out);
  armFence(run);
  const w = (rel: string, c: string) => {
    fs.mkdirSync(path.dirname(path.join(run, rel)), { recursive: true });
    fs.writeFileSync(path.join(run, rel), c);
  };
  const goodContext = () => {
    w("context/doomed.md", "nothing on this branch is doomed\n");
    w("context/settled.md", "nothing settled\n");
    w("context/plan-notes.md", "No notes for the merge stage.\n");
    w(
      "context/cross-repo-requests.md",
      "# Cross-repo requests\n\nNone — no sibling repo is in scope for this diff.\n"
    );
    w(
      "areas.md",
      "# Areas\n\n## api\nSteer: scrutinise the stored shape.\n\n- src/api/routes.ts\n- src/api/schema.ts\n\n## web\n\n- src/web/page.tsx\n"
    );
  };
  return { repo, run, w, goodContext };
}

describe("validateAreas", () => {
  const changed = ["a", "b", "c"];
  it("accepts a partition", () => {
    expect(validateAreas(parseAreas("## x\n- a\n- b\n## y-1\n- c\n").areas, changed)).toEqual([]);
  });
  it("lists every violation", () => {
    const p = validateAreas(
      parseAreas("## Bad_Slug\n- a\n- zzz\n## y\n- a\n- b\n## empty\n").areas,
      changed
    );
    expect(p.join("\n")).toMatch(/slug must match/);
    expect(p.join("\n")).toMatch(/'zzz' is not in changed-files/);
    expect(p.join("\n")).toMatch(/'a' is in two areas/);
    expect(p.join("\n")).toMatch(/'c' is in no area/);
    expect(p.join("\n")).toMatch(/area 'empty': lists no files/);
  });
});

describe("assemble", () => {
  it("refuses until the fence stage is done", () => {
    const repo = featureRepo("abc-5-thing", { "src/a.ts": "a\n" });
    const h = harness(repo);
    prepare(h.deps, {});
    expect(() => assemble(harness(repo).deps, runDirOf(repo, h.out))).toThrow(/check-fence/);
  });

  it("refuses when inputs are missing, listing them", () => {
    const { repo, run } = prepared();
    const h = harness(repo);
    expect(() => assemble(h.deps, run)).toThrow(
      /doomed\.md[\s\S]*settled\.md[\s\S]*areas\.md[\s\S]*cross-repo-requests\.md[\s\S]*calibration/
    );
  });

  it("refuses on an invalid area map without writing prompts", () => {
    const { repo, run, w, goodContext } = prepared(true);
    goodContext();
    w("areas.md", "## api\n- src/api/routes.ts\n");
    const h = harness(repo);
    expect(() => assemble(h.deps, run)).toThrow(/'src\/api\/schema\.ts' is in no area/);
    expect(fs.existsSync(path.join(run, "prompts"))).toBe(false);
  });

  it("writes per-area diffs and prompts", () => {
    const { repo, run, goodContext } = prepared(true);
    goodContext();
    const h = harness(repo);
    assemble(h.deps, run);
    expect(h.out).toEqual(["assembled 2 area(s): api, web"]);

    const diff = read(run, "areas/api.diff");
    expect(diff).toContain("-routes v1");
    expect(diff).toContain("+routes v2");
    expect(diff).toContain("src/api/schema.ts");
    expect(diff).not.toContain("page.tsx");

    const m = parseManifest(read(run, "manifest.md")).fields;
    const prompt = read(run, "prompts/api.md");
    expect(prompt).toContain("# Review area: api");
    expect(prompt).toContain(`Run directory: ${run}`);
    expect(prompt).toContain(`Write your findings to \`${run}/raw/api.txt\``);
    expect(prompt).toContain("- Mode: own");
    expect(prompt).toContain("- Branch: abc-5-thing");
    expect(prompt).toContain(
      `- Base: ${m.base!.slice(0, 7)} (main) · Head: ${m.head!.slice(0, 7)}`
    );
    expect(prompt).toContain(`- Diff: \`${run}/areas/api.diff\``);
    expect(prompt).toContain("- Planning doc: none");
    expect(prompt).toContain("- Steer: scrutinise the stored shape.");
    expect(prompt).toContain("- src/api/routes.ts\n- src/api/schema.ts\n");
    expect(prompt).toContain("## Calibration — filed\nfiled calibration");
    expect(prompt).toContain("## Doomed surfaces\nnothing on this branch is doomed");
    expect(prompt).toContain("## Settled decisions\nnothing settled");
    expect(prompt).toContain("None — no sibling repo is in scope for this diff.");
    expect(read(run, "prompts/web.md")).not.toContain("Steer:");
  });

  it("drops a renamed area's old prompt and diff on re-assemble", () => {
    const { repo, run, w, goodContext } = prepared(true);
    goodContext();
    assemble(harness(repo).deps, run);
    const files = read(run, "changed-files.txt").trim().split("\n");
    w("areas.md", `# Areas\n\n## everything\n\n${files.map((f) => `- ${f}`).join("\n")}\n`);
    assemble(harness(repo).deps, run);
    expect(fs.readdirSync(path.join(run, "prompts"))).toEqual(["everything.md"]);
    expect(fs.readdirSync(path.join(run, "areas"))).toEqual(["everything.diff"]);
  });

  it("copies the repo calibration, or labels a missing one as derived", () => {
    const { repo, run, w, goodContext } = prepared();
    goodContext();
    w("context/calibration.md", "derived by the context agent\n");
    assemble(harness(repo).deps, run);
    expect(read(run, "prompts/web.md")).toContain(
      "## Calibration — derived by this review, not yet confirmed\nderived by the context agent"
    );

    const b = prepared(true);
    b.goodContext();
    fs.rmSync(path.join(b.run, "context/calibration.md"));
    assemble(harness(b.repo).deps, b.run);
    expect(read(b.run, "context/calibration.md")).toBe("filed calibration\n");
  });

  it("requires and embeds fetched cross-repo files", () => {
    const { repo, run, w, goodContext } = prepared(true);
    goodContext();
    w("context/cross-repo-requests.md", "## svc\n- checkout: /x\n- ref: HEAD\n- why: w\n");
    expect(() => assemble(harness(repo).deps, run)).toThrow(/cross-repo\/svc\.md/);
    w("context/cross-repo/svc.md", "# Cross-repo facts — svc\n\n- resolved: abc\n");
    assemble(harness(repo).deps, run);
    expect(read(run, "prompts/api.md")).toContain(
      "## Cross-repo facts\nDo not read any sibling repo's files directly."
    );
    expect(read(run, "prompts/api.md")).toContain("# Cross-repo facts — svc");
  });
});
