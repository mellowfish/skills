import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Deps } from "../lib/types.ts";
import { clockTime } from "../lib/util.ts";
import { parseAreas } from "../run/areas.ts";
import { ARMED, PROBE } from "../run/fence.ts";
import {
  FIXED_STAGES,
  IS_FINISHED,
  type Manifest,
  STAGES_BEFORE_REVIEW,
  STAGE_STATES,
  type StageState,
  latestStates,
  openRun,
  writeManifest,
} from "../run/manifest.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

const STAGE = new RegExp(
  `^(?:${FIXED_STAGES.join("|")}|review:[A-Za-z0-9-]+|sweep:[A-Za-z0-9-]+)$`
);

interface StageLine {
  stage: string;
  state: StageState;
  note: string;
}

interface RunCommand {
  deps: Deps;
  runArg: string | undefined;
}

function appendStage({
  deps,
  run,
  manifest,
  line: { stage, state, note },
}: {
  deps: Deps;
  run: string;
  manifest: Manifest;
  line: StageLine;
}): void {
  const text = note.replace(/\s+/g, " ").trim();
  const line = `${stage}: ${state} ${clockTime(deps.now())}${text ? ` — ${text}` : ""}`;
  writeManifest({ run, manifest: { ...manifest, stages: [...manifest.stages, line] } });
}

function parseStageLine([stage, state, ...note]: string[]): Result<StageLine, Refusal> {
  if (!stage || !state) return refuse({ reason: "LOG_USAGE" });
  if (!STAGE.test(stage)) return refuse({ reason: "UNKNOWN_STAGE", stage, known: FIXED_STAGES });
  if (stage === "fence") return refuse({ reason: "FENCE_LOGGED_BY_HAND" });
  const knownState = STAGE_STATES.find((known) => known === state);
  if (!knownState) return refuse({ reason: "UNKNOWN_STATE", state });
  return ok({ stage, state: knownState, note: note.join(" ") });
}

export function logStage({
  deps,
  runArg,
  args,
}: RunCommand & { args: string[] }): Result<void, Refusal> {
  return parseStageLine(args).andThen((line) =>
    openRun({ cwd: deps.cwd, run: runArg }).map(({ run, manifest }) => {
      appendStage({ deps, run, manifest, line });
      deps.out(`logged ${line.stage}: ${line.state}`);
    })
  );
}

export function checkFence({ deps, runArg }: RunCommand): Result<void, Refusal> {
  return openRun({ cwd: deps.cwd, run: runArg }).andThen(
    ({ run, manifest }): Result<void, Refusal> => {
      const logFence = ({ state, note }: Omit<StageLine, "stage">) =>
        appendStage({ deps, run, manifest, line: { stage: "fence", state, note } });
      if (existsSync(join(run, ARMED))) {
        logFence({ state: "done", note: "hook fired" });
        deps.out("fence armed");
        return ok();
      }
      if (existsSync(join(run, PROBE))) {
        logFence({ state: "failed", note: "probe written, hook did not fire" });
        return refuse({ reason: "HOOK_DID_NOT_FIRE", probe: PROBE });
      }
      logFence({ state: "failed", note: "no probe written" });
      return refuse({ reason: "NO_PROBE", probe: join(run, PROBE) });
    }
  );
}

function reviewStages(run: string): Result<string[], Refusal> {
  const file = join(run, "areas.md");
  if (!existsSync(file)) return refuse({ reason: "AREAS_MISSING" });
  return ok(parseAreas(readFileSync(file, "utf8")).map((area) => `review:${area.name}`));
}

function sweepStages(run: string): Result<string[], Refusal> {
  const file = join(run, "sweep", "plan.md");
  if (!existsSync(file)) return refuse({ reason: "SWEEP_PLAN_MISSING" });
  const headings = readFileSync(file, "utf8").matchAll(/^## (.+?)\s*$/gm);
  return ok([...headings].map(([, batch = ""]) => `sweep:${batch}`));
}

function nextStages({
  run,
  isPending,
}: {
  run: string;
  isPending: (stage: string) => boolean;
}): Result<string[], Refusal> {
  return safeTry<string[], Refusal>(function* () {
    const early = STAGES_BEFORE_REVIEW.find(isPending);
    if (early) return ok([early]);
    const reviews = (yield* reviewStages(run)).filter(isPending);
    if (reviews.length) return ok(reviews);
    if (isPending("merge")) return ok(["merge"]);
    const sweeps = (yield* sweepStages(run)).filter(isPending);
    if (sweeps.length) return ok(sweeps);
    return ok(["fold"].filter(isPending));
  });
}

export function status({ deps, runArg }: RunCommand): Result<void, Refusal> {
  return openRun({ cwd: deps.cwd, run: runArg }).andThen(({ run, manifest }) => {
    const states = latestStates(manifest.stages);
    const isPending = (stage: string) => {
      const latest = states.get(stage);
      return !latest || !IS_FINISHED[latest.state];
    };
    return nextStages({ run, isPending }).map((stages) => {
      for (const stage of stages) {
        const latest = states.get(stage);
        if (latest?.state !== "failed") continue;
        deps.out(`last attempt at ${stage} failed${latest.note ? ` — ${latest.note}` : ""}`);
      }
      deps.out(stages.length ? `next: ${stages.join(" ")}` : "done");
    });
  });
}
