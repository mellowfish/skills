import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run as cli } from "../commands/cli.ts";
import { checkFence, logStage, status } from "../commands/stages.ts";
import { ARMED, PROBE } from "../run/fence.ts";
import { parseManifest } from "../run/manifest.ts";
import { armFence, harness, makeTempDir, read, refusalOf, succeed } from "./helpers.ts";

function runDir() {
  const dir = makeTempDir();
  writeFileSync(
    join(dir, "manifest.md"),
    "# branch-review run x\n\n- repo: /r\n\n## Excluded\n\n- (none)\n\n## Stages\n\n- prepare: done 14:32 — 3 files\n"
  );
  return dir;
}

describe("log", () => {
  it("appends a formatted line under Stages", () => {
    const run = runDir();
    const testHarness = harness({ cwd: makeTempDir() });
    succeed(
      logStage({ deps: testHarness.deps, runArg: run, args: ["context", "done", "3", "areas"] })
    );
    succeed(
      logStage({
        deps: testHarness.deps,
        runArg: run,
        args: ["review:api", "failed", "ran out of room"],
      })
    );
    const manifest = parseManifest(read(run, "manifest.md"));
    expect(manifest.stages).toEqual([
      "prepare: done 14:32 — 3 files",
      "context: done 14:32 — 3 areas",
      "review:api: failed 14:32 — ran out of room",
    ]);
    expect(manifest.excluded).toEqual([]);
  });
  it("rejects unknown stages and states", () => {
    const run = runDir();
    const testHarness = harness({ cwd: makeTempDir() });
    expect(
      refusalOf(logStage({ deps: testHarness.deps, runArg: run, args: ["bogus", "done", "x"] }))
    ).toMatch(/unknown stage/);
    expect(
      refusalOf(logStage({ deps: testHarness.deps, runArg: run, args: ["merge", "maybe", "x"] }))
    ).toMatch(/done or failed/);
    expect(
      refusalOf(
        logStage({ deps: testHarness.deps, runArg: run, args: ["review:Bad Area", "done", "x"] })
      )
    ).toMatch(/unknown stage/);
    expect(
      refusalOf(logStage({ deps: testHarness.deps, runArg: run, args: ["fence", "done", "x"] }))
    ).toMatch(/check-fence/);
  });
});

describe("status", () => {
  function log({ run, lines }: { run: string; lines: string[][] }) {
    const testHarness = harness({ cwd: makeTempDir() });
    for (const line of lines)
      succeed(logStage({ deps: testHarness.deps, runArg: run, args: line }));
  }
  it("walks the stage order, with last-line-wins and fan-outs", () => {
    const run = runDir();
    const next = () => {
      const testHarness = harness({ cwd: makeTempDir() });
      succeed(status({ deps: testHarness.deps, runArg: run }));
      return testHarness.out;
    };
    expect(next()).toEqual(["next: fence"]);
    armFence(run);
    expect(next()).toEqual(["next: context"]);
    log({ run, lines: [["context", "failed", "boom"]] });
    expect(next()).toEqual(["last attempt at context failed — boom", "next: context"]);
    log({
      run,
      lines: [
        ["context", "done", "ok"],
        ["fetch", "done", "none"],
        ["assemble", "done", "2"],
      ],
    });
    expect(refusalOf(status({ deps: harness({ cwd: makeTempDir() }).deps, runArg: run }))).toMatch(
      /areas\.md is missing/
    );
    writeFileSync(join(run, "areas.md"), "## api\n- a\n## web\n- b\n");
    expect(next()).toEqual(["next: review:api review:web"]);
    log({
      run,
      lines: [
        ["review:api", "done", "1"],
        ["review:web", "failed", "x"],
      ],
    });
    expect(next()).toEqual(["last attempt at review:web failed — x", "next: review:web"]);
    log({ run, lines: [["review:web", "done", "2"]] });
    expect(next()).toEqual(["next: merge"]);
    log({ run, lines: [["merge", "done", "5"]] });
    expect(refusalOf(status({ deps: harness({ cwd: makeTempDir() }).deps, runArg: run }))).toMatch(
      /sweep\/plan\.md is missing/
    );
    mkdirSync(join(run, "sweep"));
    writeFileSync(
      join(run, "sweep/plan.md"),
      "# Sweep plan\n\n## 1\n- findings: 1, 2\n\n## 2\n- findings: 3\n"
    );
    expect(next()).toEqual(["next: sweep:1 sweep:2"]);
    log({
      run,
      lines: [
        ["sweep:1", "done", "x"],
        ["sweep:2", "done", "x"],
      ],
    });
    expect(next()).toEqual(["next: fold"]);
    log({ run, lines: [["fold", "done", "x"]] });
    expect(next()).toEqual(["done"]);
  });
});

describe("check-fence", () => {
  it("asks for the probe, refuses when the hook left no marker, and passes once it did", () => {
    const run = runDir();
    const testHarness = harness({ cwd: makeTempDir() });
    expect(refusalOf(checkFence({ deps: testHarness.deps, runArg: run }))).toMatch(
      /write it with the Write tool/
    );
    writeFileSync(join(run, PROBE), "probe\n");
    expect(refusalOf(checkFence({ deps: testHarness.deps, runArg: run }))).toMatch(
      /did not fire[\s\S]*Spawn none/
    );
    const failed = harness({ cwd: makeTempDir() });
    succeed(status({ deps: failed.deps, runArg: run }));
    expect(failed.out).toEqual([
      "last attempt at fence failed — probe written, hook did not fire",
      "next: fence",
    ]);
    writeFileSync(join(run, ARMED), "armed\n");
    succeed(checkFence({ deps: testHarness.deps, runArg: run }));
    expect(testHarness.out).toEqual(["fence armed"]);
    expect(parseManifest(read(run, "manifest.md")).stages.at(-1)).toBe(
      "fence: done 14:32 — hook fired"
    );
  });
});

describe("cli", () => {
  it("prints help, exits 2 on an unknown subcommand, 1 with a stderr reason on refusal", () => {
    const testHarness = harness({ cwd: makeTempDir() });
    expect(cli({ argv: ["help"], deps: testHarness.deps })).toBe(0);
    expect(testHarness.out.join("\n")).toContain("prepare [--pr <n>]");
    expect(cli({ argv: ["wat"], deps: testHarness.deps })).toBe(2);
    expect(cli({ argv: ["status", "/nonexistent/run"], deps: testHarness.deps })).toBe(1);
    expect(testHarness.err.join("\n")).toMatch(/refused: run directory not found/);
    expect(cli({ argv: ["prepare", "--pr", "x"], deps: testHarness.deps })).toBe(1);
    expect(cli({ argv: ["prepare", "--bogus"], deps: testHarness.deps })).toBe(1);
  });
});
