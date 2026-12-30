import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type PendingReview } from "../lib/github.ts";
import { clockTime, runStamp, slugify } from "../lib/util.ts";
import { RUNS_DIR } from "../run/fence.ts";
import { renderManifest } from "../run/manifest.ts";
import { type ReviewPlan } from "./plan.ts";

const KEPT_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const SKILL_DIR = resolve(import.meta.dirname, "../..");

export interface Run {
  dir: string;
  fields: Record<string, string>;
}

function startTime(runName: string): Date | undefined {
  const stamp = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-/.exec(runName);
  if (!stamp) return undefined;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = stamp.slice(1).map(Number);
  const time = new Date(year, month - 1, day, hour, minute);
  const isRealDate = time.getMonth() === month - 1;
  return isRealDate ? time : undefined;
}

function pruneOldRuns({ runsDir, now }: { runsDir: string; now: Date }): number {
  const old = readdirSync(runsDir, { withFileTypes: true }).filter((entry) => {
    const started = entry.isDirectory() ? startTime(entry.name) : undefined;
    return started && now.getTime() - started.getTime() > KEPT_DAYS * MS_PER_DAY;
  });
  for (const entry of old) rmSync(join(runsDir, entry.name), { recursive: true, force: true });
  return old.length;
}

function openRunsDir(repo: string): string {
  const runsDir = join(repo, RUNS_DIR);
  mkdirSync(runsDir, { recursive: true });
  const ignoreFile = join(runsDir, ".gitignore");
  if (!existsSync(ignoreFile)) writeFileSync(ignoreFile, "*\n");
  return runsDir;
}

function unusedRunId({
  runsDir,
  branch,
  now,
}: {
  runsDir: string;
  branch: string;
  now: Date;
}): string {
  const baseId = `${runStamp(now)}-${slugify({ text: branch })}`;
  let runId = baseId;
  for (let index = 2; existsSync(join(runsDir, runId)); index++) runId = `${baseId}-${index}`;
  return runId;
}

function renderPending({ id, comments }: PendingReview): string {
  return [
    "# Pending review",
    "",
    `- review id: ${id}`,
    "",
    ...comments.flatMap(({ path, line, body }) => [`### ${path}:${line ?? "?"}`, "", body, ""]),
  ].join("\n");
}

function writeInputs({ dir, plan }: { dir: string; plan: ReviewPlan }): void {
  const context = join(dir, "context");
  const prior = join(context, "prior");
  mkdirSync(prior, { recursive: true });
  writeFileSync(join(dir, "changed-files.txt"), plan.included.join("\n") + "\n");
  if (plan.calibration !== null) writeFileSync(join(context, "calibration.md"), plan.calibration);
  for (const { name, content } of plan.prior) writeFileSync(join(prior, name), content);
  if (plan.brief?.context) writeFileSync(join(context, "brief.md"), plan.brief.context);
  // Outside `context/`, which the context agent reads.
  if (plan.brief?.leads) writeFileSync(join(dir, "leads.md"), plan.brief.leads);
  if (plan.pending) writeFileSync(join(prior, "pending-review.md"), renderPending(plan.pending));
}

function manifestFields({
  plan,
  pruned,
}: {
  plan: ReviewPlan;
  pruned: number;
}): Record<string, string> {
  const { target, planning, brief, pending } = plan;
  const drafts = pending ? `${pending.comments.length} drafts` : "none";
  return {
    repo: plan.repo,
    "skill-dir": SKILL_DIR,
    mode: target.mode,
    ...(target.mode === "teammate-pr" && { pr: String(target.pr) }),
    branch: target.branch,
    "base-ref": target.baseRef,
    base: target.base,
    head: target.head,
    ticket: plan.ticket ?? "none",
    "planning-doc": planning.path ?? "none",
    "planning-doc-source": planning.source,
    "findings-file": plan.output,
    "stamp-host": (target.mode === "own" && planning.path) || "findings-file",
    calibration: plan.calibration !== null ? "filed" : "missing",
    ...(plan.calibrationRef && { "calibration-ref": plan.calibrationRef }),
    brief: brief?.context ? "context/brief.md" : "none",
    leads: brief?.leads ? String(brief.leadCount) : "none",
    "changed-files": `${plan.included.length} (${plan.excluded.length} excluded)`,
    "prior-passes": String(plan.prior.length),
    ...(target.mode === "teammate-pr" && { "pending-review": drafts }),
    pruned: String(pruned),
  };
}

export function createRun({ plan, now }: { plan: ReviewPlan; now: Date }): Run {
  const runsDir = openRunsDir(plan.repo);
  const pruned = pruneOldRuns({ runsDir, now });
  const runId = unusedRunId({ runsDir, branch: plan.target.branch, now });
  const dir = join(runsDir, runId);
  writeInputs({ dir, plan });

  const fields = manifestFields({ plan, pruned });
  const manifest = {
    title: `branch-review run ${runId}`,
    fields,
    excluded: plan.excluded,
    stages: [`prepare: done ${clockTime(now)} — ${plan.included.length} files`],
  };
  writeFileSync(join(dir, "manifest.md"), renderManifest(manifest));
  return { dir, fields };
}
