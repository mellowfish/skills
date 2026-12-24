// Ties the branch-review write fence to the plugin entry that ships it. The fence keys on
// `<plugin>:<agent>` and lets any agent it does not name straight through, so a rename on one
// side and not the other would open the fence without an error anywhere.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { FENCED, PLUGIN } from "../skills/branch-review/scripts/lib/fence";
import { hookCommands } from "./checkMarketplace";

interface Entry {
  name: string;
  skills?: string[];
  agents?: string[];
  hooks?: unknown;
}

const marketplace = JSON.parse(
  readFileSync(join(".claude-plugin", "marketplace.json"), "utf8")
) as { plugins: Entry[] };
const entry = marketplace.plugins.find((plugin) => plugin.name === PLUGIN);
const fence = (
  entry?.hooks as { PreToolUse?: { matcher?: string; hooks: unknown }[] }
)?.PreToolUse?.find((hook) =>
  hookCommands(hook.hooks).some((command) =>
    command.includes("branch-review/scripts/writeFence.ts")
  )
);
/** The tools the fence sees; an agent may write through these alone. */
const fencedTools = fence?.matcher?.split("|") ?? [];

describe("the review plugin", () => {
  it("is the plugin the fence names", () => {
    expect(entry?.skills).toContain("./skills/branch-review");
  });

  it("lists exactly the agents the fence covers", () => {
    const listed = (entry?.agents ?? []).map((agent) => basename(agent, ".md")).sort();
    expect(listed).toEqual(Object.keys(FENCED).sort());
  });

  // The fence sees only the tools its matcher names, so an agent that could write any other way,
  // through Bash or by inheriting every tool when its `tools:` line is missing, writes unfenced.
  it("gives every agent no way to write but the tools the fence sees", () => {
    for (const relativePath of entry?.agents ?? []) {
      const text = readFileSync(relativePath, "utf8");
      const line = /^tools:\s*\[(.*)\]\s*$/m.exec(text.split(/^---$/m)[1] ?? "");
      expect(line, `${relativePath} has no tools: [...] line`).not.toBeNull();
      const tools = line![1]!.split(",").map((tool) => tool.trim());
      const allowed = ["Read", "Grep", "Glob", ...fencedTools];
      expect(
        tools.filter((tool) => !allowed.includes(tool)),
        relativePath
      ).toEqual([]);
    }
  });

  it("runs the fence on every Write and Edit", () => {
    expect([...fencedTools].sort()).toEqual(["Edit", "Write"]);
  });
});
