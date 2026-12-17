/**
 * Entry point for `sessions`. All orchestration lives in lib/cli.ts (testable, no process.exit);
 * this file is just the CLI shell. Run through the `sessions` launcher beside it.
 */
import { run } from "./lib/cli.ts";

process.exit(await run(process.argv.slice(2)));
