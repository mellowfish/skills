#!/usr/bin/env -S tsx
/**
 * Check that the marketplace and the flat `skills/` folder agree.
 *
 * Plugin entries point into `skills/` instead of holding copies, and
 * `claude plugin validate` does not read those paths (it reports them as
 * `pathsNotRead`), so nothing else notices when they drift:
 *
 *  - every `skills` path in a plugin entry names a folder holding a `SKILL.md`
 *  - every folder under `skills/` is listed by at least one plugin
 *  - every `SKILL.md`'s frontmatter `name` matches its folder name
 *
 * Exits 0 if clean, 1 if any problem is found.
 *
 * Usage:  tsx bin/check-marketplace.ts [repo-root]    (default: .)
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MARKETPLACE = path.join(".claude-plugin", "marketplace.json");
const SKILLS_DIR = "skills";

interface PluginEntry {
  name: string;
  skills?: string[];
}

interface Marketplace {
  plugins: PluginEntry[];
}

/** The frontmatter `name` of a SKILL.md, or undefined if it has none. */
export function frontmatterName(text: string): string | undefined {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!block?.[1]) return undefined;
  const line = /^name:\s*(.+?)\s*$/m.exec(block[1]);
  return line?.[1]?.replace(/^["']|["']$/g, "");
}

export function checkMarketplace(root: string): string[] {
  const problems: string[] = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(root, MARKETPLACE), "utf8")) as Marketplace;

  const listed = new Set<string>();
  for (const plugin of manifest.plugins) {
    for (const entry of plugin.skills ?? []) {
      const rel = path.normalize(entry);
      listed.add(rel);
      if (!fs.existsSync(path.join(root, rel, "SKILL.md"))) {
        problems.push(`plugin '${plugin.name}' lists '${entry}', which has no SKILL.md`);
      }
    }
  }

  const skillsRoot = path.join(root, SKILLS_DIR);
  const folders = fs.existsSync(skillsRoot)
    ? fs
        .readdirSync(skillsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : [];

  for (const folder of folders) {
    const rel = path.join(SKILLS_DIR, folder);
    if (!listed.has(rel)) {
      problems.push(`'${rel}' is not listed by any plugin in ${MARKETPLACE}`);
    }
    const skillFile = path.join(root, rel, "SKILL.md");
    if (!fs.existsSync(skillFile)) {
      problems.push(`'${rel}' has no SKILL.md`);
      continue;
    }
    const name = frontmatterName(fs.readFileSync(skillFile, "utf8"));
    if (name !== folder) {
      problems.push(`'${rel}/SKILL.md' has name '${name ?? "(none)"}', expected '${folder}'`);
    }
  }

  return problems;
}

function main(): void {
  const root = process.argv[2] ?? ".";
  const problems = checkMarketplace(root);
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`\n${problems.length} marketplace problem(s)`);
    process.exit(1);
  }
  console.log(`${MARKETPLACE} and ${SKILLS_DIR}/ agree.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
