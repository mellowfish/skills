import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAreas } from "./assemble.ts";
import { ARMED, PROBE } from "./fence.ts";
import { STAGE_FIXED, readManifest, resolveRun, stageStates, writeManifest } from "./manifest.ts";
import { type Deps, Refusal } from "./types.ts";
import { clockTime } from "./util.ts";

const STAGE_RE = new RegExp(
  `^(?:${STAGE_FIXED.join("|")}|review:[A-Za-z0-9-]+|sweep:[A-Za-z0-9-]+)$`
);

function appendStage({
  deps,
  run,
  stage,
  state,
  note,
}: {
  deps: Deps;
  run: string;
  stage: string;
  state: string;
  note: string;
}): void {
  const manifest = readManifest(run);
  const text = note.replace(/\s+/g, " ").trim();
  manifest.stages.push(`${stage}: ${state} ${clockTime(deps.now())}${text ? ` — ${text}` : ""}`);
  writeManifest({ runDir: run, manifest });
}

export function logStage({
  deps,
  runArg,
  args,
}: {
  deps: Deps;
  runArg: string | undefined;
  args: string[];
}): void {
  const [stage, state, ...note] = args;
  if (!stage || !state) throw new Refusal("usage: log <run> <stage> done|failed <note>");
  if (!STAGE_RE.test(stage)) {
    throw new Refusal(
      `unknown stage '${stage}' — one of ${STAGE_FIXED.join(", ")}, review:<area>, sweep:<batch>`
    );
  }
  if (stage === "fence") throw new Refusal("the fence stage is logged by check-fence, not by hand");
  if (state !== "done" && state !== "failed")
    throw new Refusal(`state must be done or failed, not '${state}'`);
  const run = resolveRun({ cwd: deps.cwd, run: runArg });
  appendStage({ deps, run, stage, state, note: note.join(" ") });
  deps.out(`logged ${stage}: ${state}`);
}

/**
 * Confirms the plugin's write-fence hook fired for this run: the main session writes the probe
 * file, and the hook, seeing it, writes the marker beside it. No marker means no fence, so no
 * agent may be spawned.
 */
export function checkFence({ deps, runArg }: { deps: Deps; runArg: string | undefined }): void {
  const run = resolveRun({ cwd: deps.cwd, run: runArg });
  readManifest(run);
  if (existsSync(join(run, ARMED))) {
    appendStage({ deps, run, stage: "fence", state: "done", note: "hook fired" });
    deps.out("fence armed");
    return;
  }
  const probed = existsSync(join(run, PROBE));
  const note = probed ? "probe written, hook did not fire" : "no probe written";
  appendStage({ deps, run, stage: "fence", state: "failed", note });
  throw new Refusal(
    probed
      ? `the write-fence hook did not fire for ${PROBE} — the plugin's hook is not active, so the agents would run unfenced. Spawn none.`
      : `${join(run, PROBE)} does not exist — write it with the Write tool (any content), then run check-fence again`
  );
}

/** True once a stage's last logged line is `done`. */
export function stageDone({ run, stage }: { run: string; stage: string }): boolean {
  return stageStates(readManifest(run).stages).get(stage)?.state === "done";
}

export function status({ deps, runArg }: { deps: Deps; runArg: string | undefined }): void {
  const run = resolveRun({ cwd: deps.cwd, run: runArg });
  const states = stageStates(readManifest(run).stages);
  const notDone = (stage: string) => states.get(stage)?.state !== "done";
  const failures: string[] = [];
  const noteFailure = (stage: string) => {
    const stageState = states.get(stage);
    if (stageState?.state === "failed")
      failures.push(
        `last attempt at ${stage} failed${stageState.note ? ` — ${stageState.note}` : ""}`
      );
  };

  const finish = (stages: string[]) => {
    for (const stage of stages) noteFailure(stage);
    for (const failure of failures) deps.out(failure);
    deps.out(`next: ${stages.join(" ")}`);
  };

  for (const stage of ["prepare", "fence", "context", "fetch", "assemble"]) {
    if (notDone(stage)) return finish([stage]);
  }

  const areasFile = join(run, "areas.md");
  if (!existsSync(areasFile))
    throw new Refusal("areas.md is missing — the context stage should have written it");
  const reviews = parseAreas(readFileSync(areasFile, "utf8")).areas.map(
    (area) => `review:${area.name}`
  );
  const pendingReviews = reviews.filter(notDone);
  if (pendingReviews.length) return finish(pendingReviews);

  if (notDone("merge")) return finish(["merge"]);

  const planFile = join(run, "sweep", "plan.md");
  if (!existsSync(planFile))
    throw new Refusal("sweep/plan.md is missing — the merge stage should have written it");
  const batches = readFileSync(planFile, "utf8")
    .split("\n")
    .map((line) => /^## (.+?)\s*$/.exec(line)?.[1])
    .filter((batch): batch is string => !!batch)
    .map((batch) => `sweep:${batch}`);
  const pendingSweeps = batches.filter(notDone);
  if (pendingSweeps.length) return finish(pendingSweeps);

  if (notDone("fold")) return finish(["fold"]);
  deps.out("done");
}
