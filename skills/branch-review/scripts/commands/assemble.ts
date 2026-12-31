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
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Deps, failureDetail } from "../lib/types.ts";
import { nonEmptyLines } from "../lib/util.ts";
import { type Area, parseAreas, validateAreas } from "../run/areas.ts";
import { type Manifest, field, latestStates, openRun } from "../run/manifest.ts";
import { type ReviewFacts, diffFile, renderPrompt } from "../run/prompt.ts";
import { type RepoRequest, factsFile, parseRequests } from "../run/requests.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

const FILES_PER_DIFF_CALL = 500;

const REQUIRED_INPUTS = [
  "context/doomed.md",
  "context/settled.md",
  "context/plan-notes.md",
  "areas.md",
  "context/cross-repo-requests.md",
  "changed-files.txt",
];
const CALIBRATION = "context/calibration.md";
const OUTPUTS_PER_AREA = [
  ["areas", ".diff"],
  ["prompts", ".md"],
] as const;

interface CrossRepoRequests {
  text: string;
  requests: RepoRequest[];
}

const read = (...segments: string[]) => readFileSync(join(...segments), "utf8");

const calibrationInRepo = (repo: string) => join(repo, ".ai", "review-calibration.md");

function refuseMissing(files: string[]): Result<void, Refusal> {
  return files.length ? refuse({ reason: "INPUTS_MISSING", files }) : ok();
}

function requireFenceDone(manifest: Manifest): Result<void, Refusal> {
  return latestStates(manifest.stages).get("fence")?.state === "done"
    ? ok()
    : refuse({ reason: "FENCE_NOT_CHECKED" });
}

function requireInputs({ run, repo }: { run: string; repo: string }): Result<void, Refusal> {
  const missing = REQUIRED_INPUTS.filter((file) => !existsSync(join(run, file)));
  const hasCalibration = [join(run, CALIBRATION), calibrationInRepo(repo)].some((file) =>
    existsSync(file)
  );
  return refuseMissing([
    ...missing,
    ...(hasCalibration ? [] : [`${CALIBRATION} (and no .ai/review-calibration.md to copy)`]),
  ]);
}

function readRequests(run: string): Result<CrossRepoRequests, Refusal> {
  const text = read(run, "context", "cross-repo-requests.md");
  const requests = parseRequests(text);
  const absent = requests
    .map((request) => `context/cross-repo/${factsFile(request)}`)
    .filter((file) => !existsSync(join(run, file)));
  return refuseMissing(absent.map((file) => `${file} (run fetch)`)).map(() => ({ text, requests }));
}

function readAreas(run: string): Result<Area[], Refusal> {
  const areas = parseAreas(read(run, "areas.md"));
  const problems = validateAreas({ areas, changed: nonEmptyLines(read(run, "changed-files.txt")) });
  return problems.length ? refuse({ reason: "AREAS_INVALID", problems }) : ok(areas);
}

function readCrossRepoFacts({ run, text, requests }: CrossRepoRequests & { run: string }): string {
  if (requests.length === 0) return text.trim();
  return requests
    .map((request) => read(run, "context", "cross-repo", factsFile(request)).trim())
    .join("\n\n");
}

function readInputs({
  run,
  manifest,
}: {
  run: string;
  manifest: Manifest;
}): Result<{ facts: ReviewFacts; areas: Area[] }, Refusal> {
  return safeTry<{ facts: ReviewFacts; areas: Area[] }, Refusal>(function* () {
    const repo = yield* field({ manifest, name: "repo" });
    const base = yield* field({ manifest, name: "base" });
    const head = yield* field({ manifest, name: "head" });
    yield* requireInputs({ run, repo });
    const crossRepoRequests = yield* readRequests(run);
    const areas = yield* readAreas(run);
    const calibrationFile = join(run, CALIBRATION);
    if (!existsSync(calibrationFile)) copyFileSync(calibrationInRepo(repo), calibrationFile);
    const facts: ReviewFacts = {
      run,
      repo,
      base,
      head,
      fields: manifest.fields,
      calibration: read(calibrationFile).trim(),
      doomed: read(run, "context", "doomed.md").trim(),
      settled: read(run, "context", "settled.md").trim(),
      crossRepo: readCrossRepoFacts({ run, ...crossRepoRequests }),
    };
    return ok({ facts, areas });
  });
}

function prepareOutputDirs({ run, areas }: { run: string; areas: Area[] }): void {
  const names = new Set(areas.map((area) => area.name));
  for (const [dir, extension] of OUTPUTS_PER_AREA) {
    mkdirSync(join(run, dir), { recursive: true });
    const stale = readdirSync(join(run, dir))
      .filter((file) => file.endsWith(extension))
      .filter((file) => !names.has(file.slice(0, -extension.length)));
    for (const file of stale) rmSync(join(run, dir, file));
  }
}

function writeDiff({
  deps,
  facts: { run, repo, base, head },
  area,
}: {
  deps: Deps;
  facts: ReviewFacts;
  area: Area;
}): Result<void, Refusal> {
  const outFile = diffFile({ run, area });
  const flags = ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-renames"];
  writeFileSync(outFile, "");
  // One call with every file could overrun the argument limit.
  for (let index = 0; index < area.files.length; index += FILES_PER_DIFF_CALL) {
    const files = area.files.slice(index, index + FILES_PER_DIFF_CALL);
    const args = [...flags, base, head, "--", ...files];
    const diff = deps.exec({ command: "git", args, cwd: repo, outFile, append: true });
    if (diff.code !== 0) {
      return refuse({ reason: "AREA_DIFF_FAILED", area: area.name, detail: failureDetail(diff) });
    }
  }
  return ok();
}

export function assemble({
  deps,
  runArg,
}: {
  deps: Deps;
  runArg: string | undefined;
}): Result<void, Refusal> {
  return safeTry<void, Refusal>(function* () {
    const { run, manifest } = yield* openRun({ cwd: deps.cwd, run: runArg });
    yield* requireFenceDone(manifest);
    const { facts, areas } = yield* readInputs({ run, manifest });

    prepareOutputDirs({ run, areas });
    for (const area of areas) {
      yield* writeDiff({ deps, facts, area });
      writeFileSync(join(run, "prompts", `${area.name}.md`), renderPrompt({ area, facts }));
    }
    deps.out(`assembled ${areas.length} area(s): ${areas.map((area) => area.name).join(", ")}`);
    return ok();
  });
}
