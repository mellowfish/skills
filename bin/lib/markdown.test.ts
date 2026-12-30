import { describe, expect, it } from "vitest";
import { codeSpansIn, linesOutsideFences, linksIn, startsInside } from "./markdown";

describe("linesOutsideFences", () => {
  it("skips both kinds of fence and keeps the line numbers", () => {
    const content = "one\n```\ntwo\n```\n~~~\nthree\n~~~\nfour";
    expect([...linesOutsideFences(content)]).toEqual([
      { text: "one", lineNumber: 1 },
      { text: "four", lineNumber: 8 },
    ]);
  });
});

describe("linksIn", () => {
  it.each([
    ["a plain link", "See [a](b.md).", { text: "a", target: "b.md" }],
    ["brackets in the text", "See [a [b] c](d.md).", { text: "a [b] c", target: "d.md" }],
    ["a title", 'See [a](b.md "Title").', { text: "a", target: "b.md" }],
    ["an anchor", "See [a](b.md#top).", { text: "a", target: "b.md#top" }],
  ])("reads %s", (_, line, expected) => {
    expect(linksIn(line)).toMatchObject([expected]);
  });
});

describe("startsInside", () => {
  it("tells a link inside a code span from one whose text is a code span", () => {
    const isInSpan = (line: string) =>
      linksIn(line).map((link) => startsInside({ inner: link, outer: codeSpansIn(line) }));
    expect(isInSpan("Write `[a](b.md)`, then [`c`](d.md).")).toEqual([true, false]);
  });
});
