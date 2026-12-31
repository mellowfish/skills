#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARMED, type Denial, describeDenial, judge } from "./run/fence.ts";
import { fromThrowable } from "./shared/result.ts";

const ALLOW = 0;
const BLOCK = 2;

const parseJson = fromThrowable(
  (text: string): unknown => JSON.parse(text),
  (): Denial => ({ reason: "NOT_JSON" })
);

function block(message: string): number {
  process.stderr.write(`write fence: ${message}\n`);
  return BLOCK;
}

function main(): number {
  return parseJson(readFileSync(0, "utf8"))
    .andThen(judge)
    .match(
      ({ runToArm }) => {
        if (runToArm) {
          writeFileSync(join(runToArm, ARMED), `armed ${new Date().toISOString()}\n`);
        }
        return ALLOW;
      },
      (denial) => block(describeDenial(denial))
    );
}

// An uncaught error would exit 1, which Claude Code lets through.
try {
  process.exitCode = main();
} catch (error) {
  process.exitCode = block(error instanceof Error ? error.message : String(error));
}
