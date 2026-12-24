import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { field, readManifest, resolveRun, stageStates } from "./manifest.ts";
import { factsName, parseRequests } from "./requests.ts";
import { type Deps, Refusal } from "./types.ts";
import { shortSha } from "./util.ts";

const DIFF_CHUNK = 500;

export interface Area {
  name: string;
  steer?: string;
  files: string[];
}

export function parseAreas(text: string): { areas: Area[]; problems: string[] } {
  const areas: Area[] = [];
  const problems: string[] = [];
  let current: Area | null = null;
  for (const line of text.split("\n")) {
    const heading = /^## (.+?)\s*$/.exec(line);
    if (heading?.[1]) {
      current = { name: heading[1], files: [] };
      areas.push(current);
      continue;
    }
    if (!current) continue;
    const steer = /^Steer:\s*(.*)$/.exec(line);
    if (steer) current.steer = (steer[1] ?? "").trim();
    const listItem = /^- (.+?)\s*$/.exec(line);
    if (listItem?.[1]) current.files.push(listItem[1].replace(/^`(.*)`$/, "$1"));
  }
  if (areas.length === 0) problems.push("areas.md has no `## <area>` sections");
  return { areas, problems };
}

export function validateAreas({ areas, changed }: { areas: Area[]; changed: string[] }): string[] {
  const problems: string[] = [];
  const owner = new Map<string, string>();
  const seen = new Set<string>();
  const changedSet = new Set(changed);
  for (const area of areas) {
    if (!/^[a-z0-9-]+$/.test(area.name))
      problems.push(`area '${area.name}': slug must match [a-z0-9-]+`);
    if (seen.has(area.name)) problems.push(`area '${area.name}': listed more than once`);
    seen.add(area.name);
    if (area.files.length === 0) problems.push(`area '${area.name}': lists no files`);
    for (const file of area.files) {
      if (!changedSet.has(file))
        problems.push(`area '${area.name}': '${file}' is not in changed-files.txt`);
      else if (owner.has(file) && owner.get(file) !== area.name)
        problems.push(`'${file}' is in two areas: '${owner.get(file)}' and '${area.name}'`);
      else if (owner.get(file) === area.name)
        problems.push(`area '${area.name}': '${file}' is listed twice`);
      else owner.set(file, area.name);
    }
  }
  for (const file of changed)
    if (!owner.has(file)) problems.push(`'${file}' is in no area, so it would never be reviewed`);
  return problems;
}

export function assemble({ deps, runArg }: { deps: Deps; runArg: string | undefined }): void {
  const run = resolveRun({ cwd: deps.cwd, run: runArg });
  const manifest = readManifest(run);
  if (stageStates(manifest.stages).get("fence")?.state !== "done")
    throw new Refusal("the fence stage is not done — run check-fence before any agent is spawned");
  const fields = manifest.fields;
  const repo = field({ manifest, name: "repo" });
  const base = field({ manifest, name: "base" });
  const head = field({ manifest, name: "head" });
  const inRun = (...segments: string[]) => join(run, ...segments);

  const calibrationFile = inRun("context", "calibration.md");
  const repoCalibration = join(repo, ".ai", "review-calibration.md");
  const missing = [
    "context/doomed.md",
    "context/settled.md",
    "context/plan-notes.md",
    "areas.md",
    "context/cross-repo-requests.md",
    "changed-files.txt",
  ].filter((relativePath) => !existsSync(inRun(relativePath)));
  if (!existsSync(calibrationFile) && !existsSync(repoCalibration)) {
    missing.push("context/calibration.md (and no .ai/review-calibration.md to copy)");
  }
  if (missing.length)
    throw new Refusal(
      `assemble needs these first:\n${missing.map((missingFile) => `  - ${missingFile}`).join("\n")}`
    );

  const requestsText = readFileSync(inRun("context", "cross-repo-requests.md"), "utf8");
  const requests = parseRequests(requestsText);
  const absent = requests
    .map((request) => `${factsName(request.repo) ?? request.repo}.md`)
    .filter((file) => !existsSync(inRun("context", "cross-repo", file)))
    .map((file) => `context/cross-repo/${file} (run fetch)`);
  if (absent.length)
    throw new Refusal(
      `assemble needs these first:\n${absent.map((missingFile) => `  - ${missingFile}`).join("\n")}`
    );

  const changed = readFileSync(inRun("changed-files.txt"), "utf8").split("\n").filter(Boolean);
  const { areas, problems } = parseAreas(readFileSync(inRun("areas.md"), "utf8"));
  problems.push(...validateAreas({ areas, changed }));
  if (problems.length)
    throw new Refusal(
      `areas.md is invalid:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`
    );

  if (!existsSync(calibrationFile)) copyFileSync(repoCalibration, calibrationFile);
  const read = (segments: string[]) => readFileSync(inRun(...segments), "utf8").trim();
  const calibration = read(["context", "calibration.md"]);
  const calLabel =
    fields.calibration === "filed" ? "filed" : "derived by this review, not yet confirmed";
  const crossRepo =
    requests.length > 0
      ? requests
          .map((request) =>
            read(["context", "cross-repo", `${factsName(request.repo) ?? request.repo}.md`])
          )
          .join("\n\n")
      : requestsText.trim();

  mkdirSync(inRun("areas"), { recursive: true });
  mkdirSync(inRun("prompts"), { recursive: true });
  // A re-assemble after areas.md changed (an area renamed or merged) must not leave the old
  // area's prompt and diff behind, where a later stage or a person could pick them up.
  const current = new Set(areas.map((area) => area.name));
  for (const [dir, ext] of [
    ["areas", ".diff"],
    ["prompts", ".md"],
  ] as const) {
    for (const file of readdirSync(inRun(dir))) {
      if (file.endsWith(ext) && !current.has(file.slice(0, -ext.length))) rmSync(inRun(dir, file));
    }
  }
  const mode = fields.mode === "teammate-pr" ? `teammate PR #${fields.pr}` : "own";
  const doc =
    fields["planning-doc"] && fields["planning-doc"] !== "none"
      ? `\`${join(repo, fields["planning-doc"])}\` (${fields["planning-doc-source"]})`
      : "none";

  for (const area of areas) {
    const diffFile = inRun("areas", `${area.name}.diff`);
    // Chunked so a huge area never overruns the argument limit; each chunk appends to the file.
    writeFileSync(diffFile, "");
    for (let index = 0; index < area.files.length; index += DIFF_CHUNK) {
      const result = deps.exec({
        command: "git",
        args: [
          "--literal-pathspecs",
          "diff",
          "--no-color",
          "--no-ext-diff",
          "--no-renames",
          base,
          head,
          "--",
          ...area.files.slice(index, index + DIFF_CHUNK),
        ],
        cwd: repo,
        outFile: diffFile,
        append: true,
      });
      if (result.code !== 0)
        throw new Refusal(
          `git diff for area '${area.name}' failed: ${result.stderr.trim() || `exit ${result.code}`}`
        );
    }

    const prompt = [
      `# Review area: ${area.name}`,
      "",
      `Run directory: ${run}`,
      `Write your findings to \`${join(run, "raw", `${area.name}.txt`)}\`, then return one line: \`wrote raw/${area.name}.txt — <N> findings\`, or \`failed: <reason>\`.`,
      "",
      "## This review",
      `- Repo: ${repo}`,
      `- Mode: ${mode}`,
      `- Branch: ${fields.branch}`,
      `- Base: ${shortSha(base)} (${fields["base-ref"]}) · Head: ${shortSha(head)}`,
      `- Diff: \`${diffFile}\``,
      `- Planning doc: ${doc}`,
      ...(area.steer ? [`- Steer: ${area.steer}`] : []),
      "",
      "## Your files",
      ...area.files.map((file) => `- ${file}`),
      "",
      `## Calibration — ${calLabel}`,
      calibration,
      "",
      "## Doomed surfaces",
      read(["context", "doomed.md"]),
      "",
      "## Settled decisions",
      read(["context", "settled.md"]),
      "",
      "## Cross-repo facts",
      "Do not read any sibling repo's files directly. These facts, read at the named ref, are all you get; anything they do not answer is a question for the merge step.",
      "",
      crossRepo,
      "",
    ].join("\n");
    writeFileSync(inRun("prompts", `${area.name}.md`), prompt);
  }
  deps.out(`assembled ${areas.length} area(s): ${areas.map((area) => area.name).join(", ")}`);
}
