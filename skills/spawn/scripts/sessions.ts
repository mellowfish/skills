import { run } from "./commands/cli.ts";

// `sessions list | head` closes the pipe early, which must not turn a verb that worked into a failure.
for (const stream of [process.stdout, process.stderr])
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });

// Removed once read, or every session started from here would inherit it.
const cwdGone = process.env.SESSIONS_CWD_GONE === "1";
delete process.env.SESSIONS_CWD_GONE;

// Not process.exit, which would cut off output still being written to a pipe.
process.exitCode = await run({ argv: process.argv.slice(2), deps: { cwdGone } });
