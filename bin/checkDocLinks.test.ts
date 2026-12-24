import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { type Resolver, isAgentContext, isHumanDoc, scanDoc } from "./checkDocLinks";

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
  resolve({ target, docDir }) {
    const resolved = posix.normalize(posix.join(docDir, target)).replace(/\/$/, "");
    return EXISTING.has(resolved) ? resolved : undefined;
  },
  isIgnored: (path) => path === ".ai/local/personal.md",
};

const scan = ({ content, doc = "skills/foo/README.md" }: { content: string; doc?: string }) =>
  scanDoc({ content, docPath: doc, resolver }).map((finding) =>
    finding.problem === "unlinked"
      ? `${finding.line}:${finding.text}`
      : `${finding.line}:context:${finding.resolved}`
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
    expect(scan({ content: "Read `SKILL.md` first." })).toEqual(["1:SKILL.md"]);
  });

  it("accepts a linked first mention, and bare mentions after it", () => {
    expect(scan({ content: "Read [`SKILL.md`](SKILL.md).\nThen `SKILL.md` again." })).toEqual([]);
  });

  it("flags a bare mention that comes before its link", () => {
    expect(scan({ content: "`SKILL.md` first, [`SKILL.md`](SKILL.md) later." })).toEqual([
      "1:SKILL.md",
    ]);
  });

  it("reports a path once", () => {
    expect(scan({ content: "`SKILL.md`\n`SKILL.md`" })).toEqual(["1:SKILL.md"]);
  });

  it("treats a folder with or without its trailing slash as one path", () => {
    expect(scan({ content: "[scripts](scripts/) then `scripts`." })).toEqual([]);
    expect(scan({ content: "`scripts/` and `scripts/run.ts`" })).toEqual([
      "1:scripts/",
      "1:scripts/run.ts",
    ]);
  });

  it("ignores names that do not resolve from the doc's folder", () => {
    expect(scan({ content: "Your `AGENTS.md`, a `config.json`, `../`." })).toEqual([]);
  });

  it("skips a span whose text was already a link's text", () => {
    const doc = "Sets up [`AGENTS.md`](skills/foo/SKILL.md).\nAny `AGENTS.md`.";
    expect(scan({ content: doc, doc: "README.md" })).toEqual([]);
  });

  it("skips the doc itself, its own folder and gitignored files", () => {
    expect(
      scan({
        content: "# `.ai/local/`\n\nThis `README.md`, and `personal.md`.",
        doc: ".ai/local/README.md",
      })
    ).toEqual([]);
  });

  it("skips fenced code and bare words", () => {
    expect(scan({ content: "```\n`SKILL.md`\n```\nThe `review` plugin." })).toEqual([]);
  });

  it("ignores anchors and external links", () => {
    expect(scan({ content: "[a](SKILL.md#top) `SKILL.md` [b](https://example.com)" })).toEqual([]);
  });

  it("flags a link into agent context from a human doc outside .ai/", () => {
    expect(scan({ content: "See [the rule](.ai/project.md).", doc: "README.md" })).toEqual([
      "1:context:.ai/project.md",
    ]);
    expect(scan({ content: "Per [`AGENTS.md`](AGENTS.md).", doc: "README.md" })).toEqual([
      "1:context:AGENTS.md",
    ]);
  });

  it("lets the line after the marker link agent context as an example", () => {
    const doc = "<!-- doc-links: example -->\n\nSee [ours](.ai/project.md) as an example.";
    expect(scan({ content: doc, doc: "README.md" })).toEqual([]);
    expect(scan({ content: doc + "\nAnd [again](AGENTS.md).", doc: "README.md" })).toEqual([
      "4:context:AGENTS.md",
    ]);
  });

  it("lets a doc under .ai/ link its own tier", () => {
    expect(
      scan({ content: "Like [`.ai/project.md`](../project.md).", doc: ".ai/local/README.md" })
    ).toEqual([]);
  });

  it("never asks for a link to agent context, only for its absence", () => {
    expect(scan({ content: "Your `AGENTS.md` and `.ai/project.md`.", doc: "README.md" })).toEqual(
      []
    );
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
