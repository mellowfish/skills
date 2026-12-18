/**
 * Entry point for `sessions`. All orchestration lives in lib/cli.ts (testable, no process.exit);
 * this file is just the CLI shell. Run through the `sessions` launcher beside it.
 */
import { run } from "./lib/cli.ts";

// A reader that stops early (`sessions list | head`) closes the pipe; without a listener that write
// error crashes the process and turns a verb that worked into a failure.
for (const stream of [process.stdout, process.stderr])
  stream.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EPIPE") throw e;
  });

// exitCode, not process.exit: exit would not wait for pending writes to a pipe, cutting off output.
process.exitCode = await run(process.argv.slice(2));
