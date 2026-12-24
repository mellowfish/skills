#!/usr/bin/env -S tsx
/**
 * Check that a human doc links a repo file or folder the first time it names
 * one in a code span, so the rendered page on GitHub lets a reader follow it.
 *
 * Human docs are the tracked `README.md`, `CREDITS.md`, `UPSTREAM.md` and
 * `MAINTAINING.md` files at any level, minus `planning/` (deleted when its work lands) and any
 * `template/` folder (whose paths are relative to the repo it seeds, not this
 * one).
 *
 * A mention is a code span whose text resolves to an existing path against the
 * doc's own folder. Not against the repo root: a root README's `AGENTS.md` or a
 * skill README's `package.json` usually names the concept, not this repo's
 * copy. Mentions further afield, prose mentions without a code span and
 * external pages are judgment calls, left to `.ai/human-docs.md`.
 *
 * It also flags a link from a human doc to the repo's own agent context —
 * anything under `.ai/`, or the root `AGENTS.md` and `CLAUDE.md` — because a
 * human doc states what its reader needs rather than deferring to a file
 * agents may reword, move or delete. A doc under `.ai/` itself, such as
 * `.ai/local/README.md`, describes its own tier and is exempt. Naming a context
 * file in a code span is fine, and never needs a link. A
 * `<!-- doc-links: example -->` line lets the next non-blank line link agent
 * context, for a doc that shows this repo's copy as an example of a practice
 * it has already explained. It sits on a line of its own because the markdown
 * formatter moves it there, and a paragraph cannot start with an HTML comment.
 *
 * Not flagged as unlinked:
 *  - a code span inside a link's text, which is the link
 *  - a path already linked earlier in the doc
 *  - a span whose text was already a link's text earlier in the doc, so a
 *    second, generic `AGENTS.md` after a linked one is not pushed onto the
 *    repo root's copy
 *  - the doc itself, or the folder it sits in
 *  - a gitignored path, which a committed doc must not send a reader to
 *  - anything inside a fenced code block
 *
 * Exits 0 if clean, 1 if anything is flagged.
 *
 * Usage:  tsx bin/checkDocLinks.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";

const HUMAN_DOC = /(^|\/)(README|CREDITS|UPSTREAM|MAINTAINING)\.md$/;
const EXCLUDED = /(^|\/)(planning|template)\//;
// Link text may hold one level of nested brackets; the target stops at
// whitespace (a title) or the closing parenthesis.
const LINK = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const CODE_SPAN = /`([^`]+)`/g;
const EXAMPLE_MARKER = "<!-- doc-links: example -->";

export interface Finding {
  problem: "unlinked" | "context-link";
  file: string;
  line: number;
  text: string;
  resolved: string;
}

export interface Resolver {
  /** Repo-relative path a link target or mention names, if it exists. */
  resolve(options: { target: string; docDir: string }): string | undefined;
  isIgnored(repoPath: string): boolean;
}

export function isHumanDoc(repoPath: string): boolean {
  return HUMAN_DOC.test(repoPath) && !EXCLUDED.test(repoPath);
}

/**
 * Only text shaped like a path is a candidate: a bare word such as `review`
 * would otherwise match any folder that happens to share the name.
 */
function looksLikePath(text: string): boolean {
  return /^[\w.@-][\w./@-]*$/.test(text) && /[./]/.test(text) && /\w/.test(text);
}

/** The repo's own agent context, which a human doc must not defer to. */
export function isAgentContext(repoPath: string): boolean {
  return (
    repoPath === ".ai" ||
    repoPath.startsWith(".ai/") ||
    repoPath === "AGENTS.md" ||
    repoPath === "CLAUDE.md"
  );
}

function stripTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/**
 * Unlinked first mentions and links into agent context in one doc's content.
 * `docPath` is repo-relative, with forward slashes.
 */
export function scanDoc({
  content,
  docPath,
  resolver,
}: {
  content: string;
  docPath: string;
  resolver: Resolver;
}): Finding[] {
  const docDir = posix.dirname(docPath);
  const insideContext = isAgentContext(docPath);
  const seen = new Set<string>([docPath, docDir]);
  const linkedText = new Set<string>();
  const found: Finding[] = [];
  let inFence = false;
  let examplePending = false;

  for (const [index, line] of content.split("\n").entries()) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (line.trim() === EXAMPLE_MARKER) {
      examplePending = true;
      continue;
    }
    const example = examplePending;
    if (line.trim()) examplePending = false;

    // Links and spans are visited in the order they appear, so a link earlier
    // on the same line covers a later bare mention, and not the other way round.
    const events: {
      at: number;
      end: number;
      kind: "link" | "span";
      target: string;
      text: string;
    }[] = [];
    LINK.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LINK.exec(line)) !== null) {
      events.push({
        at: match.index,
        end: match.index + match[0].length,
        kind: "link",
        target: match[2]!,
        text: match[1]!,
      });
    }
    CODE_SPAN.lastIndex = 0;
    while ((match = CODE_SPAN.exec(line)) !== null) {
      const at = match.index;
      if (events.some((event) => event.kind === "link" && at >= event.at && at < event.end))
        continue;
      events.push({
        at,
        end: at + match[0].length,
        kind: "span",
        target: match[1]!,
        text: match[1]!,
      });
    }
    events.sort((first, second) => first.at - second.at);

    for (const event of events) {
      if (event.kind === "link") {
        const target = event.target.split("#")[0]!;
        if (!target || target.includes("://") || target.startsWith("mailto:")) continue;
        const resolved = resolver.resolve({ target: decodeURI(target), docDir });
        if (resolved) seen.add(resolved);
        if (resolved && !insideContext && !example && isAgentContext(resolved)) {
          found.push({
            problem: "context-link",
            file: docPath,
            line: index + 1,
            text: event.target,
            resolved,
          });
        }
        for (const span of event.text.matchAll(CODE_SPAN)) linkedText.add(span[1]!);
        continue;
      }
      if (!looksLikePath(event.target) || linkedText.has(event.target)) continue;
      const resolved = resolver.resolve({ target: event.target, docDir });
      if (!resolved || seen.has(resolved) || isAgentContext(resolved)) continue;
      if (resolver.isIgnored(resolved)) continue;
      seen.add(resolved);
      found.push({
        problem: "unlinked",
        file: docPath,
        line: index + 1,
        text: event.target,
        resolved,
      });
    }
  }
  return found;
}

/** A resolver over a real checkout. */
export function fsResolver(repoRoot: string): Resolver {
  const ignored = new Map<string, boolean>();
  const tryPath = (repoPath: string): string | undefined => {
    const normal = stripTrailingSlash(posix.normalize(repoPath));
    if (normal.startsWith("..") || normal === ".") return undefined;
    return existsSync(join(repoRoot, normal)) ? normal : undefined;
  };
  return {
    resolve({ target, docDir }) {
      if (target.startsWith("/")) return tryPath(target.slice(1));
      return tryPath(posix.join(docDir, target));
    },
    isIgnored(repoPath) {
      let hit = ignored.get(repoPath);
      if (hit === undefined) {
        try {
          execFileSync("git", ["check-ignore", "-q", repoPath], { cwd: repoRoot, stdio: "ignore" });
          hit = true;
        } catch {
          hit = false;
        }
        ignored.set(repoPath, hit);
      }
      return hit;
    },
  };
}

/**
 * Folders never walked: git's own, dependencies, agent state, and what is never committed. Named
 * rather than read from git, so a file deleted but not yet staged is simply absent. Symlinks are
 * not followed, so `.ai/local/`'s links into other repos stay out while its own README is checked.
 */
const SKIP_DIRS = new Set([".git", "node_modules", "coverage", ".claude", "tmp", ".branch-review"]);

export function humanDocs({ repoRoot, dir = "" }: { repoRoot: string; dir?: string }): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    const relativePath = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...humanDocs({ repoRoot, dir: relativePath }));
    } else if (entry.isFile() && isHumanDoc(relativePath)) {
      out.push(relativePath);
    }
  }
  return out.sort();
}

function main(): void {
  const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
  const resolver = fsResolver(repoRoot);
  const docs = humanDocs({ repoRoot });
  const found = docs.flatMap((doc) =>
    scanDoc({ content: readFileSync(join(repoRoot, doc), "utf8"), docPath: doc, resolver })
  );
  for (const finding of found) {
    const fix =
      finding.problem === "unlinked"
        ? `link its first mention to ${finding.resolved}`
        : `links agent context ${finding.resolved}; state what the reader needs here instead`;
    console.error(`${finding.file}:${finding.line}  ${finding.text}  -> ${fix}`);
  }
  if (found.length) {
    console.error(`\n${found.length} problem(s) across ${docs.length} human doc(s)`);
    process.exit(1);
  }
  console.log(
    `The ${docs.length} human doc(s) link every neighbouring path on first mention, and no agent context.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
