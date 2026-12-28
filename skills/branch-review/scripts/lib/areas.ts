export interface Area {
  name: string;
  steer?: string;
  files: string[];
}

export function parseAreas(text: string): Area[] {
  const areas: Area[] = [];
  for (const line of text.split("\n")) {
    const name = /^## (.+?)\s*$/.exec(line)?.[1];
    if (name) {
      areas.push({ name, files: [] });
      continue;
    }
    const area = areas.at(-1);
    if (!area) continue;
    const steer = /^Steer:\s*(.*)$/.exec(line)?.[1];
    if (steer !== undefined) area.steer = steer.trim();
    const file = /^- (.+?)\s*$/.exec(line)?.[1];
    if (file) area.files.push(file.replace(/^`(.*)`$/, "$1"));
  }
  return areas;
}

function fileProblem({
  area,
  file,
  changed,
  owner,
}: {
  area: Area;
  file: string;
  changed: Set<string>;
  owner: string | undefined;
}): string | undefined {
  if (!changed.has(file)) return `area '${area.name}': '${file}' is not in changed-files.txt`;
  if (owner === undefined) return undefined;
  return owner === area.name
    ? `area '${area.name}': '${file}' is listed twice`
    : `'${file}' is in two areas: '${owner}' and '${area.name}'`;
}

export function validateAreas({ areas, changed }: { areas: Area[]; changed: string[] }): string[] {
  const problems = areas.length === 0 ? ["areas.md has no `## <area>` sections"] : [];
  const owners = new Map<string, string>();
  const names = new Set<string>();
  const changedSet = new Set(changed);
  for (const area of areas) {
    const { name, files } = area;
    if (!/^[a-z0-9-]+$/.test(name)) problems.push(`area '${name}': slug must match [a-z0-9-]+`);
    if (names.has(name)) problems.push(`area '${name}': listed more than once`);
    names.add(name);
    if (files.length === 0) problems.push(`area '${name}': lists no files`);
    for (const file of files) {
      const problem = fileProblem({ area, file, changed: changedSet, owner: owners.get(file) });
      if (problem) problems.push(problem);
      else owners.set(file, name);
    }
  }
  const unowned = changed.filter((file) => !owners.has(file));
  return [
    ...problems,
    ...unowned.map((file) => `'${file}' is in no area, so it would never be reviewed`),
  ];
}
