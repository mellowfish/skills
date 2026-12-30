import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { assemble } from "../commands/assemble.ts";
import { prepare } from "../commands/prepare.ts";
import { parseAreas, validateAreas } from "../run/areas.ts";
import { parseManifest } from "../run/manifest.ts";
import { armFence, featureRepo, harness, read, refusalOf, runDirOf, succeed } from "./helpers.ts";

function prepared(extraCal = false) {
  const repo = featureRepo({
    branch: "abc-5-thing",
    files: {
      "src/api/routes.ts": "routes v2\n",
      "src/api/schema.ts": "schema\n",
      "src/web/page.tsx": "page\n",
      "package-lock.json": "{}\n",
    },
    baseFiles: { "README.md": "x\n", "src/api/routes.ts": "routes v1\n" },
  });
  if (extraCal) {
    mkdirSync(join(repo, ".ai"), { recursive: true });
    writeFileSync(join(repo, ".ai/review-calibration.md"), "filed calibration\n");
  }
  const testHarness = harness({ cwd: repo });
  succeed(prepare({ deps: testHarness.deps, args: { output: "planning/out-code-review.md" } }));
  const run = runDirOf({ repo, out: testHarness.out });
  armFence(run);
  const writeInRun = ({ relativePath, content }: { relativePath: string; content: string }) => {
    mkdirSync(dirname(join(run, relativePath)), { recursive: true });
    writeFileSync(join(run, relativePath), content);
  };
  const goodContext = () => {
    writeInRun({
      relativePath: "context/doomed.md",
      content: "nothing on this branch is doomed\n",
    });
    writeInRun({ relativePath: "context/settled.md", content: "nothing settled\n" });
    writeInRun({
      relativePath: "context/plan-notes.md",
      content: "No notes for the merge stage.\n",
    });
    writeInRun({
      relativePath: "context/cross-repo-requests.md",
      content: "# Cross-repo requests\n\nNone — no sibling repo is in scope for this diff.\n",
    });
    writeInRun({
      relativePath: "areas.md",
      content:
        "# Areas\n\n## api\nSteer: scrutinise the stored shape.\n\n- src/api/routes.ts\n- src/api/schema.ts\n\n## web\n\n- src/web/page.tsx\n",
    });
  };
  return { repo, run, writeInRun, goodContext };
}

describe("validateAreas", () => {
  const changed = ["a", "b", "c"];
  it("accepts a partition", () => {
    expect(validateAreas({ areas: parseAreas("## x\n- a\n- b\n## y-1\n- c\n"), changed })).toEqual(
      []
    );
  });
  it("lists every violation", () => {
    const problems = validateAreas({
      areas: parseAreas("## Bad_Slug\n- a\n- zzz\n## y\n- a\n- b\n## empty\n"),
      changed,
    });
    expect(problems.join("\n")).toMatch(/slug must match/);
    expect(problems.join("\n")).toMatch(/'zzz' is not in changed-files/);
    expect(problems.join("\n")).toMatch(/'a' is in two areas/);
    expect(problems.join("\n")).toMatch(/'c' is in no area/);
    expect(problems.join("\n")).toMatch(/area 'empty': lists no files/);
  });
});

describe("assemble", () => {
  it("refuses until the fence stage is done", () => {
    const repo = featureRepo({ branch: "abc-5-thing", files: { "src/a.ts": "a\n" } });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    expect(
      refusalOf(
        assemble({
          deps: harness({ cwd: repo }).deps,
          runArg: runDirOf({ repo, out: testHarness.out }),
        })
      )
    ).toMatch(/check-fence/);
  });

  it("refuses when inputs are missing, listing them", () => {
    const { repo, run } = prepared();
    const testHarness = harness({ cwd: repo });
    expect(refusalOf(assemble({ deps: testHarness.deps, runArg: run }))).toMatch(
      /doomed\.md[\s\S]*settled\.md[\s\S]*areas\.md[\s\S]*cross-repo-requests\.md[\s\S]*calibration/
    );
  });

  it("refuses on an invalid area map without writing prompts", () => {
    const { repo, run, writeInRun, goodContext } = prepared(true);
    goodContext();
    writeInRun({ relativePath: "areas.md", content: "## api\n- src/api/routes.ts\n" });
    const testHarness = harness({ cwd: repo });
    expect(refusalOf(assemble({ deps: testHarness.deps, runArg: run }))).toMatch(
      /'src\/api\/schema\.ts' is in no area/
    );
    expect(existsSync(join(run, "prompts"))).toBe(false);
  });

  it("writes per-area diffs and prompts", () => {
    const { repo, run, goodContext } = prepared(true);
    goodContext();
    const testHarness = harness({ cwd: repo });
    succeed(assemble({ deps: testHarness.deps, runArg: run }));
    expect(testHarness.out).toEqual(["assembled 2 area(s): api, web"]);

    const diff = read(run, "areas/api.diff");
    expect(diff).toContain("-routes v1");
    expect(diff).toContain("+routes v2");
    expect(diff).toContain("src/api/schema.ts");
    expect(diff).not.toContain("page.tsx");

    const fields = parseManifest(read(run, "manifest.md")).fields;
    const prompt = read(run, "prompts/api.md");
    expect(prompt).toContain("# Review area: api");
    expect(prompt).toContain(`Run directory: ${run}`);
    expect(prompt).toContain(`Write your findings to \`${run}/raw/api.txt\``);
    expect(prompt).toContain("- Mode: own");
    expect(prompt).toContain("- Branch: abc-5-thing");
    expect(prompt).toContain(
      `- Base: ${fields.base!.slice(0, 7)} (main) · Head: ${fields.head!.slice(0, 7)}`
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
    const { repo, run, writeInRun, goodContext } = prepared(true);
    goodContext();
    succeed(assemble({ deps: harness({ cwd: repo }).deps, runArg: run }));
    const files = read(run, "changed-files.txt").trim().split("\n");
    writeInRun({
      relativePath: "areas.md",
      content: `# Areas\n\n## everything\n\n${files.map((file) => `- ${file}`).join("\n")}\n`,
    });
    succeed(assemble({ deps: harness({ cwd: repo }).deps, runArg: run }));
    expect(readdirSync(join(run, "prompts"))).toEqual(["everything.md"]);
    expect(readdirSync(join(run, "areas"))).toEqual(["everything.diff"]);
  });

  it("copies the repo calibration, or labels a missing one as derived", () => {
    const { repo, run, writeInRun, goodContext } = prepared();
    goodContext();
    writeInRun({
      relativePath: "context/calibration.md",
      content: "derived by the context agent\n",
    });
    succeed(assemble({ deps: harness({ cwd: repo }).deps, runArg: run }));
    expect(read(run, "prompts/web.md")).toContain(
      "## Calibration — derived by this review, not yet confirmed\nderived by the context agent"
    );

    const second = prepared(true);
    second.goodContext();
    rmSync(join(second.run, "context/calibration.md"));
    succeed(assemble({ deps: harness({ cwd: second.repo }).deps, runArg: second.run }));
    expect(read(second.run, "context/calibration.md")).toBe("filed calibration\n");
  });

  it("requires and embeds fetched cross-repo files", () => {
    const { repo, run, writeInRun, goodContext } = prepared(true);
    goodContext();
    writeInRun({
      relativePath: "context/cross-repo-requests.md",
      content: "## svc\n- checkout: /x\n- ref: HEAD\n- why: w\n",
    });
    expect(refusalOf(assemble({ deps: harness({ cwd: repo }).deps, runArg: run }))).toMatch(
      /cross-repo\/svc\.md/
    );
    writeInRun({
      relativePath: "context/cross-repo/svc.md",
      content: "# Cross-repo facts — svc\n\n- resolved: abc\n",
    });
    succeed(assemble({ deps: harness({ cwd: repo }).deps, runArg: run }));
    expect(read(run, "prompts/api.md")).toContain(
      "## Cross-repo facts\nDo not read any sibling repo's files directly."
    );
    expect(read(run, "prompts/api.md")).toContain("# Cross-repo facts — svc");
  });
});
