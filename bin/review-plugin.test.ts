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

describe("the review plugin", () => {
  it("is the plugin the fence names", () => {
    expect(entry?.skills).toContain("./skills/branch-review");
  });

  it("lists exactly the agents the fence covers", () => {
    const listed = (entry?.agents ?? []).map((a) => path.basename(a, ".md")).sort();
    expect(listed).toEqual(Object.keys(FENCED).sort());
  });

  it("runs the fence on every Write and Edit", () => {
    const pre = (entry?.hooks as { PreToolUse?: { matcher?: string; hooks: unknown }[] })
      ?.PreToolUse;
    const fence = pre?.find((h) =>
      hookCommands(h.hooks).some((c) => c.includes("branch-review/scripts/write-fence.ts"))
    );
    expect(fence?.matcher?.split("|").sort()).toEqual(["Edit", "Write"]);
  });
});
