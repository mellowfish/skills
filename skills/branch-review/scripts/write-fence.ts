#!/usr/bin/env node
// PreToolUse hook for Write and Edit, declared once by the plugin: fences the review's agents to
// the paths in `lib/fence.ts`, keyed on the hook input's `agent_type`, and lets every other caller
// through. Fails closed: anything it cannot judge exits 2 with a reason on stderr, since an
// uncaught error would exit 1, which Claude Code treats as non-blocking.
import fs from "node:fs";
import path from "node:path";
import { ARMED, judge } from "./lib/fence.ts";

function main(): number {
  let input: unknown;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("write fence: hook input is not parsable JSON\n");
    return 2;
  }
  const v = judge(input);
  if (v.kind === "deny") {
    process.stderr.write(`write fence: ${v.reason}\n`);
    return 2;
  }
  if (v.kind === "arm") {
    fs.writeFileSync(path.join(v.runDir, ARMED), `armed ${new Date().toISOString()}\n`);
  }
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write(`write fence: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 2;
}
