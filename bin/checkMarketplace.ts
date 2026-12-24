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
 *  - every `agents` path names an existing file whose frontmatter `name` matches its file name
 *  - every agent file in a skill's `agents/` folder is listed by at least one plugin
 *  - no frontmatter value in either is cut short or broken by YAML reading a ` #` or `: ` in it
 *  - every path a hook command spells with `${CLAUDE_PLUGIN_ROOT}` exists
 *
 * Exits 0 if clean, 1 if any problem is found.
 *
 * Usage:  tsx bin/checkMarketplace.ts [repo-root]    (default: .)
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";

const MARKETPLACE = join(".claude-plugin", "marketplace.json");
const SKILLS_DIR = "skills";

interface PluginEntry {
  name: string;
  skills?: string[];
  agents?: string[];
  hooks?: unknown;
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

/**
 * The frontmatter keys whose unquoted one-line value YAML would not read whole: ` #` starts a
 * comment, silently dropping the rest of the line, and `: ` makes the line invalid.
 */
export function brokenValues(text: string): string[] {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  return [...block.matchAll(/^([\w-]+):[ \t]+(?!["'|>])(.*)$/gm)]
    .filter(([, , value]) => /\s#|:\s/.test(value ?? ""))
    .map(([, key]) => key ?? "");
}

const brokenValueProblems = ({ relativePath, text }: { relativePath: string; text: string }) =>
  brokenValues(text).map(
    (key) =>
      `'${relativePath}' has ' #' or ': ' in its unquoted '${key}', which YAML does not read whole`
  );

export function checkMarketplace(root: string): string[] {
  const problems: string[] = [];
  const manifest = JSON.parse(readFileSync(join(root, MARKETPLACE), "utf8")) as Marketplace;

  const listed = new Set<string>();
  for (const plugin of manifest.plugins) {
    for (const entry of plugin.skills ?? []) {
      const relativePath = normalize(entry);
      listed.add(relativePath);
      if (!existsSync(join(root, relativePath, "SKILL.md"))) {
        problems.push(`plugin '${plugin.name}' lists '${entry}', which has no SKILL.md`);
      }
    }
  }

  const skillsRoot = join(root, SKILLS_DIR);
  const folders = existsSync(skillsRoot)
    ? readdirSync(skillsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];

  for (const folder of folders) {
    const relativePath = join(SKILLS_DIR, folder);
    if (!listed.has(relativePath)) {
      problems.push(`'${relativePath}' is not listed by any plugin in ${MARKETPLACE}`);
    }
    const skillFile = join(root, relativePath, "SKILL.md");
    if (!existsSync(skillFile)) {
      problems.push(`'${relativePath}' has no SKILL.md`);
      continue;
    }
    const text = readFileSync(skillFile, "utf8");
    problems.push(...brokenValueProblems({ relativePath: join(relativePath, "SKILL.md"), text }));
    const name = frontmatterName(text);
    if (name !== folder) {
      problems.push(
        `'${relativePath}/SKILL.md' has name '${name ?? "(none)"}', expected '${folder}'`
      );
    }
  }

  // Each agent file is listed by exactly one plugin: a second listing runs it under that plugin's
  // name, which a hook keyed on the first plugin's name does not cover.
  const listedAgents = new Map<string, string>();
  for (const plugin of manifest.plugins) {
    for (const entry of plugin.agents ?? []) {
      const relativePath = normalize(entry);
      const first = listedAgents.get(relativePath);
      if (first !== undefined && first !== plugin.name) {
        problems.push(
          `'${relativePath}' is listed as an agent by both '${first}' and '${plugin.name}'`
        );
      }
      listedAgents.set(relativePath, first ?? plugin.name);
      const file = join(root, relativePath);
      if (!existsSync(file)) {
        problems.push(`plugin '${plugin.name}' lists agent '${entry}', which does not exist`);
        continue;
      }
      const text = readFileSync(file, "utf8");
      problems.push(...brokenValueProblems({ relativePath, text }));
      const name = frontmatterName(text);
      const expected = basename(relativePath, ".md");
      if (name !== expected) {
        problems.push(`'${relativePath}' has name '${name ?? "(none)"}', expected '${expected}'`);
      }
    }
    for (const command of hookCommands(plugin.hooks)) {
      for (const match of command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/g)) {
        const relativePath = match[1] ?? "";
        if (!existsSync(join(root, relativePath))) {
          problems.push(
            `plugin '${plugin.name}' has a hook naming '${relativePath}', which does not exist`
          );
        }
      }
    }
  }

  for (const folder of folders) {
    const agentsDir = join(skillsRoot, folder, "agents");
    if (!existsSync(agentsDir)) continue;
    for (const file of readdirSync(agentsDir).filter((name) => name.endsWith(".md"))) {
      const relativePath = join(SKILLS_DIR, folder, "agents", file);
      if (!listedAgents.has(relativePath)) {
        problems.push(
          `'${relativePath}' is not listed as an agent by any plugin in ${MARKETPLACE}`
        );
      }
    }
  }

  return problems;
}

/** Every `command` string anywhere in a plugin entry's inline `hooks` object. */
export function hookCommands(hooks: unknown): string[] {
  if (Array.isArray(hooks)) return hooks.flatMap(hookCommands);
  if (typeof hooks !== "object" || hooks === null) return [];
  return Object.entries(hooks).flatMap(([key, value]) =>
    key === "command" && typeof value === "string" ? [value] : hookCommands(value)
  );
}

function main(): void {
  const root = process.argv[2] ?? ".";
  const problems = checkMarketplace(root);
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`\n${problems.length} marketplace problem(s)`);
    process.exit(1);
  }
  console.log(`${MARKETPLACE} and ${SKILLS_DIR}/ agree.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
