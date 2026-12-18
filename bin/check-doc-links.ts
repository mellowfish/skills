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
 * Usage:  tsx bin/check-doc-links.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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
  resolve(target: string, docDir: string): string | undefined;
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

function stripTrailingSlash(p: string): string {
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

/**
 * Unlinked first mentions and links into agent context in one doc's content.
 * `docPath` is repo-relative, with forward slashes.
 */
export function scanDoc(content: string, docPath: string, resolver: Resolver): Finding[] {
  const docDir = path.posix.dirname(docPath);
  const insideContext = isAgentContext(docPath);
  const seen = new Set<string>([docPath, docDir]);
  const linkedText = new Set<string>();
  const found: Finding[] = [];
  let inFence = false;
  let examplePending = false;

  for (const [i, line] of content.split("\n").entries()) {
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
    let m: RegExpExecArray | null;
    while ((m = LINK.exec(line)) !== null) {
      events.push({
        at: m.index,
        end: m.index + m[0].length,
        kind: "link",
        target: m[2]!,
        text: m[1]!,
      });
    }
    CODE_SPAN.lastIndex = 0;
    while ((m = CODE_SPAN.exec(line)) !== null) {
      const at = m.index;
      if (events.some((e) => e.kind === "link" && at >= e.at && at < e.end)) continue;
      events.push({ at, end: at + m[0].length, kind: "span", target: m[1]!, text: m[1]! });
    }
    events.sort((a, b) => a.at - b.at);

    for (const e of events) {
      if (e.kind === "link") {
        const target = e.target.split("#")[0]!;
        if (!target || target.includes("://") || target.startsWith("mailto:")) continue;
        const resolved = resolver.resolve(decodeURI(target), docDir);
        if (resolved) seen.add(resolved);
        if (resolved && !insideContext && !example && isAgentContext(resolved)) {
          found.push({
            problem: "context-link",
            file: docPath,
            line: i + 1,
            text: e.target,
            resolved,
          });
        }
        for (const span of e.text.matchAll(CODE_SPAN)) linkedText.add(span[1]!);
        continue;
      }
      if (!looksLikePath(e.target) || linkedText.has(e.target)) continue;
      const resolved = resolver.resolve(e.target, docDir);
      if (!resolved || seen.has(resolved) || isAgentContext(resolved)) continue;
      if (resolver.isIgnored(resolved)) continue;
      seen.add(resolved);
      found.push({ problem: "unlinked", file: docPath, line: i + 1, text: e.target, resolved });
    }
  }
  return found;
}

/** A resolver over a real checkout. */
export function fsResolver(repoRoot: string): Resolver {
  const ignored = new Map<string, boolean>();
  const tryPath = (repoPath: string): string | undefined => {
    const normal = stripTrailingSlash(path.posix.normalize(repoPath));
    if (normal.startsWith("..") || normal === ".") return undefined;
    return fs.existsSync(path.join(repoRoot, normal)) ? normal : undefined;
  };
  return {
    resolve(target, docDir) {
      if (target.startsWith("/")) return tryPath(target.slice(1));
      return tryPath(path.posix.join(docDir, target));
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

export function humanDocs(repoRoot: string, dir = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...humanDocs(repoRoot, rel));
    } else if (entry.isFile() && isHumanDoc(rel)) {
      out.push(rel);
    }
  }
  return out.sort();
}

function main(): void {
  const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
  const resolver = fsResolver(repoRoot);
  const docs = humanDocs(repoRoot);
  const found = docs.flatMap((doc) =>
    scanDoc(fs.readFileSync(path.join(repoRoot, doc), "utf8"), doc, resolver)
  );
  for (const f of found) {
    const fix =
      f.problem === "unlinked"
        ? `link its first mention to ${f.resolved}`
        : `links agent context ${f.resolved}; state what the reader needs here instead`;
    console.error(`${f.file}:${f.line}  ${f.text}  -> ${fix}`);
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
