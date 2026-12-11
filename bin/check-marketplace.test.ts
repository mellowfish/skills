import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkMarketplace, frontmatterName } from "./check-marketplace";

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

describe("checkMarketplace", () => {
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
});
