#!/usr/bin/env -S tsx
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { Result, err, fromThrowable, ok } from "neverthrow";

const MARKETPLACE = join(".claude-plugin", "marketplace.json");
const SKILLS_DIR = "skills";

export interface PluginEntry {
  name: string;
  skills: string[];
  agents: string[];
  hooks: unknown;
}

export type MarketplaceError =
  | { reason: "UNREADABLE"; detail: string }
  | { reason: "NOT_JSON"; detail: string }
  | { reason: "MALFORMED"; detail: string };

interface Checkout {
  root: string;
  plugins: PluginEntry[];
}

const detailOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown));

const readText = fromThrowable(
  (file: string) => readFileSync(file, "utf8"),
  (thrown): MarketplaceError => ({ reason: "UNREADABLE", detail: detailOf(thrown) })
);

const parseJson = fromThrowable(
  (text: string): unknown => JSON.parse(text),
  (thrown): MarketplaceError => ({ reason: "NOT_JSON", detail: detailOf(thrown) })
);

const malformed = (detail: string) => err<never, MarketplaceError>({ reason: "MALFORMED", detail });

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isListOfStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function decodePlugin(value: unknown): Result<PluginEntry, MarketplaceError> {
  if (!isObject(value) || typeof value.name !== "string") {
    return malformed("every plugin needs a `name`");
  }
  const { name, skills = [], agents = [], hooks } = value;
  if (!isListOfStrings(skills)) return malformed(`plugin '${name}': \`skills\` is not a path list`);
  if (!isListOfStrings(agents)) return malformed(`plugin '${name}': \`agents\` is not a path list`);
  return ok({ name, skills, agents, hooks });
}

function decodePlugins(value: unknown): Result<PluginEntry[], MarketplaceError> {
  if (!isObject(value) || !Array.isArray(value.plugins))
    return malformed("it has no `plugins` list");
  return Result.combine(value.plugins.map(decodePlugin));
}

export function readPlugins(root: string): Result<PluginEntry[], MarketplaceError> {
  return readText(join(root, MARKETPLACE)).andThen(parseJson).andThen(decodePlugins);
}

function frontmatter(text: string): string {
  return /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
}

export function frontmatterName(text: string): string | undefined {
  return /^name:\s*(.+?)\s*$/m.exec(frontmatter(text))?.[1]?.replace(/^["']|["']$/g, "");
}

export function brokenValues(text: string): string[] {
  return [...frontmatter(text).matchAll(/^([\w-]+):[ \t]+(?!["'|>])(.*)$/gm)]
    .filter(([, , value = ""]) => /\s#|:\s/.test(value))
    .map(([, key = ""]) => key);
}

function brokenValueProblems({ file, text }: { file: string; text: string }): string[] {
  return brokenValues(text).map(
    (key) => `'${file}' has ' #' or ': ' in its unquoted '${key}', which YAML does not read whole`
  );
}

function nameProblems({
  file,
  text,
  expected,
}: {
  file: string;
  text: string;
  expected: string;
}): string[] {
  const name = frontmatterName(text);
  return name === expected
    ? []
    : [`'${file}' has name '${name ?? "(none)"}', expected '${expected}'`];
}

function listedSkillProblems({ root, plugins }: Checkout): string[] {
  return plugins.flatMap((plugin) =>
    plugin.skills
      .filter((entry) => !existsSync(join(root, entry, "SKILL.md")))
      .map((entry) => `plugin '${plugin.name}' lists '${entry}', which has no SKILL.md`)
  );
}

function skillFolders(root: string): string[] {
  const skillsRoot = join(root, SKILLS_DIR);
  if (!existsSync(skillsRoot)) return [];
  return readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function skillFileProblems({ root, folder }: { root: string; folder: string }): string[] {
  const file = join(SKILLS_DIR, folder, "SKILL.md");
  if (!existsSync(join(root, file))) return [`'${join(SKILLS_DIR, folder)}' has no SKILL.md`];
  const text = readFileSync(join(root, file), "utf8");
  return [
    ...brokenValueProblems({ file, text }),
    ...nameProblems({ file, text, expected: folder }),
  ];
}

function skillFolderProblems({ root, plugins }: Checkout): string[] {
  const listed = new Set(
    plugins.flatMap((plugin) => plugin.skills.map((entry) => normalize(entry)))
  );
  return skillFolders(root).flatMap((folder) => {
    const path = join(SKILLS_DIR, folder);
    const unlisted = listed.has(path)
      ? []
      : [`'${path}' is not listed by any plugin in ${MARKETPLACE}`];
    return [...unlisted, ...skillFileProblems({ root, folder })];
  });
}

// A second listing runs the agent under a plugin name that hooks keyed on the first don't cover.
function sharedAgentProblems({ plugins }: Checkout): string[] {
  const owners = new Map<string, string>();
  const problems: string[] = [];
  for (const plugin of plugins) {
    for (const file of plugin.agents.map((entry) => normalize(entry))) {
      const owner = owners.get(file) ?? plugin.name;
      owners.set(file, owner);
      if (owner !== plugin.name) {
        problems.push(`'${file}' is listed as an agent by both '${owner}' and '${plugin.name}'`);
      }
    }
  }
  return problems;
}

function agentFileProblems({ root, plugins }: Checkout): string[] {
  return plugins.flatMap((plugin) =>
    plugin.agents.flatMap((entry) => {
      const file = normalize(entry);
      if (!existsSync(join(root, file))) {
        return [`plugin '${plugin.name}' lists agent '${entry}', which does not exist`];
      }
      const text = readFileSync(join(root, file), "utf8");
      return [
        ...brokenValueProblems({ file, text }),
        ...nameProblems({ file, text, expected: basename(file, ".md") }),
      ];
    })
  );
}

function unlistedAgentProblems({ root, plugins }: Checkout): string[] {
  const listed = new Set(
    plugins.flatMap((plugin) => plugin.agents.map((entry) => normalize(entry)))
  );
  return skillFolders(root)
    .map((folder) => join(SKILLS_DIR, folder, "agents"))
    .filter((agentsDir) => existsSync(join(root, agentsDir)))
    .flatMap((agentsDir) =>
      readdirSync(join(root, agentsDir)).map((fileName) => join(agentsDir, fileName))
    )
    .filter((file) => file.endsWith(".md") && !listed.has(file))
    .map((file) => `'${file}' is not listed as an agent by any plugin in ${MARKETPLACE}`);
}

export function hookCommands(hooks: unknown): string[] {
  if (Array.isArray(hooks)) return hooks.flatMap(hookCommands);
  if (!isObject(hooks)) return [];
  return Object.entries(hooks).flatMap(([key, value]) =>
    key === "command" && typeof value === "string" ? [value] : hookCommands(value)
  );
}

function hookProblems({ root, plugins }: Checkout): string[] {
  return plugins.flatMap((plugin) =>
    hookCommands(plugin.hooks)
      .flatMap((command) => [...command.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+)/g)])
      .map(([, script = ""]) => script)
      .filter((script) => !existsSync(join(root, script)))
      .map(
        (script) => `plugin '${plugin.name}' has a hook naming '${script}', which does not exist`
      )
  );
}

export function checkMarketplace(root: string): Result<string[], MarketplaceError> {
  return readPlugins(root).map((plugins) =>
    [
      listedSkillProblems,
      skillFolderProblems,
      sharedAgentProblems,
      agentFileProblems,
      hookProblems,
      unlistedAgentProblems,
    ].flatMap((problemsIn) => problemsIn({ root, plugins }))
  );
}

function report(problems: string[]): number {
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`\n${problems.length} marketplace problem(s)`);
    return 1;
  }
  console.log(`${MARKETPLACE} and ${SKILLS_DIR}/ agree.`);
  return 0;
}

function describe({ reason, detail }: MarketplaceError): string {
  switch (reason) {
    case "UNREADABLE":
      return `cannot read ${MARKETPLACE}: ${detail}`;
    case "NOT_JSON":
      return `${MARKETPLACE} is not JSON: ${detail}`;
    case "MALFORMED":
      return `${MARKETPLACE} is malformed: ${detail}`;
  }
}

function main(): number {
  return checkMarketplace(process.argv[2] ?? ".").match(report, (error) => {
    console.error(describe(error));
    return 2;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
