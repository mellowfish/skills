import path from "node:path";
import { describe, expect, it } from "vitest";
import { type Resolver, isAgentContext, isHumanDoc, scanDoc } from "./check-doc-links";

// A fake checkout: these repo paths exist, and `.ai/local/personal.md` is ignored.
const EXISTING = new Set([
  "README.md",
  "AGENTS.md",
  ".ai/project.md",
  "skills",
  "skills/foo",
  "skills/foo/README.md",
  "skills/foo/SKILL.md",
  "skills/foo/scripts",
  "skills/foo/scripts/run.ts",
  ".ai",
  ".ai/local",
  ".ai/local/README.md",
  ".ai/local/personal.md",
]);

const resolver: Resolver = {
  resolve(target, docDir) {
    const p = path.posix.normalize(path.posix.join(docDir, target)).replace(/\/$/, "");
    return EXISTING.has(p) ? p : undefined;
  },
  isIgnored: (p) => p === ".ai/local/personal.md",
};

const scan = (content: string, doc = "skills/foo/README.md") =>
  scanDoc(content, doc, resolver).map((f) =>
    f.problem === "unlinked" ? `${f.line}:${f.text}` : `${f.line}:context:${f.resolved}`
  );

describe("isHumanDoc", () => {
  it("takes READMEs, credits, upstream and maintainer notes at any level", () => {
    expect(isHumanDoc("README.md")).toBe(true);
    expect(isHumanDoc("skills/foo/README.md")).toBe(true);
    expect(isHumanDoc("skills/foo/CREDITS.md")).toBe(true);
    expect(isHumanDoc("skills/foo/UPSTREAM.md")).toBe(true);
    expect(isHumanDoc("skills/foo/MAINTAINING.md")).toBe(true);
  });

  it("leaves out agent docs, planning and templates", () => {
    expect(isHumanDoc("skills/foo/SKILL.md")).toBe(false);
    expect(isHumanDoc("planning/x/README.md")).toBe(false);
    expect(isHumanDoc("skills/foo/template/.ai/local/README.md")).toBe(false);
  });
});

describe("scanDoc", () => {
  it("flags an unlinked first mention of a neighbour", () => {
    expect(scan("Read `SKILL.md` first.")).toEqual(["1:SKILL.md"]);
  });

  it("accepts a linked first mention, and bare mentions after it", () => {
    expect(scan("Read [`SKILL.md`](SKILL.md).\nThen `SKILL.md` again.")).toEqual([]);
  });

  it("flags a bare mention that comes before its link", () => {
    expect(scan("`SKILL.md` first, [`SKILL.md`](SKILL.md) later.")).toEqual(["1:SKILL.md"]);
  });

  it("reports a path once", () => {
    expect(scan("`SKILL.md`\n`SKILL.md`")).toEqual(["1:SKILL.md"]);
  });

  it("treats a folder with or without its trailing slash as one path", () => {
    expect(scan("[scripts](scripts/) then `scripts`.")).toEqual([]);
    expect(scan("`scripts/` and `scripts/run.ts`")).toEqual(["1:scripts/", "1:scripts/run.ts"]);
  });

  it("ignores names that do not resolve from the doc's folder", () => {
    expect(scan("Your `AGENTS.md`, a `config.json`, `../`.")).toEqual([]);
  });

  it("skips a span whose text was already a link's text", () => {
    const doc = "Sets up [`AGENTS.md`](skills/foo/SKILL.md).\nAny `AGENTS.md`.";
    expect(scan(doc, "README.md")).toEqual([]);
  });

  it("skips the doc itself, its own folder and gitignored files", () => {
    expect(
      scan("# `.ai/local/`\n\nThis `README.md`, and `personal.md`.", ".ai/local/README.md")
    ).toEqual([]);
  });

  it("skips fenced code and bare words", () => {
    expect(scan("```\n`SKILL.md`\n```\nThe `review` plugin.")).toEqual([]);
  });

  it("ignores anchors and external links", () => {
    expect(scan("[a](SKILL.md#top) `SKILL.md` [b](https://example.com)")).toEqual([]);
  });

  it("flags a link into agent context from a human doc outside .ai/", () => {
    expect(scan("See [the rule](.ai/project.md).", "README.md")).toEqual([
      "1:context:.ai/project.md",
    ]);
    expect(scan("Per [`AGENTS.md`](AGENTS.md).", "README.md")).toEqual(["1:context:AGENTS.md"]);
  });

  it("lets the line after the marker link agent context as an example", () => {
    const doc = "<!-- doc-links: example -->\n\nSee [ours](.ai/project.md) as an example.";
    expect(scan(doc, "README.md")).toEqual([]);
    expect(scan(doc + "\nAnd [again](AGENTS.md).", "README.md")).toEqual(["4:context:AGENTS.md"]);
  });

  it("lets a doc under .ai/ link its own tier", () => {
    expect(scan("Like [`.ai/project.md`](../project.md).", ".ai/local/README.md")).toEqual([]);
  });

  it("never asks for a link to agent context, only for its absence", () => {
    expect(scan("Your `AGENTS.md` and `.ai/project.md`.", "README.md")).toEqual([]);
  });
});

describe("isAgentContext", () => {
  it("is .ai/ and the root manifests, not skill files", () => {
    expect(isAgentContext(".ai/local/README.md")).toBe(true);
    expect(isAgentContext("CLAUDE.md")).toBe(true);
    expect(isAgentContext("skills/foo/SKILL.md")).toBe(false);
    expect(isAgentContext("skills/foo/template/AGENTS.md")).toBe(false);
  });
});
