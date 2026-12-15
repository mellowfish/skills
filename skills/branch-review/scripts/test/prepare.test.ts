import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../lib/cli.ts";
import { EXCLUSIONS, isExcluded } from "../lib/exclusions.ts";
import { parseManifest } from "../lib/manifest.ts";
import { deriveOutputPath, findPlanningDoc } from "../lib/planning.ts";
import { prepare } from "../lib/prepare.ts";
import { slugify, ticketFromBranch } from "../lib/util.ts";
import { commit, featureRepo, harness, initRepo, ok, read, runDirOf, sh, tmp } from "./helpers.ts";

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
    expect(slugify("Alice/ABC-123_Sign In!!")).toBe("alice-abc-123-sign-in");
    expect(slugify("a".repeat(80)).length).toBe(50);
    expect(slugify("///")).toBe("branch");
  });
});

describe("isExcluded", () => {
  it("covers every category at any depth", () => {
    for (const p of [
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
      expect(isExcluded(p), p).toBe(true);
    }
    for (const p of [
      "src/build.ts",
      "distant/a.ts",
      "src/out.ts",
      "README.md",
      "docs/review-calibration.md",
    ]) {
      expect(isExcluded(p), p).toBe(false);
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
    expect(deriveOutputPath("planning/ABC-1/README.md", "ABC-1", "work")).toBe(
      "planning/ABC-1/reviews/ABC-1-code-review.md"
    );
    expect(deriveOutputPath("planning/ABC-1/README.md", null, "work")).toBe(
      "planning/ABC-1/reviews/ABC-1-code-review.md"
    );
    expect(deriveOutputPath("planning/plan.md", "ABC-2", "work")).toBe(
      "planning/ABC-2-code-review.md"
    );
    expect(deriveOutputPath("docs/planning/plan.md", null, "work")).toBe(
      "docs/planning/plan-code-review.md"
    );
    expect(deriveOutputPath(null, "ABC-3", "work")).toBe("planning/ABC-3-code-review.md");
    expect(deriveOutputPath(null, null, "work")).toBe("planning/work-code-review.md");
    expect(deriveOutputPath(null, null, "feature/rate-limit")).toBe(
      "planning/rate-limit-code-review.md"
    );
    expect(deriveOutputPath(null, null, "feature/")).toBeNull();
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
    const repo = featureRepo("abc-123-sign-in", files);
    const h = harness(repo);
    prepare(h.deps, {});
    const run = runDirOf(repo, h.out);
    expect(path.relative(repo, run)).toBe(".branch-review/20261113-1432-abc-123-sign-in");
    expect(read(repo, ".branch-review/.gitignore")).toBe("*\n");
    const m = parseManifest(read(run, "manifest.md"));
    expect(m.fields).toMatchObject({
      repo,
      "skill-dir": path.resolve(import.meta.dirname, "../.."),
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
    expect(m.fields.pr).toBeUndefined();
    expect(m.excluded).toEqual(["dist/out.js", "package-lock.json"]);
    expect(m.stages).toEqual(["prepare: done 14:32 — 3 files"]);
    expect(read(run, "changed-files.txt")).toBe(
      "planning/ABC-123-sign-in/README.md\nsrc/a.ts\nsrc/b.ts\n"
    );
    expect(h.out).toHaveLength(2);
    expect(h.out[1]).toContain("3 files (2 excluded)");
  });

  it("collides to -2 and -3 within the same minute", () => {
    const repo = featureRepo("abc-1-x", files);
    const h = harness(repo);
    prepare(h.deps, { output: "planning/o1-code-review.md" });
    prepare(h.deps, { output: "planning/o2-code-review.md" });
    prepare(h.deps, { output: "planning/o3-code-review.md" });
    const runs = fs
      .readdirSync(path.join(repo, ".branch-review"))
      .filter((n) => n !== ".gitignore");
    expect(runs.sort()).toEqual([
      "20261113-1432-abc-1-x",
      "20261113-1432-abc-1-x-2",
      "20261113-1432-abc-1-x-3",
    ]);
  });

  it("copies a filed calibration verbatim", () => {
    const repo = featureRepo("abc-1-x", files);
    fs.mkdirSync(path.join(repo, ".ai"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".ai/review-calibration.md"), "# cal\nhigh stakes\n");
    const h = harness(repo);
    prepare(h.deps, {});
    const run = runDirOf(repo, h.out);
    expect(read(run, "context/calibration.md")).toBe("# cal\nhigh stakes\n");
    expect(parseManifest(read(run, "manifest.md")).fields.calibration).toBe("filed");
  });

  it("splits a brief into the run's context and its withheld leads", () => {
    const repo = featureRepo("abc-1-x", files);
    const briefFile = path.join(tmp(), "brief.md");
    fs.writeFileSync(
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
    const h = harness(repo);
    prepare(h.deps, { brief: briefFile });
    const run = runDirOf(repo, h.out);
    const context = read(run, "context/brief.md");
    expect(context).toMatch(/## Settled/);
    expect(context).toMatch(/## Counterpart/);
    expect(context).not.toMatch(/Leads|delivers twice/);
    expect(read(run, "leads.md")).toMatch(/^## Leads\n1\. a retried .*\n2\. an archived/);
    const m = parseManifest(read(run, "manifest.md")).fields;
    expect(m.brief).toBe("context/brief.md");
    expect(m.leads).toBe("2");
    expect(h.out.join("\n")).toMatch(/brief: yes · leads: 2/);
  });

  it("records no brief without one, and refuses a missing, empty or unlisted one", () => {
    const repo = featureRepo("abc-1-x", files);
    const h = harness(repo);
    prepare(h.deps, {});
    const run = runDirOf(repo, h.out);
    const m = parseManifest(read(run, "manifest.md")).fields;
    expect([m.brief, m.leads]).toEqual(["none", "none"]);
    expect(fs.existsSync(path.join(run, "leads.md"))).toBe(false);

    const dir = tmp();
    expect(() => prepare(harness(repo).deps, { brief: path.join(dir, "nope.md") })).toThrow(
      /does not exist/
    );
    fs.writeFileSync(path.join(dir, "empty.md"), "# Brief\n\n## Settled\n");
    expect(() => prepare(harness(repo).deps, { brief: path.join(dir, "empty.md") })).toThrow(
      /is empty/
    );
    fs.writeFileSync(path.join(dir, "prose.md"), "## Leads\nthe retry looks wrong\n");
    expect(() => prepare(harness(repo).deps, { brief: path.join(dir, "prose.md") })).toThrow(
      /no list items/
    );
    for (const heading of ["## Leads:", "## Leads (from the parity pass)", "# Leads", "### Lead"]) {
      fs.writeFileSync(path.join(dir, "near.md"), `${heading}\n- the retry looks wrong\n`);
      expect(() => prepare(harness(repo).deps, { brief: path.join(dir, "near.md") })).toThrow(
        /looks like a leads section/
      );
    }
  });

  it("takes the calibration from another ref when asked", () => {
    const repo = featureRepo("abc-1-x", { ...files, ".ai/review-calibration.md": "# cal\nold\n" });
    sh(repo, "switch", "-q", "-c", "cal-update");
    commit(repo, { ".ai/review-calibration.md": "# cal\nnew parity rule\n" });
    sh(repo, "switch", "-q", "abc-1-x");
    const h = harness(repo);
    prepare(h.deps, { calibrationRef: "cal-update" });
    const run = runDirOf(repo, h.out);
    expect(read(run, "context/calibration.md")).toBe("# cal\nnew parity rule\n");
    const m = parseManifest(read(run, "manifest.md")).fields;
    expect([m.calibration, m["calibration-ref"]]).toEqual(["filed", "cal-update"]);

    expect(() => prepare(harness(repo).deps, { calibrationRef: "no-such-ref" })).toThrow(
      /does not resolve/
    );
    expect(() => prepare(harness(repo).deps, { calibrationRef: "main" })).toThrow(
      /has no \.ai\/review-calibration\.md/
    );
  });

  it("notes modified tracked files but never reviews them", () => {
    const repo = featureRepo("abc-1-x", files);
    fs.writeFileSync(path.join(repo, "src/a.ts"), "dirty\n");
    const h = harness(repo);
    prepare(h.deps, {});
    expect(h.out.join("\n")).toMatch(/note: 1 modified tracked file/);
  });

  it("refuses with nothing written", () => {
    const repo = featureRepo("abc-1-x", { "package-lock.json": "{}\n" });
    const h = harness(repo);
    expect(() => prepare(h.deps, {})).toThrow(/nothing to review/);
    expect(fs.existsSync(path.join(repo, ".branch-review"))).toBe(false);
  });

  it("refuses when there is no commit ahead, detached HEAD, or no usable output name", () => {
    const repo = featureRepo("abc-1-x", files);
    sh(repo, "switch", "-q", "main");
    expect(() => prepare(harness(repo).deps, {})).toThrow(/no commits ahead of main/);
    sh(repo, "switch", "-q", "--detach", "abc-1-x");
    expect(() => prepare(harness(repo).deps, {})).toThrow(/detached/);

    const bare = featureRepo("ü", { "src/a.ts": "a\n" });
    expect(() => prepare(harness(bare).deps, {})).toThrow(/--output/);
    expect(fs.existsSync(path.join(bare, ".branch-review"))).toBe(false);
  });

  it("takes the base from origin/main over a stale local main, and names it", () => {
    const repo = initRepo();
    const stale = commit(repo, { "README.md": "x\n" });
    const moved = commit(repo, { "src/merged-since.ts": "m\n" });
    sh(repo, "update-ref", "refs/remotes/origin/main", moved);
    sh(repo, "switch", "-q", "-c", "abc-1-x");
    sh(repo, "branch", "-q", "-f", "main", stale);
    commit(repo, files);
    const h = harness(repo);
    prepare(h.deps, {});
    const m = parseManifest(read(runDirOf(repo, h.out), "manifest.md")).fields;
    expect(m["base-ref"]).toBe("origin/main");
    expect(m.base).toBe(moved);
    expect(read(runDirOf(repo, h.out), "changed-files.txt")).not.toContain("merged-since");
    expect(h.out[1]).toContain("(base from origin/main)");
  });

  it("refuses a branch behind its base, asking for a rebase", () => {
    const repo = featureRepo("abc-1-x", files);
    sh(repo, "switch", "-q", "main");
    const ahead = commit(repo, { "src/later.ts": "l\n" });
    sh(repo, "update-ref", "refs/remotes/origin/main", ahead);
    sh(repo, "switch", "-q", "abc-1-x");
    expect(() => prepare(harness(repo).deps, {})).toThrow(
      /1 commit\(s\) behind origin\/main — rebase/
    );
    expect(fs.existsSync(path.join(repo, ".branch-review"))).toBe(false);
  });

  it("refuses an --output the merger's write fence would refuse", () => {
    const repo = featureRepo("abc-1-x", files);
    for (const output of [
      "reviews/x-code-review.md",
      "planning/x.md",
      "planning/x-code-review.txt",
    ]) {
      expect(() => prepare(harness(repo).deps, { output })).toThrow(/merge stage can write only/);
    }
    expect(fs.existsSync(path.join(repo, ".branch-review"))).toBe(false);
    prepare(harness(repo).deps, { output: "docs/planning/x-code-review-second-pass.md" });
  });

  it("converts an absolute --output inside the repo, warning, and refuses one outside or with ..", () => {
    const repo = featureRepo("abc-1-x", files);
    for (const output of [`${tmp()}/planning/x-code-review.md`, "../planning/x-code-review.md"]) {
      const h = harness(repo);
      expect(run(["prepare", "--output", output], h.deps), output).toBe(1);
      expect(h.err.join("\n")).toMatch(/refused: --output .* (outside the repo|\.\. segment)/);
    }
    expect(fs.existsSync(path.join(repo, ".branch-review"))).toBe(false);
    const h = harness(repo);
    expect(run(["prepare", "--output", `${repo}/planning/x-code-review.md`], h.deps)).toBe(0);
    expect(h.err.join("\n")).toMatch(
      /warning: --output .* is absolute — using planning\/x-code-review\.md/
    );
    expect(read(runDirOf(repo, h.out), "manifest.md")).toContain(
      "findings-file: planning/x-code-review.md"
    );
  });

  it("refuses when the output exists, suggesting a suffix", () => {
    const repo = featureRepo("abc-123-sign-in", {
      ...files,
      "planning/ABC-123-sign-in/reviews/ABC-123-code-review.md": "old\n",
    });
    expect(() => prepare(harness(repo).deps, {})).toThrow(/-second-pass/);
  });

  it("uses origin/main when there is no local main, and --base overrides", () => {
    const repo = featureRepo("abc-1-x", files);
    const base = sh(repo, "rev-parse", "main");
    sh(repo, "update-ref", "refs/remotes/origin/main", base);
    sh(repo, "branch", "-q", "-m", "main", "trunk");
    const h = harness(repo);
    prepare(h.deps, {});
    const m = parseManifest(read(runDirOf(repo, h.out), "manifest.md"));
    expect(m.fields["base-ref"]).toBe("origin/main");
    const h2 = harness(repo);
    prepare(h2.deps, { base: "trunk", output: "planning/x-code-review.md" });
    expect(parseManifest(read(runDirOf(repo, h2.out), "manifest.md")).fields["base-ref"]).toBe(
      "trunk"
    );
  });

  it("finds no planning doc unless one is named for the ticket", () => {
    // a ticket with no doc of its own ignores the one the branch touches and the repo's others
    const a = featureRepo(
      "ABC-7-work",
      { "planning/new.md": "n\n", "src/a.ts": "a\n" },
      { "README.md": "x\n", "planning/old.md": "o\n" }
    );
    const ha = harness(a);
    prepare(ha.deps, {});
    const ma = parseManifest(read(runDirOf(a, ha.out), "manifest.md")).fields;
    expect(ma["planning-doc"]).toBe("none");
    expect(ma["planning-doc-source"]).toBe("none");
    expect(ma["stamp-host"]).toBe("findings-file");
    expect(ma["findings-file"]).toBe("planning/ABC-7-code-review.md");

    // no ticket and no --output names the file for the branch rather than borrowing a doc
    const b = featureRepo("work", { "src/a.ts": "a\n" }, { "planning/old.md": "o\n" });
    const hb = harness(b);
    prepare(hb.deps, {});
    expect(parseManifest(read(runDirOf(b, hb.out), "manifest.md")).fields["findings-file"]).toBe(
      "planning/work-code-review.md"
    );

    // none, with --output
    const c = featureRepo("work", { "src/a.ts": "a\n" });
    const hc = harness(c);
    prepare(hc.deps, { output: "planning/x-code-review.md" });
    const mc = parseManifest(read(runDirOf(c, hc.out), "manifest.md")).fields;
    expect(mc["planning-doc"]).toBe("none");
    expect(mc["stamp-host"]).toBe("findings-file");
    expect(mc["findings-file"]).toBe("planning/x-code-review.md");
  });

  it("refuses a phased plan without --output, naming the phase form", () => {
    const repo = featureRepo("ABC-5-work", {
      "src/a.ts": "a\n",
      "planning/ABC-5-work/README.md": "# plan\n\n## Phases\n\n1. One\n",
    });
    expect(() => prepare(harness(repo).deps, {})).toThrow(
      /phased plan — pass --output planning\/ABC-5-work\/reviews\/ABC-5-phase-N-code-review\.md/
    );
    const h = harness(repo);
    prepare(h.deps, { output: "planning/ABC-5-work/reviews/ABC-5-phase-1-code-review.md" });
    expect(parseManifest(read(runDirOf(repo, h.out), "manifest.md")).fields["findings-file"]).toBe(
      "planning/ABC-5-work/reviews/ABC-5-phase-1-code-review.md"
    );
  });

  it("reviews into the plan folder named for a branch without a ticket", () => {
    const repo = featureRepo("sign-in-flow", {
      "src/a.ts": "a\n",
      "planning/sign-in-flow/README.md": "# plan\n",
    });
    const h = harness(repo);
    prepare(h.deps, {});
    const m = parseManifest(read(runDirOf(repo, h.out), "manifest.md")).fields;
    expect(m).toMatchObject({
      ticket: "none",
      "planning-doc": "planning/sign-in-flow/README.md",
      "planning-doc-source": "branch-folder",
      "findings-file": "planning/sign-in-flow/reviews/sign-in-flow-code-review.md",
      "stamp-host": "planning/sign-in-flow/README.md",
    });
  });

  it("collects prior passes from tracked files and deleted history, with collisions suffixed", () => {
    const repo = initRepo();
    commit(repo, { "README.md": "x\n" });
    commit(repo, {
      "planning/ABC-9/reviews/ABC-9-second-pass-code-review.md": "kept\n",
      "planning/old/ABC-9-code-review.md": "deleted one\n",
      "planning/unrelated/OTHER-1-code-review.md": "no\n",
      "planning/ABC-90/reviews/ABC-90-code-review.md": "another ticket\n",
    });
    commit(repo, { "planning/old/ABC-9-code-review.md": null });
    commit(repo, { "planning/other/ABC-9-code-review.md": "second deleted\n" });
    commit(repo, { "planning/other/ABC-9-code-review.md": null });
    sh(repo, "switch", "-q", "-c", "abc-9-thing");
    commit(repo, { "src/a.ts": "a\n", "planning/ABC-9/README.md": "p\n" });
    const h = harness(repo);
    prepare(h.deps, {});
    const run = runDirOf(repo, h.out);
    const prior = fs.readdirSync(path.join(run, "context/prior")).sort();
    expect(prior).toHaveLength(3);
    expect(prior.some((n) => n === "ABC-9-second-pass-code-review.md")).toBe(true);
    expect(prior.filter((n) => /^ABC-9-code-review\.md\.[0-9a-f]{7}$/.test(n))).toHaveLength(2);
    expect(parseManifest(read(run, "manifest.md")).fields["prior-passes"]).toBe("3");
  });

  it("finds a ticketless first pass from its second pass, and not a longer name's", () => {
    const repo = initRepo();
    commit(repo, { "README.md": "x\n" });
    sh(repo, "switch", "-q", "-c", "work");
    commit(repo, {
      "src/a.ts": "a\n",
      "planning/work-code-review.md": "first pass\n",
      "planning/workflow-code-review.md": "another piece of work\n",
    });
    const h = harness(repo);
    prepare(h.deps, { output: "planning/work-code-review-second-pass.md" });
    const prior = fs.readdirSync(path.join(runDirOf(repo, h.out), "context/prior"));
    expect(prior).toEqual(["work-code-review.md"]);
  });

  it("prunes old run directories by name only and leaves everything else", () => {
    const repo = featureRepo("abc-1-x", files);
    const runs = path.join(repo, ".branch-review");
    for (const n of [
      "20260101-0900-ancient", // > 90 days before 2026-11-13
      "20260820-1432-just-old", // 85 days: kept
      "20260814-1431-edge-old", // 91 days: pruned
      "notes",
      "20260101-bad",
    ]) {
      fs.mkdirSync(path.join(runs, n), { recursive: true });
      fs.writeFileSync(path.join(runs, n, "f"), "x");
    }
    fs.writeFileSync(path.join(runs, "20250101-0000-a-file"), "not a dir");
    // an old mtime must not matter, a fresh mtime must not save an old name
    const h = harness(repo);
    prepare(h.deps, {});
    const left = fs.readdirSync(runs).sort();
    expect(left).toContain("20260820-1432-just-old");
    expect(left).toContain("notes");
    expect(left).toContain("20260101-bad");
    expect(left).toContain("20250101-0000-a-file");
    expect(left).not.toContain("20260101-0900-ancient");
    expect(left).not.toContain("20260814-1431-edge-old");
    const m = parseManifest(read(runDirOf(repo, h.out), "manifest.md"));
    expect(m.fields.pruned).toBe("2");
  });
});

describe("prepare — teammate mode", () => {
  function teammate(opts: { pending?: boolean; ghFail?: boolean } = {}) {
    const repo = initRepo();
    commit(repo, { "README.md": "x\n" });
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature");
    const head = commit(repo, { "src/a.ts": "a\n", "planning/ABC-7/README.md": "p\n" });
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature-review");
    sh(repo, "config", "branch.alice/abc-7-feature-review.pushRemote", "no-push");
    commit(repo, { "planning/ABC-7/reviews/ABC-7-code-review.md": "mine\n" }, "review");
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
        const nodes = opts.pending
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
    const t = teammate();
    // origin/main has moved past the local main, and the PR branch is cut from origin/main
    const repo = initRepo();
    const stale = commit(repo, { "README.md": "x\n" });
    const moved = commit(repo, { "src/later-on-main.ts": "m\n" });
    sh(repo, "update-ref", "refs/remotes/origin/main", moved);
    sh(repo, "switch", "-q", "-c", "alice/abc-7-feature");
    sh(repo, "branch", "-q", "-f", "main", stale);
    const head = commit(repo, { "src/a.ts": "a\n", "planning/ABC-7/README.md": "p\n" });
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
        : t.gh(args);
    const h = harness(repo, gh);
    prepare(h.deps, { pr: 42, output: "planning/ABC-7/reviews/ABC-7-pass-code-review.md" });
    const m = parseManifest(read(runDirOf(repo, h.out), "manifest.md"));
    expect(m.fields["base-ref"]).toBe("origin/main");
    expect(m.fields.base).toBe(moved);
    expect(m.fields["changed-files"]).toBe("2 (0 excluded)");
  });

  it("diffs against the PR head, records pr fields, and stamps findings-file", () => {
    const t = teammate();
    // output path would collide with the review branch's own file; pass --output
    const h = harness(t.repo, t.gh);
    prepare(h.deps, { pr: 42, output: "planning/ABC-7/reviews/ABC-7-pass-code-review.md" });
    const m = parseManifest(read(runDirOf(t.repo, h.out), "manifest.md"));
    expect(m.fields).toMatchObject({
      mode: "teammate-pr",
      pr: "42",
      branch: "alice/abc-7-feature",
      head: t.head,
      ticket: "ABC-7",
      "stamp-host": "findings-file",
      "pending-review": "none",
    });
    expect(m.fields["changed-files"]).toBe("2 (0 excluded)");
    // the first pass sits only on the review commit, not at the PR head, and is still found
    expect(m.fields["prior-passes"]).toBe("1");
    expect(fs.readdirSync(path.join(runDirOf(t.repo, h.out), "context/prior"))).toContain(
      "ABC-7-code-review.md"
    );
    expect(h.err).toEqual([]);
    expect(path.basename(path.dirname(runDirOf(t.repo, h.out)))).toBe(".branch-review");
  });

  it("writes pending-review.md when a pending review exists", () => {
    const t = teammate({ pending: true });
    const h = harness(t.repo, t.gh);
    prepare(h.deps, { pr: 42, output: "planning/x-code-review.md" });
    const run = runDirOf(t.repo, h.out);
    const text = read(run, "context/prior/pending-review.md");
    expect(text).toContain("PRR_1");
    expect(text).toContain("### src/a.ts:3");
    expect(text).toContain("draft one");
    expect(parseManifest(read(run, "manifest.md")).fields["pending-review"]).toBe("1 drafts");
  });

  it("refuses, writing nothing, unless on <head>-review", () => {
    const t = teammate();
    sh(t.repo, "switch", "-q", "-c", "elsewhere");
    const h = harness(t.repo, t.gh);
    expect(() => prepare(h.deps, { pr: 42 })).toThrow(/alice\/abc-7-feature-review/);
    expect(fs.existsSync(path.join(t.repo, ".branch-review"))).toBe(false);
  });

  it("warns when pushRemote is not no-push, and refuses an unfetched head", () => {
    const t = teammate();
    sh(t.repo, "config", "branch.alice/abc-7-feature-review.pushRemote", "origin");
    const h = harness(t.repo, t.gh);
    prepare(h.deps, { pr: 42, output: "planning/x-code-review.md" });
    expect(h.err.join("\n")).toMatch(/pushRemote is not 'no-push'/);

    const t2 = teammate();
    const ghMissing = (args: string[]) =>
      args[0] === "pr"
        ? ok(
            JSON.stringify({
              headRefName: "alice/abc-7-feature",
              headRefOid: "f".repeat(40),
              baseRefName: "main",
            })
          )
        : t2.gh(args);
    expect(() => prepare(harness(t2.repo, ghMissing).deps, { pr: 42 })).toThrow(/git fetch/);
  });

  it("refuses when gh fails", () => {
    const t = teammate();
    const h = harness(t.repo, () => ({ code: 1, stdout: "", stderr: "no auth" }));
    expect(() => prepare(h.deps, { pr: 42 })).toThrow(/no auth/);
  });
});
