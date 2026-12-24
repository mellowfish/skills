import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Refusal } from "./types.ts";

export const STAGE_FIXED = ["prepare", "fence", "context", "fetch", "assemble", "merge", "fold"];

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

export function parseManifest(text: string): Manifest {
  const manifest: Manifest = { title: "", fields: {}, excluded: [], stages: [] };
  let section = "head";
  for (const line of text.split("\n")) {
    if (line.startsWith("# ") && !manifest.title) {
      manifest.title = line.slice(2).trim();
    } else if (line.startsWith("## ")) {
      section = line.slice(3).trim();
    } else if (line.startsWith("- ")) {
      const body = line.slice(2);
      if (section === "head") {
        const index = body.indexOf(":");
        if (index > 0) manifest.fields[body.slice(0, index).trim()] = body.slice(index + 1).trim();
      } else if (section === "Excluded") {
        if (body !== "(none)") manifest.excluded.push(body);
      } else if (section === "Stages") {
        manifest.stages.push(body);
      }
    }
  }
  return manifest;
}

export function readManifest(runDir: string): Manifest {
  const file = join(runDir, "manifest.md");
  if (!existsSync(file)) throw new Refusal(`${runDir} has no manifest.md — is it a run directory?`);
  return parseManifest(readFileSync(file, "utf8"));
}

export function writeManifest({ runDir, manifest }: { runDir: string; manifest: Manifest }): void {
  writeFileSync(join(runDir, "manifest.md"), renderManifest(manifest));
}

/** A manifest field the stages after `prepare` rely on; a missing one means a damaged manifest. */
export function field({ manifest, name }: { manifest: Manifest; name: string }): string {
  const value = manifest.fields[name];
  if (value === undefined) throw new Refusal(`manifest.md has no '${name}' field`);
  return value;
}

/** Last line per stage wins. */
export function stageStates(stages: string[]): Map<string, { state: string; note: string }> {
  const out = new Map<string, { state: string; note: string }>();
  for (const line of stages) {
    const match = /^(\S+): (done|failed) (\d\d:\d\d)(?: — (.*))?$/.exec(line);
    if (match?.[1] && match[2]) out.set(match[1], { state: match[2], note: match[4] ?? "" });
  }
  return out;
}

export function resolveRun({ cwd, run }: { cwd: string; run: string | undefined }): string {
  if (!run) throw new Refusal("missing <run> argument");
  const absolutePath = resolve(cwd, run);
  if (!existsSync(absolutePath)) throw new Refusal(`run directory not found: ${absolutePath}`);
  return absolutePath;
}
