import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../lib/args.ts";
import { USAGE, run } from "../lib/cli.ts";
import { tempHome } from "./helpers.ts";

function capture() {
  const io = {
    stdout: "",
    stderr: "",
    out: (s: string) => void (io.stdout += s),
    err: (s: string) => void (io.stderr += s),
  };
  return io;
}

describe("parseArgs", () => {
  const spec = {
    dir: { type: "string" as const },
    label: { type: "string" as const, repeat: true },
    "dry-run": { type: "boolean" as const, short: "n" },
  };

  it("takes --flag value, --flag=value, repeats, short aliases and a passthrough after --", () => {
    expect(
      parseArgs(
        ["--dir", "api", "--label=a", "--label", "b", "-n", "--", "--add-dir", "x"],
        spec,
        "start"
      )
    ).toEqual({
      flags: { dir: "api", label: ["a", "b"], "dry-run": true },
      positionals: [],
      rest: ["--add-dir", "x"],
    });
  });

  it.each([
    [["--nope"], /start: unknown option --nope — it takes: --dir, --label, --dry-run/],
    [["--dir"], /--dir needs a value — --dir <value>/],
    [["--dir", "--label", "x"], /--dir needs a value/],
    [["--dir", "a", "--dir", "b"], /--dir given twice — pass it once/],
    [["--dry-run=yes"], /--dry-run takes no value — pass it bare/],
    [["-x"], /unknown option -x/],
  ])("refuses %j naming the fix", (argv, msg) => {
    expect(() => parseArgs(argv, spec, "start")).toThrow(msg);
  });
});

describe("run", () => {
  it("prints usage for help in every spelling", async () => {
    for (const argv of [[], ["help"], ["--help"], ["list", "--help"]]) {
      const io = capture();
      expect(await run(argv, io)).toBe(0);
      expect(io.stdout).toBe(USAGE);
    }
  });

  it("names the verbs for an unknown one", async () => {
    const io = capture();
    expect(await run(["adopt"], io)).toBe(1);
    expect(io.stderr).toMatch(
      /unknown verb 'adopt' — it takes: list, start, resume, stop, restart, reap, rename, roots, setup, help/
    );
  });

  it("refuses flags a verb does not take, naming the ones it does, before touching the machine", async () => {
    const io = capture();
    expect(await run(["stop", "--prompt", "x"], io)).toBe(1);
    expect(io.stderr).toMatch(
      /stop: unknown option --prompt — it takes: --all, --dir, --label, --kind, --force, --dry-run/
    );
  });
});

describe("launcher", () => {
  it("runs through a symlink from anywhere", () => {
    const bin = path.join(tempHome(), "sessions");
    fs.symlinkSync(path.resolve(__dirname, "..", "sessions"), bin);
    const r = spawnSync(bin, ["help"], { cwd: "/", encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(USAGE);
  });
});
