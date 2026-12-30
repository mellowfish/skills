const LINK_WITH_NESTED_BRACKETS = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const CODE_SPAN = /`([^`]+)`/g;
const FENCE = /^\s*(```|~~~)/;

export interface Line {
  text: string;
  lineNumber: number;
}

export interface Stretch {
  start: number;
  end: number;
  text: string;
}

export interface Link extends Stretch {
  target: string;
}

export function* linesOutsideFences(content: string): Generator<Line> {
  let inFence = false;
  for (const [index, text] of content.split("\n").entries()) {
    if (FENCE.test(text)) inFence = !inFence;
    else if (!inFence) yield { text, lineNumber: index + 1 };
  }
}

export function linksIn(line: string): Link[] {
  return [...line.matchAll(LINK_WITH_NESTED_BRACKETS)].map((match) => {
    const [whole, text = "", target = ""] = match;
    return { start: match.index, end: match.index + whole.length, text, target };
  });
}

export function codeSpansIn(line: string): Stretch[] {
  return [...line.matchAll(CODE_SPAN)].map((match) => {
    const [whole, text = ""] = match;
    return { start: match.index, end: match.index + whole.length, text };
  });
}

export function startsInside({ inner, outer }: { inner: Stretch; outer: Stretch[] }): boolean {
  return outer.some(({ start, end }) => inner.start >= start && inner.start < end);
}

export function withoutAnchor(target: string): string {
  return target.replace(/#.*$/, "");
}

export function isUrl(target: string): boolean {
  return target.includes("://") || target.startsWith("mailto:");
}
