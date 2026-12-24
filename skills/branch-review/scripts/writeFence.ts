#!/usr/bin/env node
// PreToolUse hook for Write and Edit, declared once by the plugin: fences the review's agents to
// the paths in `lib/fence.ts`, keyed on the hook input's `agent_type`, and lets every other caller
// through. Fails closed: anything it cannot judge exits 2 with a reason on stderr, since an
// uncaught error would exit 1, which Claude Code treats as non-blocking.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARMED, judge } from "./lib/fence.ts";

function main(): number {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("write fence: hook input is not parsable JSON\n");
    return 2;
  }
  const verdict = judge(input);
  if (verdict.kind === "deny") {
    process.stderr.write(`write fence: ${verdict.reason}\n`);
    return 2;
  }
  if (verdict.kind === "arm") {
    writeFileSync(join(verdict.runDir, ARMED), `armed ${new Date().toISOString()}\n`);
  }
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`write fence: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
