#!/usr/bin/env node
import { run } from "./lib/cli.ts";
import { realDeps } from "./lib/types.ts";

process.exitCode = run({ argv: process.argv.slice(2), deps: realDeps() });
