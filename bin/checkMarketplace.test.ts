import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { brokenValues, checkMarketplace, frontmatterName, hookCommands } from "./checkMarketplace";

const roots: string[] = [];

const problemsIn = (root: string) =>
  checkMarketplace(root).match(
    (problems) => problems,
    ({ reason }) => reason
  );

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo({
  skills,
  listed,
}: {
  skills: Record<string, string | null>;
  listed: string[];
}): string {
  const root = mkdtempSync(join(tmpdir(), "check-marketplace-"));
  roots.push(root);
  mkdirSync(join(root, ".claude-plugin"));
  writeFileSync(
    join(root, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ plugins: [{ name: "p", skills: listed }] })
  );
  for (const [folder, name] of Object.entries(skills)) {
    const dir = join(root, "skills", folder);
    mkdirSync(dir, { recursive: true });
    if (name !== null) {
      writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\n---\n\nBody.\n`);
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
    const root = repo({ skills: { alpha: "alpha" }, listed: ["./skills/alpha"] });
    writeFileSync(
      join(root, "skills", "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: Reviews PR #1 and more\n---\n"
    );
    expect(problemsIn(root)).toEqual([
      "'skills/alpha/SKILL.md' has ' #' or ': ' in its unquoted 'description', which YAML does not read whole",
    ]);
  });

  it("passes when the marketplace and skills/ agree", () => {
    expect(problemsIn(repo({ skills: { alpha: "alpha" }, listed: ["./skills/alpha"] }))).toEqual(
      []
    );
  });

  it("flags a listed path with no SKILL.md", () => {
    expect(problemsIn(repo({ skills: {}, listed: ["./skills/gone"] }))).toEqual([
      "plugin 'p' lists './skills/gone', which has no SKILL.md",
    ]);
  });

  it("flags a skill folder no plugin lists", () => {
    expect(
      problemsIn(repo({ skills: { alpha: "alpha", beta: "beta" }, listed: ["./skills/alpha"] }))
    ).toEqual(["'skills/beta' is not listed by any plugin in .claude-plugin/marketplace.json"]);
  });

  it("flags a name that does not match its folder", () => {
    expect(problemsIn(repo({ skills: { alpha: "other" }, listed: ["./skills/alpha"] }))).toEqual([
      "'skills/alpha/SKILL.md' has name 'other', expected 'alpha'",
    ]);
  });

  it("passes a listed agent and a hook whose script exists", () => {
    const root = withPlugin({
      agents: ["./skills/alpha/agents/helper.md"],
      hooks: {
        PreToolUse: [{ hooks: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/skills/alpha/hook.ts"' }] }],
      },
    });
    agent({ root, file: "helper", name: "helper" });
    writeFileSync(join(root, "skills", "alpha", "hook.ts"), "");
    expect(problemsIn(root)).toEqual([]);
  });

  it("flags a listed agent that does not exist", () => {
    expect(problemsIn(withPlugin({ agents: ["./skills/alpha/agents/gone.md"] }))).toEqual([
      "plugin 'p' lists agent './skills/alpha/agents/gone.md', which does not exist",
    ]);
  });

  it("flags an agent whose name does not match its file", () => {
    const root = withPlugin({ agents: ["./skills/alpha/agents/helper.md"] });
    agent({ root, file: "helper", name: "other" });
    expect(problemsIn(root)).toEqual([
      "'skills/alpha/agents/helper.md' has name 'other', expected 'helper'",
    ]);
  });

  it("flags an agent file no plugin lists", () => {
    const root = withPlugin({});
    agent({ root, file: "helper", name: "helper" });
    expect(problemsIn(root)).toEqual([
      "'skills/alpha/agents/helper.md' is not listed as an agent by any plugin in .claude-plugin/marketplace.json",
    ]);
  });

  it("flags an agent file listed by two plugins", () => {
    const root = withPlugin({ agents: ["./skills/alpha/agents/helper.md"] });
    const file = join(root, ".claude-plugin", "marketplace.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as { plugins: unknown[] };
    manifest.plugins.push({ name: "q", agents: ["./skills/alpha/agents/helper.md"] });
    writeFileSync(file, JSON.stringify(manifest));
    agent({ root, file: "helper", name: "helper" });
    expect(problemsIn(root)).toEqual([
      "'skills/alpha/agents/helper.md' is listed as an agent by both 'p' and 'q'",
    ]);
  });

  it("flags a hook naming a missing script", () => {
    const hooks = { PreToolUse: [{ hooks: [{ command: "node ${CLAUDE_PLUGIN_ROOT}/gone.ts" }] }] };
    expect(problemsIn(withPlugin({ hooks }))).toEqual([
      "plugin 'p' has a hook naming 'gone.ts', which does not exist",
    ]);
  });
});

describe("a marketplace file it cannot use", () => {
  function withFile(content: string | null): string {
    const root = repo({ skills: {}, listed: [] });
    const file = join(root, ".claude-plugin", "marketplace.json");
    if (content === null) rmSync(file);
    else writeFileSync(file, content);
    return root;
  }

  it("says whether it is missing, not JSON, or the wrong shape", () => {
    expect(problemsIn(withFile(null))).toBe("UNREADABLE");
    expect(problemsIn(withFile("{"))).toBe("NOT_JSON");
    for (const content of [
      "[]",
      "{}",
      '{"plugins":[{}]}',
      '{"plugins":[{"name":"p","skills":"./skills/a"}]}',
      '{"plugins":[{"name":"p","agents":[1]}]}',
    ]) {
      expect(problemsIn(withFile(content)), content).toBe("MALFORMED");
    }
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

function withPlugin(extra: Record<string, unknown>): string {
  const root = repo({ skills: { alpha: "alpha" }, listed: ["./skills/alpha"] });
  const file = join(root, ".claude-plugin", "marketplace.json");
  writeFileSync(
    file,
    JSON.stringify({ plugins: [{ name: "p", skills: ["./skills/alpha"], ...extra }] })
  );
  return root;
}

function agent({ root, file, name }: { root: string; file: string; name: string }): void {
  const dir = join(root, "skills", "alpha", "agents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${file}.md`), `---\nname: ${name}\n---\n\nBody.\n`);
}
