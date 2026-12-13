import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run as cli } from "../lib/cli.ts";
import { ARMED, PROBE } from "../lib/fence.ts";
import { parseManifest } from "../lib/manifest.ts";
import { checkFence, logStage, status } from "../lib/stages.ts";
import { armFence, harness, read, tmp } from "./helpers.ts";

function runDir() {
  const dir = tmp();
  fs.writeFileSync(
    path.join(dir, "manifest.md"),
    "# branch-review run x\n\n- repo: /r\n\n## Excluded\n\n- (none)\n\n## Stages\n\n- prepare: done 14:32 — 3 files\n"
  );
  return dir;
}

describe("log", () => {
  it("appends a formatted line under Stages", () => {
    const run = runDir();
    const h = harness(tmp());
    logStage(h.deps, run, ["context", "done", "3", "areas"]);
    logStage(h.deps, run, ["review:api", "failed", "ran out of room"]);
    const m = parseManifest(read(run, "manifest.md"));
    expect(m.stages).toEqual([
      "prepare: done 14:32 — 3 files",
      "context: done 14:32 — 3 areas",
      "review:api: failed 14:32 — ran out of room",
    ]);
    expect(m.excluded).toEqual([]);
  });
  it("rejects unknown stages and states", () => {
    const run = runDir();
    const h = harness(tmp());
    expect(() => logStage(h.deps, run, ["bogus", "done", "x"])).toThrow(/unknown stage/);
    expect(() => logStage(h.deps, run, ["merge", "maybe", "x"])).toThrow(/done or failed/);
    expect(() => logStage(h.deps, run, ["review:Bad Area", "done", "x"])).toThrow(/unknown stage/);
    expect(() => logStage(h.deps, run, ["fence", "done", "x"])).toThrow(/check-fence/);
  });
});

describe("status", () => {
  function log(run: string, ...lines: string[][]) {
    const h = harness(tmp());
    for (const l of lines) logStage(h.deps, run, l);
  }
  it("walks the stage order, with last-line-wins and fan-outs", () => {
    const run = runDir();
    const next = () => {
      const h = harness(tmp());
      status(h.deps, run);
      return h.out;
    };
    expect(next()).toEqual(["next: fence"]);
    armFence(run);
    expect(next()).toEqual(["next: context"]);
    log(run, ["context", "failed", "boom"]);
    expect(next()).toEqual(["last attempt at context failed — boom", "next: context"]);
    log(run, ["context", "done", "ok"], ["fetch", "done", "none"], ["assemble", "done", "2"]);
    expect(() => status(harness(tmp()).deps, run)).toThrow(/areas\.md is missing/);
    fs.writeFileSync(path.join(run, "areas.md"), "## api\n- a\n## web\n- b\n");
    expect(next()).toEqual(["next: review:api review:web"]);
    log(run, ["review:api", "done", "1"], ["review:web", "failed", "x"]);
    expect(next()).toEqual(["last attempt at review:web failed — x", "next: review:web"]);
    log(run, ["review:web", "done", "2"]);
    expect(next()).toEqual(["next: merge"]);
    log(run, ["merge", "done", "5"]);
    expect(() => status(harness(tmp()).deps, run)).toThrow(/sweep\/plan\.md is missing/);
    fs.mkdirSync(path.join(run, "sweep"));
    fs.writeFileSync(
      path.join(run, "sweep/plan.md"),
      "# Sweep plan\n\n## 1\n- findings: 1, 2\n\n## 2\n- findings: 3\n"
    );
    expect(next()).toEqual(["next: sweep:1 sweep:2"]);
    log(run, ["sweep:1", "done", "x"], ["sweep:2", "done", "x"]);
    expect(next()).toEqual(["next: fold"]);
    log(run, ["fold", "done", "x"]);
    expect(next()).toEqual(["done"]);
  });
});

describe("check-fence", () => {
  it("asks for the probe, refuses when the hook left no marker, and passes once it did", () => {
    const run = runDir();
    const h = harness(tmp());
    expect(() => checkFence(h.deps, run)).toThrow(/write it with the Write tool/);
    fs.writeFileSync(path.join(run, PROBE), "probe\n");
    expect(() => checkFence(h.deps, run)).toThrow(/did not fire[\s\S]*Spawn none/);
    const failed = harness(tmp());
    status(failed.deps, run);
    expect(failed.out).toEqual([
      "last attempt at fence failed — probe written, hook did not fire",
      "next: fence",
    ]);
    fs.writeFileSync(path.join(run, ARMED), "armed\n");
    checkFence(h.deps, run);
    expect(h.out).toEqual(["fence armed"]);
    expect(parseManifest(read(run, "manifest.md")).stages.at(-1)).toBe(
      "fence: done 14:32 — hook fired"
    );
  });
});

describe("cli", () => {
  it("prints help, exits 2 on an unknown subcommand, 1 with a stderr reason on refusal", () => {
    const h = harness(tmp());
    expect(cli(["help"], h.deps)).toBe(0);
    expect(h.out.join("\n")).toContain("prepare [--pr <n>]");
    expect(cli(["wat"], h.deps)).toBe(2);
    expect(cli(["status", "/nonexistent/run"], h.deps)).toBe(1);
    expect(h.err.join("\n")).toMatch(/refused: run directory not found/);
    expect(cli(["prepare", "--pr", "x"], h.deps)).toBe(1);
    expect(cli(["prepare", "--bogus"], h.deps)).toBe(1);
  });
});
