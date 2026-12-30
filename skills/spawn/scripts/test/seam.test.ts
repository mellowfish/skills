import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPTS = join(import.meta.dirname, "..");
const INSIDE = ["harness", "test", "node_modules"];

const OUTSIDE = readdirSync(SCRIPTS, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts") && !INSIDE.includes(name.split(sep)[0] ?? ""))
  .sort();

/**
 * Lines that still name Claude outside the harness, each waiting on a later change. Remove an
 * entry with the code it excuses; never add one to get past the check.
 */
const PENDING: string[] = [];

/** The code of a file with its comments blanked, so a mention in prose is not a dependency. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

describe("the harness seam", () => {
  it("is checked in every folder outside the harness", () => {
    const folders = new Set(OUTSIDE.map((name) => name.split(sep)[0]));
    expect([...folders]).toEqual(
      expect.arrayContaining(["commands", "lib", "machine", "primary", "reap", "watch", "worktree"])
    );
  });

  it("leaves Claude out of every module but the harness and the help text", () => {
    const hits: string[] = [];
    for (const name of OUTSIDE) {
      // The help text describes the one harness that ships, in its terms.
      if (name === join("commands", "usage.ts")) continue;
      const text = code(readFileSync(join(SCRIPTS, name), "utf8"));
      for (const line of text.split("\n"))
        if (/claude/i.test(line) && !PENDING.includes(line.trim()))
          hits.push(`${name}: ${line.trim()}`);
    }
    expect(hits).toEqual([]);
  });

  it("is the only way in: nothing outside it imports more than its index", () => {
    const importers = OUTSIDE.filter((name) =>
      /harness\/(?!index\.ts)/.test(readFileSync(join(SCRIPTS, name), "utf8"))
    );
    expect(importers).toEqual([]);
  });
});
