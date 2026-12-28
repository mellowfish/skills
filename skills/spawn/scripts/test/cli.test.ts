import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../lib/args.ts";
import { run } from "../lib/cli.ts";
import { USAGE } from "../lib/usage.ts";
import { refusalOf, succeed, tempHome } from "./helpers.ts";

function capture() {
  const io = {
    stdout: "",
    stderr: "",
    out: (text: string) => void (io.stdout += text),
    err: (text: string) => void (io.stderr += text),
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
      succeed(
        parseArgs({
          argv: ["--dir", "api", "--label=a", "--label", "b", "-n", "--", "--add-dir", "x"],
          spec,
          verb: "start",
        })
      )
    ).toEqual({
      flags: { dir: "api", label: ["a", "b"], "dry-run": true },
      positionals: [],
      rest: ["--add-dir", "x"],
    });
  });

  it("takes a value that starts with - in the --flag=value form", () => {
    expect(succeed(parseArgs({ argv: ["--dir=- fix it"], spec, verb: "start" })).flags).toEqual({
      dir: "- fix it",
    });
  });

  it.each([
    [["--nope"], /start: unknown option --nope — it takes: --dir, --label, --dry-run/],
    [["--dir"], /--dir needs a value — --dir <value>, or --dir=<value> for one that starts with -/],
    [["--dir", ""], /--dir is empty — give it a value, or leave it out/],
    [["--dir="], /--dir is empty/],
    [["--label", ""], /--label is empty/],
    [["--dir", "--label", "x"], /--dir needs a value/],
    [["--dir", "a", "--dir", "b"], /--dir given twice — pass it once/],
    [["--dry-run=yes"], /--dry-run takes no value — pass it bare/],
    [["-x"], /unknown option -x/],
  ])("refuses %j naming the fix", (argv, message) => {
    expect(refusalOf(parseArgs({ argv, spec, verb: "start" }))).toMatch(message);
  });
});

describe("run", () => {
  it("prints usage for help in every spelling", async () => {
    for (const argv of [[], ["help"], ["--help"], ["list", "--help"]]) {
      const io = capture();
      expect(await run({ argv, io })).toBe(0);
      expect(io.stdout).toBe(USAGE);
    }
  });

  it("names the verbs for an unknown one", async () => {
    const io = capture();
    expect(await run({ argv: ["adopt"], io })).toBe(1);
    expect(io.stderr).toMatch(
      /unknown verb 'adopt' — it takes: list, start, resume, stop, restart, reap, rename, roots, setup, help/
    );
  });

  it("refuses flags a verb does not take, naming the ones it does, before touching the machine", async () => {
    const io = capture();
    expect(await run({ argv: ["stop", "--prompt", "x"], io })).toBe(1);
    expect(io.stderr).toMatch(
      /stop: unknown option --prompt — it takes: --all, --dir, --label, --kind, --force, --dry-run/
    );
  });
});

describe("launcher", () => {
  const launcher = resolve(__dirname, "..", "sessions");

  it("runs through a symlink from anywhere", () => {
    const bin = join(tempHome(), "sessions");
    symlinkSync(launcher, bin);
    const result = spawnSync(bin, ["help"], { cwd: "/", encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(USAGE);
  });

  it("keeps its own exit code when the reader of its output has gone, as under `| head`", () => {
    // The sleep lets `true` exit first, so the write always finds the pipe closed.
    const result = spawnSync(
      "/bin/bash",
      ["-c", '{ sleep 0.3; "$1" help; echo "exit $?" >&2; } | true', "bash", launcher],
      { encoding: "utf8" }
    );
    expect(result.stderr).toBe("exit 0\n");
  });
});
