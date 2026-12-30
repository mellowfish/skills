import { join } from "node:path";
import { shortSha } from "../lib/util.ts";
import { type Area } from "./areas.ts";

export interface ReviewFacts {
  run: string;
  repo: string;
  base: string;
  head: string;
  fields: Record<string, string>;
  calibration: string;
  doomed: string;
  settled: string;
  crossRepo: string;
}

function describePlanningDoc({ repo, fields }: ReviewFacts): string {
  const doc = fields["planning-doc"];
  return doc && doc !== "none"
    ? `\`${join(repo, doc)}\` (${fields["planning-doc-source"]})`
    : "none";
}

export function diffFile({ run, area }: { run: string; area: Area }): string {
  return join(run, "areas", `${area.name}.diff`);
}

export function renderPrompt({ area, facts }: { area: Area; facts: ReviewFacts }): string {
  const { run, repo, fields } = facts;
  const mode = fields.mode === "teammate-pr" ? `teammate PR #${fields.pr}` : "own";
  const calibrationSource =
    fields.calibration === "filed" ? "filed" : "derived by this review, not yet confirmed";
  return [
    `# Review area: ${area.name}`,
    "",
    `Run directory: ${run}`,
    `Write your findings to \`${join(run, "raw", `${area.name}.txt`)}\`, then return one line: \`wrote raw/${area.name}.txt — <N> findings\`, or \`failed: <reason>\`.`,
    "",
    "## This review",
    `- Repo: ${repo}`,
    `- Mode: ${mode}`,
    `- Branch: ${fields.branch}`,
    `- Base: ${shortSha(facts.base)} (${fields["base-ref"]}) · Head: ${shortSha(facts.head)}`,
    `- Diff: \`${diffFile({ run, area })}\``,
    `- Planning doc: ${describePlanningDoc(facts)}`,
    ...(area.steer ? [`- Steer: ${area.steer}`] : []),
    "",
    "## Your files",
    ...area.files.map((file) => `- ${file}`),
    "",
    `## Calibration — ${calibrationSource}`,
    facts.calibration,
    "",
    "## Doomed surfaces",
    facts.doomed,
    "",
    "## Settled decisions",
    facts.settled,
    "",
    "## Cross-repo facts",
    "Do not read any sibling repo's files directly. These facts, read at the named ref, are all you get; anything they do not answer is a question for the merge step.",
    "",
    facts.crossRepo,
    "",
  ].join("\n");
}
