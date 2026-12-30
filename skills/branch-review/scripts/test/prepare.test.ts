import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../commands/cli.ts";
import { prepare } from "../commands/prepare.ts";
import { slugify, ticketFromBranch } from "../lib/util.ts";
import { EXCLUSIONS, isExcluded } from "../prepare/exclusions.ts";
import { deriveOutputPath, findPlanningDoc } from "../prepare/planning.ts";
import { parseManifest } from "../run/manifest.ts";
import {
  commit,
  featureRepo,
  harness,
  initRepo,
  makeTempDir,
  ok,
  read,
  refusalOf,
  runDirOf,
  sh,
  succeed,
} from "./helpers.ts";

describe("ticketFromBranch", () => {
  it.each([
    ["abc-42-add-search", "ABC-42"],
    ["ABC-123", "ABC-123"],
    ["alice/abc-12-x", "ABC-12"],
    ["docs-phase-2-things", null],
    ["fix-phase-2", null],
    ["main", null],
    ["abc-12x", null],
  ])("%s -> %s", (branch, want) => {
    expect(ticketFromBranch(branch)).toBe(want);
  });
});

describe("slugify", () => {
  it("lowercases, collapses, trims, caps", () => {
    expect(slugify({ text: "Alice/ABC-123_Sign In!!" })).toBe("alice-abc-123-sign-in");
    expect(slugify({ text: "a".repeat(80) }).length).toBe(50);
    expect(slugify({ text: "///" })).toBe("branch");
  });
});

describe("isExcluded", () => {
  it("covers every category at any depth", () => {
    for (const path of [
      "package-lock.json",
      "apps/web/yarn.lock",
      "Package.resolved",
      "dist/a.js",
      "packages/x/build/a.js",
      "a/node_modules/b/c.js",
      "src/__generated__/t.ts",
      "x/.next/y",
      "a.min.js",
      "a.js.map",
      "api.generated.ts",
      "x.pb.go",
      "x_pb2.py",
      ".ai/review-calibration.md",
    ]) {
      expect(isExcluded(path), path).toBe(true);
    }
    for (const path of [
      "src/build.ts",
      "distant/a.ts",
      "src/out.ts",
      "README.md",
      "docs/review-calibration.md",
    ]) {
      expect(isExcluded(path), path).toBe(false);
    }
    expect(EXCLUSIONS.lockfiles.length).toBeGreaterThan(5);
  });
});

describe("planning helpers", () => {
  const tracked = new Set([
    "planning/ABC-123-sign-in/README.md",
    "planning/ABC-123-sign-in/reviews/ABC-123-code-review.md",
    "planning/ABC-5-other.md",
    "planning/other.md",
    "docs/planning/old.md",
  ]);
  it("prefers ticket-folder, never a code-review file, and respects number boundaries", () => {
    expect(findPlanningDoc({ tracked, ticket: "ABC-123", branch: "abc-123-sign-in" })).toEqual({
      path: "planning/ABC-123-sign-in/README.md",
      source: "ticket-folder",
    });
    expect(findPlanningDoc({ tracked, ticket: "ABC-12", branch: "abc-12-x" }).source).toBe("none");
  });
  it("finds none without a ticket, however many planning docs the repo holds", () => {
    expect(findPlanningDoc({ tracked, ticket: null, branch: "some-work" })).toEqual({
      path: null,
      source: "none",
    });
  });
  it("finds a plan folder named exactly as a branch without a ticket", () => {
    const withFolder = new Set([
      ...tracked,
      "planning/sign-in-flow/README.md",
      "planning/sign-in-flow-v2/README.md",
      "planning/sign-in-flow.md",
    ]);
    expect(findPlanningDoc({ tracked: withFolder, ticket: null, branch: "sign-in-flow" })).toEqual({
      path: "planning/sign-in-flow/README.md",
      source: "branch-folder",
    });
    expect(
      findPlanningDoc({ tracked: withFolder, ticket: null, branch: "alice/sign-in-flow" }).path
    ).toBe("planning/sign-in-flow/README.md");
    expect(findPlanningDoc({ tracked: withFolder, ticket: null, branch: "sign-in" }).source).toBe(
      "none"
    );
  });
  it("derives output paths", () => {
    expect(
      deriveOutputPath({ doc: "planning/ABC-1/README.md", ticket: "ABC-1", branch: "work" })
    ).toBe("planning/ABC-1/reviews/ABC-1-code-review.md");
    expect(
      deriveOutputPath({ doc: "planning/ABC-1/README.md", ticket: null, branch: "work" })
    ).toBe("planning/ABC-1/reviews/ABC-1-code-review.md");
    expect(deriveOutputPath({ doc: "planning/plan.md", ticket: "ABC-2", branch: "work" })).toBe(
      "planning/ABC-2-code-review.md"
    );
    expect(deriveOutputPath({ doc: "docs/planning/plan.md", ticket: null, branch: "work" })).toBe(
      "docs/planning/plan-code-review.md"
    );
    expect(deriveOutputPath({ doc: null, ticket: "ABC-3", branch: "work" })).toBe(
      "planning/ABC-3-code-review.md"
    );
    expect(deriveOutputPath({ doc: null, ticket: null, branch: "work" })).toBe(
      "planning/work-code-review.md"
    );
    expect(deriveOutputPath({ doc: null, ticket: null, branch: "feature/rate-limit" })).toBe(
      "planning/rate-limit-code-review.md"
    );
    expect(deriveOutputPath({ doc: null, ticket: null, branch: "feature/" })).toBeNull();
  });
});

describe("prepare — own mode", () => {
  const files = {
    "src/a.ts": "a\n",
    "src/b.ts": "b\n",
    "package-lock.json": "{}\n",
    "dist/out.js": "x\n",
    "planning/ABC-123-sign-in/README.md": "# plan\n",
  };

  it("writes the run directory, manifest and changed files", () => {
    const repo = featureRepo({ branch: "abc-123-sign-in", files });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const run = runDirOf({ repo, out: testHarness.out });
    expect(relative(repo, run)).toBe(".branch-review/20261113-1432-abc-123-sign-in");
    expect(read(repo, ".branch-review/.gitignore")).toBe("*\n");
    const manifest = parseManifest(read(run, "manifest.md"));
    expect(manifest.fields).toMatchObject({
      repo,
      "skill-dir": resolve(import.meta.dirname, "../.."),
      mode: "own",
      branch: "abc-123-sign-in",
      "base-ref": "main",
      base: sh(repo, "rev-parse", "main"),
      head: sh(repo, "rev-parse", "HEAD"),
      ticket: "ABC-123",
      "planning-doc": "planning/ABC-123-sign-in/README.md",
      "planning-doc-source": "ticket-folder",
      "findings-file": "planning/ABC-123-sign-in/reviews/ABC-123-code-review.md",
      "stamp-host": "planning/ABC-123-sign-in/README.md",
      calibration: "missing",
      "changed-files": "3 (2 excluded)",
      "prior-passes": "0",
      pruned: "0",
    });
    expect(manifest.fields.pr).toBeUndefined();
    expect(manifest.excluded).toEqual(["dist/out.js", "package-lock.json"]);
    expect(manifest.stages).toEqual(["prepare: done 14:32 — 3 files"]);
    expect(read(run, "changed-files.txt")).toBe(
      "planning/ABC-123-sign-in/README.md\nsrc/a.ts\nsrc/b.ts\n"
    );
    expect(testHarness.out).toHaveLength(2);
    expect(testHarness.out[1]).toContain("3 files (2 excluded)");
  });

  it("lists a file with a non-ASCII name as it is", () => {
    const repo = featureRepo({ branch: "abc-1-x", files: { "docs/café.md": "a\n" } });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const run = runDirOf({ repo, out: testHarness.out });
    expect(read(run, "changed-files.txt")).toBe("docs/café.md\n");
  });

  it("collides to -2 and -3 within the same minute", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: { output: "planning/o1-code-review.md" } }));
    succeed(prepare({ deps: testHarness.deps, args: { output: "planning/o2-code-review.md" } }));
    succeed(prepare({ deps: testHarness.deps, args: { output: "planning/o3-code-review.md" } }));
    const runs = readdirSync(join(repo, ".branch-review")).filter((name) => name !== ".gitignore");
    expect(runs.sort()).toEqual([
      "20261113-1432-abc-1-x",
      "20261113-1432-abc-1-x-2",
      "20261113-1432-abc-1-x-3",
    ]);
  });

  it("copies a filed calibration verbatim", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    mkdirSync(join(repo, ".ai"), { recursive: true });
    writeFileSync(join(repo, ".ai/review-calibration.md"), "# cal\nhigh stakes\n");
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const run = runDirOf({ repo, out: testHarness.out });
    expect(read(run, "context/calibration.md")).toBe("# cal\nhigh stakes\n");
    expect(parseManifest(read(run, "manifest.md")).fields.calibration).toBe("filed");
  });

  it("splits a brief into the run's context and its withheld leads", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    const briefFile = join(makeTempDir(), "brief.md");
    writeFileSync(
      briefFile,
      [
        "# Brief",
        "",
        "## Settled",
        "- the config key rename is handled in the CLI",
        "",
        "## Leads",
        "1. a retried webhook delivers twice",
        "2. an archived invoice still shows as Due",
        "",
        "## Counterpart",
        "- other-client at origin/feature, head abc1234",
        "",
      ].join("\n")
    );
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: { brief: briefFile } }));
    const run = runDirOf({ repo, out: testHarness.out });
    const context = read(run, "context/brief.md");
    expect(context).toMatch(/## Settled/);
    expect(context).toMatch(/## Counterpart/);
    expect(context).not.toMatch(/Leads|delivers twice/);
    expect(read(run, "leads.md")).toMatch(/^## Leads\n1\. a retried .*\n2\. an archived/);
    const fields = parseManifest(read(run, "manifest.md")).fields;
    expect(fields.brief).toBe("context/brief.md");
    expect(fields.leads).toBe("2");
    expect(testHarness.out.join("\n")).toMatch(/brief: yes · leads: 2/);
  });

  it("records no brief without one, and refuses a missing, empty or unlisted one", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const run = runDirOf({ repo, out: testHarness.out });
    const fields = parseManifest(read(run, "manifest.md")).fields;
    expect([fields.brief, fields.leads]).toEqual(["none", "none"]);
    expect(existsSync(join(run, "leads.md"))).toBe(false);

    const dir = makeTempDir();
    expect(
      refusalOf(
        prepare({ deps: harness({ cwd: repo }).deps, args: { brief: join(dir, "nope.md") } })
      )
    ).toMatch(/does not exist/);
    writeFileSync(join(dir, "empty.md"), "# Brief\n\n## Settled\n");
    expect(
      refusalOf(
        prepare({ deps: harness({ cwd: repo }).deps, args: { brief: join(dir, "empty.md") } })
      )
    ).toMatch(/is empty/);
    writeFileSync(join(dir, "prose.md"), "## Leads\nthe retry looks wrong\n");
    expect(
      refusalOf(
        prepare({ deps: harness({ cwd: repo }).deps, args: { brief: join(dir, "prose.md") } })
      )
    ).toMatch(/no list items/);
    for (const heading of ["## Leads:", "## Leads (from the parity pass)", "# Leads", "### Lead"]) {
      writeFileSync(join(dir, "near.md"), `${heading}\n- the retry looks wrong\n`);
      expect(
        refusalOf(
          prepare({ deps: harness({ cwd: repo }).deps, args: { brief: join(dir, "near.md") } })
        )
      ).toMatch(/looks like a leads section/);
    }
  });

  it("takes the calibration from another ref when asked", () => {
    const repo = featureRepo({
      branch: "abc-1-x",
      files: { ...files, ".ai/review-calibration.md": "# cal\nold\n" },
    });
    sh(repo, "switch", "-q", "-c", "cal-update");
    commit({ repo, files: { ".ai/review-calibration.md": "# cal\nnew parity rule\n" } });
    sh(repo, "switch", "-q", "abc-1-x");
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: { calibrationRef: "cal-update" } }));
    const run = runDirOf({ repo, out: testHarness.out });
    expect(read(run, "context/calibration.md")).toBe("# cal\nnew parity rule\n");
    const fields = parseManifest(read(run, "manifest.md")).fields;
    expect([fields.calibration, fields["calibration-ref"]]).toEqual(["filed", "cal-update"]);

    expect(
      refusalOf(
        prepare({ deps: harness({ cwd: repo }).deps, args: { calibrationRef: "no-such-ref" } })
      )
    ).toMatch(/does not resolve/);
    expect(
      refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: { calibrationRef: "main" } }))
    ).toMatch(/has no \.ai\/review-calibration\.md/);
  });

  it("notes modified tracked files but never reviews them", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    writeFileSync(join(repo, "src/a.ts"), "dirty\n");
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    expect(testHarness.out.join("\n")).toMatch(/note: 1 modified tracked file/);
  });

  it("refuses with nothing written", () => {
    const repo = featureRepo({ branch: "abc-1-x", files: { "package-lock.json": "{}\n" } });
    const testHarness = harness({ cwd: repo });
    expect(refusalOf(prepare({ deps: testHarness.deps, args: {} }))).toMatch(/nothing to review/);
    expect(existsSync(join(repo, ".branch-review"))).toBe(false);
  });

  it("refuses when there is no commit ahead, detached HEAD, or no usable output name", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    sh(repo, "switch", "-q", "main");
    expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: {} }))).toMatch(
      /no commits ahead of main/
    );
    sh(repo, "switch", "-q", "--detach", "abc-1-x");
    expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: {} }))).toMatch(/detached/);

    const bare = featureRepo({ branch: "ü", files: { "src/a.ts": "a\n" } });
    expect(refusalOf(prepare({ deps: harness({ cwd: bare }).deps, args: {} }))).toMatch(/--output/);
    expect(existsSync(join(bare, ".branch-review"))).toBe(false);
  });

  it("takes the base from origin/main over a stale local main, and names it", () => {
    const repo = initRepo();
    const stale = commit({ repo, files: { "README.md": "x\n" } });
    const moved = commit({ repo, files: { "src/merged-since.ts": "m\n" } });
    sh(repo, "update-ref", "refs/remotes/origin/main", moved);
    sh(repo, "switch", "-q", "-c", "abc-1-x");
    sh(repo, "branch", "-q", "-f", "main", stale);
    commit({ repo, files });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const fields = parseManifest(
      read(runDirOf({ repo, out: testHarness.out }), "manifest.md")
    ).fields;
    expect(fields["base-ref"]).toBe("origin/main");
    expect(fields.base).toBe(moved);
    expect(read(runDirOf({ repo, out: testHarness.out }), "changed-files.txt")).not.toContain(
      "merged-since"
    );
    expect(testHarness.out[1]).toContain("(base from origin/main)");
  });

  it("refuses a branch behind its base, asking for a rebase", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    sh(repo, "switch", "-q", "main");
    const ahead = commit({ repo, files: { "src/later.ts": "l\n" } });
    sh(repo, "update-ref", "refs/remotes/origin/main", ahead);
    sh(repo, "switch", "-q", "abc-1-x");
    expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: {} }))).toMatch(
      /1 commit\(s\) behind origin\/main — rebase/
    );
    expect(existsSync(join(repo, ".branch-review"))).toBe(false);
  });

  it("refuses an --output the merger's write fence would refuse", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    for (const output of [
      "reviews/x-code-review.md",
      "planning/x.md",
      "planning/x-code-review.txt",
    ]) {
      expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: { output } }))).toMatch(
        /merge stage can write only/
      );
    }
    expect(existsSync(join(repo, ".branch-review"))).toBe(false);
    succeed(
      prepare({
        deps: harness({ cwd: repo }).deps,
        args: { output: "docs/planning/x-code-review-second-pass.md" },
      })
    );
  });

  it("converts an absolute --output inside the repo, warning, and refuses one outside or with ..", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    for (const output of [
      `${makeTempDir()}/planning/x-code-review.md`,
      "../planning/x-code-review.md",
    ]) {
      const testHarness = harness({ cwd: repo });
      expect(run({ argv: ["prepare", "--output", output], deps: testHarness.deps }), output).toBe(
        1
      );
      expect(testHarness.err.join("\n")).toMatch(
        /refused: --output .* (outside the repo|\.\. segment)/
      );
    }
    expect(existsSync(join(repo, ".branch-review"))).toBe(false);
    const testHarness = harness({ cwd: repo });
    expect(
      run({
        argv: ["prepare", "--output", `${repo}/planning/x-code-review.md`],
        deps: testHarness.deps,
      })
    ).toBe(0);
    expect(testHarness.err.join("\n")).toMatch(
      /warning: --output .* is absolute — using planning\/x-code-review\.md/
    );
    expect(read(runDirOf({ repo, out: testHarness.out }), "manifest.md")).toContain(
      "findings-file: planning/x-code-review.md"
    );
  });

  it("refuses when the output exists, suggesting a suffix", () => {
    const repo = featureRepo({
      branch: "abc-123-sign-in",
      files: {
        ...files,
        "planning/ABC-123-sign-in/reviews/ABC-123-code-review.md": "old\n",
      },
    });
    expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: {} }))).toMatch(
      /-second-pass/
    );
  });

  it("uses origin/main when there is no local main, and --base overrides", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    const base = sh(repo, "rev-parse", "main");
    sh(repo, "update-ref", "refs/remotes/origin/main", base);
    sh(repo, "branch", "-q", "-m", "main", "trunk");
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const manifest = parseManifest(read(runDirOf({ repo, out: testHarness.out }), "manifest.md"));
    expect(manifest.fields["base-ref"]).toBe("origin/main");
    const laterHarness = harness({ cwd: repo });
    succeed(
      prepare({
        deps: laterHarness.deps,
        args: { base: "trunk", output: "planning/x-code-review.md" },
      })
    );
    expect(
      parseManifest(read(runDirOf({ repo, out: laterHarness.out }), "manifest.md")).fields[
        "base-ref"
      ]
    ).toBe("trunk");
  });

  it("finds no planning doc unless one is named for the ticket", () => {
    // a ticket with no doc of its own ignores the one the branch touches and the repo's others
    const nestedPlanRepo = featureRepo({
      branch: "ABC-7-work",
      files: { "planning/new.md": "n\n", "src/a.ts": "a\n" },
      baseFiles: { "README.md": "x\n", "planning/old.md": "o\n" },
    });
    const nestedHarness = harness({ cwd: nestedPlanRepo });
    succeed(prepare({ deps: nestedHarness.deps, args: {} }));
    const nestedFields = parseManifest(
      read(runDirOf({ repo: nestedPlanRepo, out: nestedHarness.out }), "manifest.md")
    ).fields;
    expect(nestedFields["planning-doc"]).toBe("none");
    expect(nestedFields["planning-doc-source"]).toBe("none");
    expect(nestedFields["stamp-host"]).toBe("findings-file");
    expect(nestedFields["findings-file"]).toBe("planning/ABC-7-code-review.md");

    // no ticket and no --output names the file for the branch rather than borrowing a doc
    const branchNamedRepo = featureRepo({
      branch: "work",
      files: { "src/a.ts": "a\n" },
      baseFiles: { "planning/old.md": "o\n" },
    });
    const branchHarness = harness({ cwd: branchNamedRepo });
    succeed(prepare({ deps: branchHarness.deps, args: {} }));
    expect(
      parseManifest(
        read(runDirOf({ repo: branchNamedRepo, out: branchHarness.out }), "manifest.md")
      ).fields["findings-file"]
    ).toBe("planning/work-code-review.md");

    // none, with --output
    const noPlanRepo = featureRepo({ branch: "work", files: { "src/a.ts": "a\n" } });
    const noPlanHarness = harness({ cwd: noPlanRepo });
    succeed(prepare({ deps: noPlanHarness.deps, args: { output: "planning/x-code-review.md" } }));
    const noPlanFields = parseManifest(
      read(runDirOf({ repo: noPlanRepo, out: noPlanHarness.out }), "manifest.md")
    ).fields;
    expect(noPlanFields["planning-doc"]).toBe("none");
    expect(noPlanFields["stamp-host"]).toBe("findings-file");
    expect(noPlanFields["findings-file"]).toBe("planning/x-code-review.md");
  });

  it("refuses a phased plan without --output, naming the phase form", () => {
    const repo = featureRepo({
      branch: "ABC-5-work",
      files: {
        "src/a.ts": "a\n",
        "planning/ABC-5-work/README.md": "# plan\n\n## Phases\n\n1. One\n",
      },
    });
    expect(refusalOf(prepare({ deps: harness({ cwd: repo }).deps, args: {} }))).toMatch(
      /phased plan — pass --output planning\/ABC-5-work\/reviews\/ABC-5-phase-N-code-review\.md/
    );
    const testHarness = harness({ cwd: repo });
    succeed(
      prepare({
        deps: testHarness.deps,
        args: { output: "planning/ABC-5-work/reviews/ABC-5-phase-1-code-review.md" },
      })
    );
    expect(
      parseManifest(read(runDirOf({ repo, out: testHarness.out }), "manifest.md")).fields[
        "findings-file"
      ]
    ).toBe("planning/ABC-5-work/reviews/ABC-5-phase-1-code-review.md");
  });

  it("reviews into the plan folder named for a branch without a ticket", () => {
    const repo = featureRepo({
      branch: "sign-in-flow",
      files: {
        "src/a.ts": "a\n",
        "planning/sign-in-flow/README.md": "# plan\n",
      },
    });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const fields = parseManifest(
      read(runDirOf({ repo, out: testHarness.out }), "manifest.md")
    ).fields;
    expect(fields).toMatchObject({
      ticket: "none",
      "planning-doc": "planning/sign-in-flow/README.md",
      "planning-doc-source": "branch-folder",
      "findings-file": "planning/sign-in-flow/reviews/sign-in-flow-code-review.md",
      "stamp-host": "planning/sign-in-flow/README.md",
    });
  });

  it("collects prior passes from tracked files and deleted history, with collisions suffixed", () => {
    const repo = initRepo();
    commit({ repo, files: { "README.md": "x\n" } });
    commit({
      repo,
      files: {
        "planning/ABC-9/reviews/ABC-9-second-pass-code-review.md": "kept\n",
        "planning/old/ABC-9-code-review.md": "deleted one\n",
        "planning/unrelated/OTHER-1-code-review.md": "no\n",
        "planning/ABC-90/reviews/ABC-90-code-review.md": "another ticket\n",
      },
    });
    commit({ repo, files: { "planning/old/ABC-9-code-review.md": null } });
    commit({ repo, files: { "planning/other/ABC-9-code-review.md": "second deleted\n" } });
    commit({ repo, files: { "planning/other/ABC-9-code-review.md": null } });
    sh(repo, "switch", "-q", "-c", "abc-9-thing");
    commit({ repo, files: { "src/a.ts": "a\n", "planning/ABC-9/README.md": "p\n" } });
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const run = runDirOf({ repo, out: testHarness.out });
    const prior = readdirSync(join(run, "context/prior")).sort();
    expect(prior).toHaveLength(3);
    expect(prior.some((name) => name === "ABC-9-second-pass-code-review.md")).toBe(true);
    expect(prior.filter((name) => /^ABC-9-code-review\.md\.[0-9a-f]{7}$/.test(name))).toHaveLength(
      2
    );
    expect(parseManifest(read(run, "manifest.md")).fields["prior-passes"]).toBe("3");
  });

  it("finds a ticketless first pass from its second pass, and not a longer name's", () => {
    const repo = initRepo();
    commit({ repo, files: { "README.md": "x\n" } });
    sh(repo, "switch", "-q", "-c", "work");
    commit({
      repo,
      files: {
        "src/a.ts": "a\n",
        "planning/work-code-review.md": "first pass\n",
        "planning/workflow-code-review.md": "another piece of work\n",
      },
    });
    const testHarness = harness({ cwd: repo });
    succeed(
      prepare({
        deps: testHarness.deps,
        args: { output: "planning/work-code-review-second-pass.md" },
      })
    );
    const prior = readdirSync(join(runDirOf({ repo, out: testHarness.out }), "context/prior"));
    expect(prior).toEqual(["work-code-review.md"]);
  });

  it("prunes old run directories by name only and leaves everything else", () => {
    const repo = featureRepo({ branch: "abc-1-x", files });
    const runs = join(repo, ".branch-review");
    for (const name of [
      "20260101-0900-ancient", // > 90 days before 2026-11-13
      "20260820-1432-just-old", // 85 days: kept
      "20260814-1431-edge-old", // 91 days: pruned
      "notes",
      "20260101-bad",
    ]) {
      mkdirSync(join(runs, name), { recursive: true });
      writeFileSync(join(runs, name, "f"), "x");
    }
    writeFileSync(join(runs, "20250101-0000-a-file"), "not a dir");
    // an old mtime must not matter, a fresh mtime must not save an old name
    const testHarness = harness({ cwd: repo });
    succeed(prepare({ deps: testHarness.deps, args: {} }));
    const left = readdirSync(runs).sort();
    expect(left).toContain("20260820-1432-just-old");
    expect(left).toContain("notes");
    expect(left).toContain("20260101-bad");
    expect(left).toContain("20250101-0000-a-file");
    expect(left).not.toContain("20260101-0900-ancient");
    expect(left).not.toContain("20260814-1431-edge-old");
    const manifest = parseManifest(read(runDirOf({ repo, out: testHarness.out }), "manifest.md"));
    expect(manifest.fields.pruned).toBe("2");
  });
});

describe("prepare — teammate mode", () => {
  function teammate(options: { pending?: boolean; ghFail?: boolean } = {}) {
    const repo = initRepo();
    commit({ repo, files: { "README.md": "x\n" } });
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature");
    const head = commit({ repo, files: { "src/a.ts": "a\n", "planning/ABC-7/README.md": "p\n" } });
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature-review");
    sh(repo, "config", "branch.alice/abc-7-feature-review.pushRemote", "no-push");
    commit({
      repo,
      files: { "planning/ABC-7/reviews/ABC-7-code-review.md": "mine\n" },
      message: "review",
    });
    const gh = (args: string[]) => {
      if (args[0] === "pr")
        return ok(
          JSON.stringify({
            headRefName: "alice/abc-7-feature",
            headRefOid: head,
            baseRefName: "main",
          })
        );
      if (args[0] === "repo")
        return ok(JSON.stringify({ owner: { login: "acme" }, name: "widgets" }));
      if (args[0] === "api") {
        const nodes = options.pending
          ? [
              {
                id: "PRR_1",
                author: { login: "me" },
                comments: { nodes: [{ path: "src/a.ts", line: 3, body: "draft one" }] },
              },
            ]
          : [];
        return ok(
          JSON.stringify({
            data: { repository: { pullRequest: { id: "PR_1", reviews: { nodes } } } },
          })
        );
      }
      return undefined;
    };
    return { repo, head, gh };
  }

  it("takes the base from origin/<baseRefName> over a stale local copy", () => {
    const pullRequest = teammate();
    // origin/main has moved past the local main, and the PR branch is cut from origin/main
    const repo = initRepo();
    const stale = commit({ repo, files: { "README.md": "x\n" } });
    const moved = commit({ repo, files: { "src/later-on-main.ts": "m\n" } });
    sh(repo, "update-ref", "refs/remotes/origin/main", moved);
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature");
    sh(repo, "branch", "-q", "-f", "main", stale);
    const head = commit({ repo, files: { "src/a.ts": "a\n", "planning/ABC-7/README.md": "p\n" } });
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature-review");
    sh(repo, "config", "branch.alice/abc-7-feature-review.pushRemote", "no-push");
    const gh = (args: string[]) =>
      args[0] === "pr"
        ? ok(
            JSON.stringify({
              headRefName: "alice/abc-7-feature",
              headRefOid: head,
              baseRefName: "main",
            })
          )
        : pullRequest.gh(args);
    const testHarness = harness({ cwd: repo, gh });
    succeed(
      prepare({
        deps: testHarness.deps,
        args: { pr: 42, output: "planning/ABC-7/reviews/ABC-7-pass-code-review.md" },
      })
    );
    const manifest = parseManifest(read(runDirOf({ repo, out: testHarness.out }), "manifest.md"));
    expect(manifest.fields["base-ref"]).toBe("origin/main");
    expect(manifest.fields.base).toBe(moved);
    expect(manifest.fields["changed-files"]).toBe("2 (0 excluded)");
  });

  it("diffs against the PR head, records pr fields, and stamps findings-file", () => {
    const pullRequest = teammate();
    // output path would collide with the review branch's own file; pass --output
    const testHarness = harness({ cwd: pullRequest.repo, gh: pullRequest.gh });
    succeed(
      prepare({
        deps: testHarness.deps,
        args: { pr: 42, output: "planning/ABC-7/reviews/ABC-7-pass-code-review.md" },
      })
    );
    const manifest = parseManifest(
      read(runDirOf({ repo: pullRequest.repo, out: testHarness.out }), "manifest.md")
    );
    expect(manifest.fields).toMatchObject({
      mode: "teammate-pr",
      pr: "42",
      branch: "alice/abc-7-feature",
      head: pullRequest.head,
      ticket: "ABC-7",
      "stamp-host": "findings-file",
      "pending-review": "none",
    });
    expect(manifest.fields["changed-files"]).toBe("2 (0 excluded)");
    // the first pass sits only on the review commit, not at the PR head, and is still found
    expect(manifest.fields["prior-passes"]).toBe("1");
    expect(
      readdirSync(join(runDirOf({ repo: pullRequest.repo, out: testHarness.out }), "context/prior"))
    ).toContain("ABC-7-code-review.md");
    expect(testHarness.err).toEqual([]);
    expect(basename(dirname(runDirOf({ repo: pullRequest.repo, out: testHarness.out })))).toBe(
      ".branch-review"
    );
  });

  it("writes pending-review.md when a pending review exists", () => {
    const pullRequest = teammate({ pending: true });
    const testHarness = harness({ cwd: pullRequest.repo, gh: pullRequest.gh });
    succeed(
      prepare({ deps: testHarness.deps, args: { pr: 42, output: "planning/x-code-review.md" } })
    );
    const run = runDirOf({ repo: pullRequest.repo, out: testHarness.out });
    const text = read(run, "context/prior/pending-review.md");
    expect(text).toContain("PRR_1");
    expect(text).toContain("### src/a.ts:3");
    expect(text).toContain("draft one");
    expect(parseManifest(read(run, "manifest.md")).fields["pending-review"]).toBe("1 drafts");
  });

  it("refuses, writing nothing, unless on <head>-review", () => {
    const pullRequest = teammate();
    sh(pullRequest.repo, "switch", "-q", "-c", "elsewhere");
    const testHarness = harness({ cwd: pullRequest.repo, gh: pullRequest.gh });
    expect(refusalOf(prepare({ deps: testHarness.deps, args: { pr: 42 } }))).toMatch(
      /alice\/abc-7-feature-review/
    );
    expect(existsSync(join(pullRequest.repo, ".branch-review"))).toBe(false);
  });

  it("warns when pushRemote is not no-push, and refuses an unfetched head", () => {
    const pullRequest = teammate();
    sh(pullRequest.repo, "config", "branch.alice/abc-7-feature-review.pushRemote", "origin");
    const testHarness = harness({ cwd: pullRequest.repo, gh: pullRequest.gh });
    succeed(
      prepare({ deps: testHarness.deps, args: { pr: 42, output: "planning/x-code-review.md" } })
    );
    expect(testHarness.err.join("\n")).toMatch(/pushRemote is not 'no-push'/);

    const secondPullRequest = teammate();
    const ghMissing = (args: string[]) =>
      args[0] === "pr"
        ? ok(
            JSON.stringify({
              headRefName: "alice/abc-7-feature",
              headRefOid: "f".repeat(40),
              baseRefName: "main",
            })
          )
        : secondPullRequest.gh(args);
    expect(
      refusalOf(
        prepare({
          deps: harness({ cwd: secondPullRequest.repo, gh: ghMissing }).deps,
          args: { pr: 42 },
        })
      )
    ).toMatch(/git fetch/);
  });

  it("refuses when gh fails", () => {
    const pullRequest = teammate();
    const testHarness = harness({
      cwd: pullRequest.repo,
      gh: () => ({ code: 1, stdout: "", stderr: "no auth" }),
    });
    expect(refusalOf(prepare({ deps: testHarness.deps, args: { pr: 42 } }))).toMatch(/no auth/);
  });
});
