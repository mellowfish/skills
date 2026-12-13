import fs from "node:fs";
import path from "node:path";
import { parseAreas } from "./assemble.ts";
import { ARMED, PROBE } from "./fence.ts";
import { STAGE_FIXED, readManifest, resolveRun, stageStates, writeManifest } from "./manifest.ts";
import { type Deps, Refusal } from "./types.ts";
import { hhmm } from "./util.ts";

const STAGE_RE = new RegExp(
  `^(?:${STAGE_FIXED.join("|")}|review:[A-Za-z0-9-]+|sweep:[A-Za-z0-9-]+)$`
);

function appendStage(deps: Deps, run: string, stage: string, state: string, note: string): void {
  const m = readManifest(run);
  const text = note.replace(/\s+/g, " ").trim();
  m.stages.push(`${stage}: ${state} ${hhmm(deps.now())}${text ? ` — ${text}` : ""}`);
  writeManifest(run, m);
}

export function logStage(deps: Deps, runArg: string | undefined, args: string[]): void {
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
  const run = resolveRun(deps.cwd, runArg);
  appendStage(deps, run, stage, state, note.join(" "));
  deps.out(`logged ${stage}: ${state}`);
}

/**
 * Confirms the plugin's write-fence hook fired for this run: the main session writes the probe
 * file, and the hook, seeing it, writes the marker beside it. No marker means no fence, so no
 * agent may be spawned.
 */
export function checkFence(deps: Deps, runArg: string | undefined): void {
  const run = resolveRun(deps.cwd, runArg);
  readManifest(run);
  if (fs.existsSync(path.join(run, ARMED))) {
    appendStage(deps, run, "fence", "done", "hook fired");
    deps.out("fence armed");
    return;
  }
  const probed = fs.existsSync(path.join(run, PROBE));
  const note = probed ? "probe written, hook did not fire" : "no probe written";
  appendStage(deps, run, "fence", "failed", note);
  throw new Refusal(
    probed
      ? `the write-fence hook did not fire for ${PROBE} — the plugin's hook is not active, so the agents would run unfenced. Spawn none.`
      : `${path.join(run, PROBE)} does not exist — write it with the Write tool (any content), then run check-fence again`
  );
}

/** True once a stage's last logged line is `done`. */
export function stageDone(run: string, stage: string): boolean {
  return stageStates(readManifest(run).stages).get(stage)?.state === "done";
}

export function status(deps: Deps, runArg: string | undefined): void {
  const run = resolveRun(deps.cwd, runArg);
  const states = stageStates(readManifest(run).stages);
  const notDone = (s: string) => states.get(s)?.state !== "done";
  const failures: string[] = [];
  const noteFailure = (s: string) => {
    const st = states.get(s);
    if (st?.state === "failed")
      failures.push(`last attempt at ${s} failed${st.note ? ` — ${st.note}` : ""}`);
  };

  const finish = (stages: string[]) => {
    for (const s of stages) noteFailure(s);
    for (const f of failures) deps.out(f);
    deps.out(`next: ${stages.join(" ")}`);
  };

  for (const s of ["prepare", "fence", "context", "fetch", "assemble"]) {
    if (notDone(s)) return finish([s]);
  }

  const areasFile = path.join(run, "areas.md");
  if (!fs.existsSync(areasFile))
    throw new Refusal("areas.md is missing — the context stage should have written it");
  const reviews = parseAreas(fs.readFileSync(areasFile, "utf8")).areas.map(
    (a) => `review:${a.name}`
  );
  const pendingReviews = reviews.filter(notDone);
  if (pendingReviews.length) return finish(pendingReviews);

  if (notDone("merge")) return finish(["merge"]);

  const planFile = path.join(run, "sweep", "plan.md");
  if (!fs.existsSync(planFile))
    throw new Refusal("sweep/plan.md is missing — the merge stage should have written it");
  const batches = fs
    .readFileSync(planFile, "utf8")
    .split("\n")
    .map((l) => /^## (.+?)\s*$/.exec(l)?.[1])
    .filter((x): x is string => !!x)
    .map((b) => `sweep:${b}`);
  const pendingSweeps = batches.filter(notDone);
  if (pendingSweeps.length) return finish(pendingSweeps);

  if (notDone("fold")) return finish(["fold"]);
  deps.out("done");
}
