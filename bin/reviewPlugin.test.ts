import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { FENCED, PLUGIN } from "../skills/branch-review/scripts/run/fence";
import { hookCommands, readPlugins } from "./checkMarketplace";

const plugin = readPlugins(".")
  .match(
    (plugins) => plugins,
    ({ reason, detail }) => {
      throw new Error(`${reason}: ${detail}`);
    }
  )
  .find(({ name }) => name === PLUGIN);
const preToolUse =
  (plugin?.hooks as { PreToolUse?: { matcher?: string; hooks: unknown }[] } | undefined)
    ?.PreToolUse ?? [];
const fence = preToolUse.find((hook) =>
  hookCommands(hook.hooks).some((command) =>
    command.includes("branch-review/scripts/writeFence.ts")
  )
);
const fencedTools = fence?.matcher?.split("|") ?? [];

// The fence lets an agent it does not name straight through, so a rename on one side opens it.
describe("the review plugin", () => {
  it("is the plugin the fence names", () => {
    expect(plugin?.skills ?? []).toContain("./skills/branch-review");
  });

  it("lists exactly the agents the fence covers", () => {
    const listed = (plugin?.agents ?? []).map((agent) => basename(agent, ".md")).sort();
    expect(listed).toEqual(Object.keys(FENCED).sort());
  });

  // An agent without a `tools:` line inherits every tool, Bash included, and writes unfenced.
  it("gives every agent no way to write but the tools the fence sees", () => {
    for (const relativePath of plugin?.agents ?? []) {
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
