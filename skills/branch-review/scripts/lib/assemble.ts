import fs from "node:fs";
import path from "node:path";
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
  let cur: Area | null = null;
  for (const line of text.split("\n")) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h?.[1]) {
      cur = { name: h[1], files: [] };
      areas.push(cur);
      continue;
    }
    if (!cur) continue;
    const steer = /^Steer:\s*(.*)$/.exec(line);
    if (steer) cur.steer = (steer[1] ?? "").trim();
    const f = /^- (.+?)\s*$/.exec(line);
    if (f?.[1]) cur.files.push(f[1].replace(/^`(.*)`$/, "$1"));
  }
  if (areas.length === 0) problems.push("areas.md has no `## <area>` sections");
  return { areas, problems };
}

export function validateAreas(areas: Area[], changed: string[]): string[] {
  const problems: string[] = [];
  const owner = new Map<string, string>();
  const seen = new Set<string>();
  const changedSet = new Set(changed);
  for (const a of areas) {
    if (!/^[a-z0-9-]+$/.test(a.name)) problems.push(`area '${a.name}': slug must match [a-z0-9-]+`);
    if (seen.has(a.name)) problems.push(`area '${a.name}': listed more than once`);
    seen.add(a.name);
    if (a.files.length === 0) problems.push(`area '${a.name}': lists no files`);
    for (const f of a.files) {
      if (!changedSet.has(f)) problems.push(`area '${a.name}': '${f}' is not in changed-files.txt`);
      else if (owner.has(f) && owner.get(f) !== a.name)
        problems.push(`'${f}' is in two areas: '${owner.get(f)}' and '${a.name}'`);
      else if (owner.get(f) === a.name) problems.push(`area '${a.name}': '${f}' is listed twice`);
      else owner.set(f, a.name);
    }
  }
  for (const f of changed)
    if (!owner.has(f)) problems.push(`'${f}' is in no area, so it would never be reviewed`);
  return problems;
}

export function assemble(deps: Deps, runArg: string | undefined): void {
  const run = resolveRun(deps.cwd, runArg);
  const m = readManifest(run);
  if (stageStates(m.stages).get("fence")?.state !== "done")
    throw new Refusal("the fence stage is not done — run check-fence before any agent is spawned");
  const f = m.fields;
  const repo = field(m, "repo");
  const base = field(m, "base");
  const head = field(m, "head");
  const p = (...s: string[]) => path.join(run, ...s);

  const calibrationFile = p("context", "calibration.md");
  const repoCal = path.join(repo, ".ai", "review-calibration.md");
  const missing = [
    "context/doomed.md",
    "context/settled.md",
    "context/plan-notes.md",
    "areas.md",
    "context/cross-repo-requests.md",
    "changed-files.txt",
  ].filter((rel) => !fs.existsSync(p(rel)));
  if (!fs.existsSync(calibrationFile) && !fs.existsSync(repoCal)) {
    missing.push("context/calibration.md (and no .ai/review-calibration.md to copy)");
  }
  if (missing.length)
    throw new Refusal(`assemble needs these first:\n${missing.map((x) => `  - ${x}`).join("\n")}`);

  const requestsText = fs.readFileSync(p("context", "cross-repo-requests.md"), "utf8");
  const requests = parseRequests(requestsText);
  const absent = requests
    .map((r) => `${factsName(r.repo) ?? r.repo}.md`)
    .filter((f) => !fs.existsSync(p("context", "cross-repo", f)))
    .map((f) => `context/cross-repo/${f} (run fetch)`);
  if (absent.length)
    throw new Refusal(`assemble needs these first:\n${absent.map((x) => `  - ${x}`).join("\n")}`);

  const changed = fs.readFileSync(p("changed-files.txt"), "utf8").split("\n").filter(Boolean);
  const { areas, problems } = parseAreas(fs.readFileSync(p("areas.md"), "utf8"));
  problems.push(...validateAreas(areas, changed));
  if (problems.length)
    throw new Refusal(`areas.md is invalid:\n${problems.map((x) => `  - ${x}`).join("\n")}`);

  if (!fs.existsSync(calibrationFile)) fs.copyFileSync(repoCal, calibrationFile);
  const read = (rel: string[]) => fs.readFileSync(p(...rel), "utf8").trim();
  const calibration = read(["context", "calibration.md"]);
  const calLabel =
    f.calibration === "filed" ? "filed" : "derived by this review, not yet confirmed";
  const crossRepo =
    requests.length > 0
      ? requests
          .map((r) => read(["context", "cross-repo", `${factsName(r.repo) ?? r.repo}.md`]))
          .join("\n\n")
      : requestsText.trim();

  fs.mkdirSync(p("areas"), { recursive: true });
  fs.mkdirSync(p("prompts"), { recursive: true });
  // A re-assemble after areas.md changed (an area renamed or merged) must not leave the old
  // area's prompt and diff behind, where a later stage or a person could pick them up.
  const current = new Set(areas.map((a) => a.name));
  for (const [dir, ext] of [
    ["areas", ".diff"],
    ["prompts", ".md"],
  ] as const) {
    for (const f of fs.readdirSync(p(dir))) {
      if (f.endsWith(ext) && !current.has(f.slice(0, -ext.length))) fs.rmSync(p(dir, f));
    }
  }
  const mode = f.mode === "teammate-pr" ? `teammate PR #${f.pr}` : "own";
  const doc =
    f["planning-doc"] && f["planning-doc"] !== "none"
      ? `\`${path.join(repo, f["planning-doc"])}\` (${f["planning-doc-source"]})`
      : "none";

  for (const a of areas) {
    const diffFile = p("areas", `${a.name}.diff`);
    // Chunked so a huge area never overruns the argument limit; each chunk appends to the file.
    fs.writeFileSync(diffFile, "");
    for (let i = 0; i < a.files.length; i += DIFF_CHUNK) {
      const r = deps.exec(
        "git",
        [
          "--literal-pathspecs",
          "diff",
          "--no-color",
          "--no-ext-diff",
          "--no-renames",
          base,
          head,
          "--",
          ...a.files.slice(i, i + DIFF_CHUNK),
        ],
        { cwd: repo, outFile: diffFile, append: true }
      );
      if (r.code !== 0)
        throw new Refusal(
          `git diff for area '${a.name}' failed: ${r.stderr.trim() || `exit ${r.code}`}`
        );
    }

    const prompt = [
      `# Review area: ${a.name}`,
      "",
      `Run directory: ${run}`,
      `Write your findings to \`${path.join(run, "raw", `${a.name}.txt`)}\`, then return one line: \`wrote raw/${a.name}.txt — <N> findings\`, or \`failed: <reason>\`.`,
      "",
      "## This review",
      `- Repo: ${repo}`,
      `- Mode: ${mode}`,
      `- Branch: ${f.branch}`,
      `- Base: ${shortSha(base)} (${f["base-ref"]}) · Head: ${shortSha(head)}`,
      `- Diff: \`${diffFile}\``,
      `- Planning doc: ${doc}`,
      ...(a.steer ? [`- Steer: ${a.steer}`] : []),
      "",
      "## Your files",
      ...a.files.map((x) => `- ${x}`),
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
    fs.writeFileSync(p("prompts", `${a.name}.md`), prompt);
  }
  deps.out(`assembled ${areas.length} area(s): ${areas.map((a) => a.name).join(", ")}`);
}
