import { type ErrorIn, describerFor } from "../shared/errorTable.ts";
import { type Err, err } from "../shared/result.ts";

const bulleted = (items: string[]) => items.map((item) => `  - ${item}`).join("\n");

const MESSAGES = {
  UNKNOWN_SUBCOMMAND: ({ command }: { command: string }) => `unknown subcommand '${command}'`,
  UNKNOWN_ARGUMENT: ({ argument }: { argument: string }) => `unknown argument '${argument}'`,
  FLAG_NEEDS_VALUE: ({ flag }: { flag: string }) => `${flag} needs a value`,
  PR_NOT_A_NUMBER: ({ value }: { value: string }) => `--pr needs a PR number, not '${value}'`,

  GIT_FAILED: ({ args, detail }: { args: string[]; detail: string }) =>
    `git ${args.join(" ")} failed: ${detail}`,
  GH_FAILED: ({ call, detail }: { call: string; detail: string }) => `gh ${call} failed: ${detail}`,
  GH_NOT_JSON: ({ call }: { call: string }) => `gh ${call} returned something that is not JSON`,
  GH_FIELD_MISSING: ({ field }: { field: string }) => `gh returned no ${field}`,

  NO_RUN_ARGUMENT: () => "missing <run> argument",
  RUN_NOT_FOUND: ({ path }: { path: string }) => `run directory not found: ${path}`,
  NO_MANIFEST: ({ run }: { run: string }) => `${run} has no manifest.md — is it a run directory?`,
  MANIFEST_FIELD_MISSING: ({ name }: { name: string }) => `manifest.md has no '${name}' field`,

  NOT_A_REPOSITORY: () => "not inside a git repository",
  DETACHED_HEAD: () => "HEAD is detached — check out the branch to review",
  NOT_ON_REVIEW_BRANCH: ({
    pr,
    current,
    expected,
  }: {
    pr: number;
    current: string | undefined;
    expected: string;
  }) =>
    `teammate PR #${pr}: the current branch is ${current ? `'${current}'` : "detached"}, not '${expected}'. ` +
    `Never review onto their branch — create the local review branch first (TEAMMATE-PR.md, step 1).`,
  PR_HEAD_NOT_FETCHED: ({ pr, head }: { pr: number; head: string }) =>
    `PR head ${head} is not in this clone — run: git fetch origin pull/${pr}/head`,
  BASE_NOT_FOUND: ({ baseRef }: { baseRef: string }) =>
    `base ref '${baseRef}' does not resolve — pass --base <ref>`,
  BEHIND_BASE: ({ branch, baseRef, behind }: { branch: string; baseRef: string; behind: number }) =>
    `${branch} is ${behind} commit(s) behind ${baseRef} — rebase onto it first (git rebase ${baseRef}), then re-run prepare`,
  NOTHING_AHEAD: ({ baseRef }: { baseRef: string }) =>
    `no commits ahead of ${baseRef} — nothing to review`,
  ALL_EXCLUDED: ({ count }: { count: number }) =>
    `nothing to review: all ${count} changed file(s) are excluded (lockfiles, build output, generated)`,

  PHASED_PLAN: ({ plan, output }: { plan: string; output: string }) =>
    `${plan} is a phased plan — pass --output ${output.replace(/-code-review\.md$/, "-phase-N-code-review.md")} for the phase under review, or --output ${output} to review the plan whole`,
  NO_OUTPUT_NAME: () =>
    "no planning doc, no ticket id and no usable branch name — pass --output <repo-relative path> for the findings file",
  OUTPUT_OUTSIDE_REPO: ({ output }: { output: string }) =>
    `--output ${output} is outside the repo — pass a repo-relative path`,
  OUTPUT_HAS_DOT_SEGMENT: ({ output }: { output: string }) =>
    `--output ${output} has a . or .. segment — pass a plain repo-relative path`,
  OUTPUT_NOT_WRITABLE: ({ output }: { output: string }) =>
    `${output} is not a planning/…-code-review….md path — the merge stage can write only there. Pass an --output under a planning/ folder ending -code-review.md (or a -code-review-<suffix>.md).`,
  OUTPUT_EXISTS: ({ output }: { output: string }) =>
    `${output} already exists — a re-review is its own file. Pass --output with a -second-pass or -phase-N- name, or a slice suffix (<id>-<slice>-code-review.md) for a different slice of the same work.`,

  CALIBRATION_REF_NOT_FOUND: ({ ref }: { ref: string }) =>
    `--calibration-ref '${ref}' does not resolve — fetch it or name another ref`,
  NO_CALIBRATION_AT_REF: ({ ref }: { ref: string }) => `${ref} has no .ai/review-calibration.md`,

  BRIEF_NOT_FOUND: ({ path }: { path: string }) => `--brief ${path} does not exist`,
  BRIEF_EMPTY: ({ path }: { path: string }) => `--brief ${path} is empty`,
  LEADS_HEADING_UNCLEAR: ({ heading }: { heading: string }) =>
    `the brief's heading "${heading}" looks like a leads section — rename it to exactly "## Leads" so its leads stay out of the context agent's brief`,
  LEADS_NOT_LISTED: () =>
    "the brief's ## Leads section has no list items — write each lead as its own bullet or numbered item",

  LOG_USAGE: () => "usage: log <run> <stage> done|failed <note>",
  UNKNOWN_STAGE: ({ stage, known }: { stage: string; known: readonly string[] }) =>
    `unknown stage '${stage}' — one of ${known.join(", ")}, review:<area>, sweep:<batch>`,
  UNKNOWN_STATE: ({ state }: { state: string }) => `state must be done or failed, not '${state}'`,
  FENCE_LOGGED_BY_HAND: () => "the fence stage is logged by check-fence, not by hand",

  NO_PROBE: ({ probe }: { probe: string }) =>
    `${probe} does not exist — write it with the Write tool (any content), then run check-fence again`,
  HOOK_DID_NOT_FIRE: ({ probe }: { probe: string }) =>
    `the write-fence hook did not fire for ${probe} — the plugin's hook is not active, so the agents would run unfenced. Spawn none.`,
  FENCE_NOT_CHECKED: () =>
    "the fence stage is not done — run check-fence before any agent is spawned",

  REQUESTS_MISSING: ({ file }: { file: string }) =>
    `${file} is missing — the context stage writes it`,
  AREAS_MISSING: () => "areas.md is missing — the context stage should have written it",
  SWEEP_PLAN_MISSING: () => "sweep/plan.md is missing — the merge stage should have written it",
  INPUTS_MISSING: ({ files }: { files: string[] }) =>
    `assemble needs these first:\n${bulleted(files)}`,
  AREAS_INVALID: ({ problems }: { problems: string[] }) =>
    `areas.md is invalid:\n${bulleted(problems)}`,
  AREA_DIFF_FAILED: ({ area, detail }: { area: string; detail: string }) =>
    `git diff for area '${area}' failed: ${detail}`,
};

export type Refusal = ErrorIn<typeof MESSAGES>;

export const describeRefusal = describerFor(MESSAGES);

export function refuse(refusal: Refusal): Err<never, Refusal> {
  return err(refusal);
}
