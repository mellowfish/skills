import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { brokenValues, checkMarketplace, frontmatterName, hookCommands } from "./check-marketplace";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function repo(skills: Record<string, string | null>, listed: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-marketplace-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".claude-plugin"));
  fs.writeFileSync(
    path.join(root, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ plugins: [{ name: "p", skills: listed }] })
  );
  for (const [folder, name] of Object.entries(skills)) {
    const dir = path.join(root, "skills", folder);
    fs.mkdirSync(dir, { recursive: true });
    if (name !== null) {
      fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n\nBody.\n`);
    }
  }
  return root;
}

describe("frontmatterName", () => {
  it("reads the name from frontmatter", () => {
    expect(frontmatterName("---\nname: foo\ndescription: x\n---\n")).toBe("foo");
  });

  it("strips quotes", () => {
    expect(frontmatterName('---\nname: "foo"\n---\n')).toBe("foo");
  });

  it("is undefined without frontmatter", () => {
    expect(frontmatterName("# foo\n")).toBeUndefined();
  });
});

describe("brokenValues", () => {
  const of = (line: string) => brokenValues(`---\nname: a\n${line}\n---\n\nBody: x # y\n`);

  it("flags an unquoted value holding a comment or a mapping", () => {
    expect(of('description: Use for "review PR #123" and more')).toEqual(["description"]);
    expect(of("description: Two kinds: this and that")).toEqual(["description"]);
  });

  it("passes quoted and block values, and a # or : that YAML leaves alone", () => {
    expect(of('description: "PR #123: fine"')).toEqual([]);
    expect(of("description: >-\n  PR #123: fine")).toEqual([]);
    expect(of("description: C# and sessions:spawn")).toEqual([]);
  });
});

describe("checkMarketplace", () => {
  it("flags a SKILL.md whose description YAML would cut short", () => {
    const root = repo({ a: "a" }, ["./skills/a"]);
    fs.writeFileSync(
      path.join(root, "skills", "a", "SKILL.md"),
      "---\nname: a\ndescription: Reviews PR #1 and more\n---\n"
    );
    expect(checkMarketplace(root)).toEqual([
      "'skills/a/SKILL.md' has ' #' or ': ' in its unquoted 'description', which YAML does not read whole",
    ]);
  });

  it("passes when the marketplace and skills/ agree", () => {
    expect(checkMarketplace(repo({ a: "a" }, ["./skills/a"]))).toEqual([]);
  });

  it("flags a listed path with no SKILL.md", () => {
    expect(checkMarketplace(repo({}, ["./skills/gone"]))).toEqual([
      "plugin 'p' lists './skills/gone', which has no SKILL.md",
    ]);
  });

  it("flags a skill folder no plugin lists", () => {
    expect(checkMarketplace(repo({ a: "a", b: "b" }, ["./skills/a"]))).toEqual([
      "'skills/b' is not listed by any plugin in .claude-plugin/marketplace.json",
    ]);
  });

  it("flags a name that does not match its folder", () => {
    expect(checkMarketplace(repo({ a: "other" }, ["./skills/a"]))).toEqual([
      "'skills/a/SKILL.md' has name 'other', expected 'a'",
    ]);
  });

  it("passes a listed agent and a hook whose script exists", () => {
    const root = withPlugin({
      agents: ["./skills/a/agents/helper.md"],
      hooks: {
        PreToolUse: [{ hooks: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/skills/a/hook.ts"' }] }],
      },
    });
    agent(root, "helper", "helper");
    fs.writeFileSync(path.join(root, "skills", "a", "hook.ts"), "");
    expect(checkMarketplace(root)).toEqual([]);
  });

  it("flags a listed agent that does not exist", () => {
    expect(checkMarketplace(withPlugin({ agents: ["./skills/a/agents/gone.md"] }))).toEqual([
      "plugin 'p' lists agent './skills/a/agents/gone.md', which does not exist",
    ]);
  });

  it("flags an agent whose name does not match its file", () => {
    const root = withPlugin({ agents: ["./skills/a/agents/helper.md"] });
    agent(root, "helper", "other");
    expect(checkMarketplace(root)).toEqual([
      "'skills/a/agents/helper.md' has name 'other', expected 'helper'",
    ]);
  });

  it("flags an agent file no plugin lists", () => {
    const root = withPlugin({});
    agent(root, "helper", "helper");
    expect(checkMarketplace(root)).toEqual([
      "'skills/a/agents/helper.md' is not listed as an agent by any plugin in .claude-plugin/marketplace.json",
    ]);
  });

  it("flags an agent file listed by two plugins", () => {
    const root = withPlugin({ agents: ["./skills/a/agents/helper.md"] });
    const file = path.join(root, ".claude-plugin", "marketplace.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8")) as { plugins: unknown[] };
    manifest.plugins.push({ name: "q", agents: ["./skills/a/agents/helper.md"] });
    fs.writeFileSync(file, JSON.stringify(manifest));
    agent(root, "helper", "helper");
    expect(checkMarketplace(root)).toEqual([
      "'skills/a/agents/helper.md' is listed as an agent by both 'p' and 'q'",
    ]);
  });

  it("flags a hook naming a missing script", () => {
    const hooks = { PreToolUse: [{ hooks: [{ command: "node ${CLAUDE_PLUGIN_ROOT}/gone.ts" }] }] };
    expect(checkMarketplace(withPlugin({ hooks }))).toEqual([
      "plugin 'p' has a hook naming 'gone.ts', which does not exist",
    ]);
  });
});

describe("hookCommands", () => {
  it("finds every command, however deeply nested", () => {
    const hooks = {
      PreToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "one" }] }],
      PostToolUse: [{ hooks: [{ command: "two" }, { type: "prompt" }] }],
    };
    expect(hookCommands(hooks)).toEqual(["one", "two"]);
  });

  it("is empty without hooks", () => {
    expect(hookCommands(undefined)).toEqual([]);
  });
});

/** A repo with skill `a` listed by plugin `p`, plus the given extra fields on `p`. */
function withPlugin(extra: Record<string, unknown>): string {
  const root = repo({ a: "a" }, ["./skills/a"]);
  const file = path.join(root, ".claude-plugin", "marketplace.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ plugins: [{ name: "p", skills: ["./skills/a"], ...extra }] })
  );
  return root;
}

function agent(root: string, file: string, name: string): void {
  const dir = path.join(root, "skills", "a", "agents");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${file}.md`), `---\nname: ${name}\n---\n\nBody.\n`);
}
