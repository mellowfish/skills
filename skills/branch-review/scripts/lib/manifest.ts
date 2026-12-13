import fs from "node:fs";
import path from "node:path";
import { Refusal } from "./types.ts";

export const STAGE_FIXED = ["prepare", "fence", "context", "fetch", "assemble", "merge", "fold"];

export interface Manifest {
  title: string;
  fields: Record<string, string>;
  excluded: string[];
  stages: string[];
}

export function renderManifest(m: Manifest): string {
  const lines = [`# ${m.title}`, ""];
  for (const [k, v] of Object.entries(m.fields)) lines.push(`- ${k}: ${v}`);
  lines.push("", "## Excluded", "");
  if (m.excluded.length === 0) lines.push("- (none)");
  for (const e of m.excluded) lines.push(`- ${e}`);
  lines.push("", "## Stages", "");
  for (const s of m.stages) lines.push(`- ${s}`);
  return lines.join("\n") + "\n";
}

export function parseManifest(text: string): Manifest {
  const m: Manifest = { title: "", fields: {}, excluded: [], stages: [] };
  let section = "head";
  for (const line of text.split("\n")) {
    if (line.startsWith("# ") && !m.title) {
      m.title = line.slice(2).trim();
    } else if (line.startsWith("## ")) {
      section = line.slice(3).trim();
    } else if (line.startsWith("- ")) {
      const body = line.slice(2);
      if (section === "head") {
        const i = body.indexOf(":");
        if (i > 0) m.fields[body.slice(0, i).trim()] = body.slice(i + 1).trim();
      } else if (section === "Excluded") {
        if (body !== "(none)") m.excluded.push(body);
      } else if (section === "Stages") {
        m.stages.push(body);
      }
    }
  }
  return m;
}

export function readManifest(runDir: string): Manifest {
  const file = path.join(runDir, "manifest.md");
  if (!fs.existsSync(file))
    throw new Refusal(`${runDir} has no manifest.md — is it a run directory?`);
  return parseManifest(fs.readFileSync(file, "utf8"));
}

export function writeManifest(runDir: string, m: Manifest): void {
  fs.writeFileSync(path.join(runDir, "manifest.md"), renderManifest(m));
}

/** A manifest field the stages after `prepare` rely on; a missing one means a damaged manifest. */
export function field(m: Manifest, name: string): string {
  const v = m.fields[name];
  if (v === undefined) throw new Refusal(`manifest.md has no '${name}' field`);
  return v;
}

/** Last line per stage wins. */
export function stageStates(stages: string[]): Map<string, { state: string; note: string }> {
  const out = new Map<string, { state: string; note: string }>();
  for (const line of stages) {
    const m = /^(\S+): (done|failed) (\d\d:\d\d)(?: — (.*))?$/.exec(line);
    if (m?.[1] && m[2]) out.set(m[1], { state: m[2], note: m[4] ?? "" });
  }
  return out;
}

export function resolveRun(cwd: string, run: string | undefined): string {
  if (!run) throw new Refusal("missing <run> argument");
  const abs = path.resolve(cwd, run);
  if (!fs.existsSync(abs)) throw new Refusal(`run directory not found: ${abs}`);
  return abs;
}
