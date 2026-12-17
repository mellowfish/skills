import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LIB = path.join(import.meta.dirname, "..", "lib");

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
  it("leaves Claude out of every module but the harness and the help text", () => {
    const hits: string[] = [];
    for (const name of fs.readdirSync(LIB).sort()) {
      // The help text describes the one harness that ships, in its terms.
      if (!name.endsWith(".ts") || name === "usage.ts") continue;
      const text = code(fs.readFileSync(path.join(LIB, name), "utf8"));
      for (const line of text.split("\n"))
        if (/claude/i.test(line) && !PENDING.includes(line.trim()))
          hits.push(`${name}: ${line.trim()}`);
    }
    expect(hits).toEqual([]);
  });

  it("is the only way in: nothing outside it imports the Claude Code module", () => {
    const importers = fs
      .readdirSync(LIB)
      .filter((n) => n.endsWith(".ts"))
      .filter((n) => fs.readFileSync(path.join(LIB, n), "utf8").includes("harness/claude-code"));
    expect(importers).toEqual([]);
  });
});
