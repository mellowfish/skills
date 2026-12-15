// Ties the branch-review write fence to the plugin entry that ships it. The fence keys on
// `<plugin>:<agent>` and lets any agent it does not name straight through, so a rename on one
// side and not the other would open the fence without an error anywhere.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FENCED, PLUGIN } from "../skills/branch-review/scripts/lib/fence";
import { hookCommands } from "./check-marketplace";

interface Entry {
  name: string;
  skills?: string[];
  agents?: string[];
  hooks?: unknown;
}

const marketplace = JSON.parse(
  fs.readFileSync(path.join(".claude-plugin", "marketplace.json"), "utf8")
) as { plugins: Entry[] };
const entry = marketplace.plugins.find((p) => p.name === PLUGIN);
const fence = (
  entry?.hooks as { PreToolUse?: { matcher?: string; hooks: unknown }[] }
)?.PreToolUse?.find((h) =>
  hookCommands(h.hooks).some((c) => c.includes("branch-review/scripts/write-fence.ts"))
);
/** The tools the fence sees; an agent may write through these alone. */
const fencedTools = fence?.matcher?.split("|") ?? [];

describe("the review plugin", () => {
  it("is the plugin the fence names", () => {
    expect(entry?.skills).toContain("./skills/branch-review");
  });

  it("lists exactly the agents the fence covers", () => {
    const listed = (entry?.agents ?? []).map((a) => path.basename(a, ".md")).sort();
    expect(listed).toEqual(Object.keys(FENCED).sort());
  });

  // The fence sees only the tools its matcher names, so an agent that could write any other way,
  // through Bash or by inheriting every tool when its `tools:` line is missing, writes unfenced.
  it("gives every agent no way to write but the tools the fence sees", () => {
    for (const rel of entry?.agents ?? []) {
      const text = fs.readFileSync(rel, "utf8");
      const line = /^tools:\s*\[(.*)\]\s*$/m.exec(text.split(/^---$/m)[1] ?? "");
      expect(line, `${rel} has no tools: [...] line`).not.toBeNull();
      const tools = line![1]!.split(",").map((t) => t.trim());
      const allowed = ["Read", "Grep", "Glob", ...fencedTools];
      expect(
        tools.filter((t) => !allowed.includes(t)),
        rel
      ).toEqual([]);
    }
  });

  it("runs the fence on every Write and Edit", () => {
    expect([...fencedTools].sort()).toEqual(["Edit", "Write"]);
  });
});
