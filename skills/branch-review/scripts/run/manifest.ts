import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

export const STAGES_BEFORE_REVIEW = ["prepare", "fence", "context", "fetch", "assemble"] as const;
export const FIXED_STAGES = [...STAGES_BEFORE_REVIEW, "merge", "fold"] as const;

export const STAGE_STATES = ["done", "failed"] as const;
export type StageState = (typeof STAGE_STATES)[number];
export const IS_FINISHED: Record<StageState, boolean> = { done: true, failed: false };

const STAGE_LINE = new RegExp(`^(\\S+): (${STAGE_STATES.join("|")}) \\d\\d:\\d\\d(?: — (.*))?$`);

export interface Manifest {
  title: string;
  fields: Record<string, string>;
  excluded: string[];
  stages: string[];
}

export function renderManifest(manifest: Manifest): string {
  const lines = [`# ${manifest.title}`, ""];
  for (const [name, value] of Object.entries(manifest.fields)) lines.push(`- ${name}: ${value}`);
  lines.push("", "## Excluded", "");
  if (manifest.excluded.length === 0) lines.push("- (none)");
  for (const excludedFile of manifest.excluded) lines.push(`- ${excludedFile}`);
  lines.push("", "## Stages", "");
  for (const stage of manifest.stages) lines.push(`- ${stage}`);
  return lines.join("\n") + "\n";
}

function readField(entry: string): Record<string, string> {
  const separator = entry.indexOf(":");
  if (separator <= 0) return {};
  return { [entry.slice(0, separator).trim()]: entry.slice(separator + 1).trim() };
}

export function parseManifest(text: string): Manifest {
  const manifest: Manifest = { title: "", fields: {}, excluded: [], stages: [] };
  let section = "head";
  for (const line of text.split("\n")) {
    if (line.startsWith("# ") && !manifest.title) manifest.title = line.slice(2).trim();
    else if (line.startsWith("## ")) section = line.slice(3).trim();
    if (!line.startsWith("- ")) continue;
    const entry = line.slice(2);
    if (section === "head") Object.assign(manifest.fields, readField(entry));
    if (section === "Excluded" && entry !== "(none)") manifest.excluded.push(entry);
    if (section === "Stages") manifest.stages.push(entry);
  }
  return manifest;
}

export function readManifest(run: string): Result<Manifest, Refusal> {
  const file = join(run, "manifest.md");
  if (!existsSync(file)) return refuse({ reason: "NO_MANIFEST", run });
  return ok(parseManifest(readFileSync(file, "utf8")));
}

export function writeManifest({ run, manifest }: { run: string; manifest: Manifest }): void {
  writeFileSync(join(run, "manifest.md"), renderManifest(manifest));
}

export function field({
  manifest,
  name,
}: {
  manifest: Manifest;
  name: string;
}): Result<string, Refusal> {
  const value = manifest.fields[name];
  return value === undefined ? refuse({ reason: "MANIFEST_FIELD_MISSING", name }) : ok(value);
}

export function latestStates(stages: string[]): Map<string, { state: StageState; note: string }> {
  const states = new Map<string, { state: StageState; note: string }>();
  for (const line of stages) {
    const [, stage, logged, note = ""] = STAGE_LINE.exec(line) ?? [];
    const state = STAGE_STATES.find((known) => known === logged);
    if (stage && state) states.set(stage, { state, note });
  }
  return states;
}

export function resolveRun({
  cwd,
  run,
}: {
  cwd: string;
  run: string | undefined;
}): Result<string, Refusal> {
  if (!run) return refuse({ reason: "NO_RUN_ARGUMENT" });
  const path = resolve(cwd, run);
  return existsSync(path) ? ok(path) : refuse({ reason: "RUN_NOT_FOUND", path });
}

export function openRun(options: {
  cwd: string;
  run: string | undefined;
}): Result<{ run: string; manifest: Manifest }, Refusal> {
  return resolveRun(options).andThen((run) =>
    readManifest(run).map((manifest) => ({ run, manifest }))
  );
}
