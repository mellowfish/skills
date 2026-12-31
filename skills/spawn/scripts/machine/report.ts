import { type Result, ok, safeTry } from "../shared/result.ts";
import { type Context } from "./context.ts";
import { type Refusal } from "./refusal.ts";
import { type NewSession, hasSession } from "./tmux.ts";

type Say = { context: Pick<Context, "io">; text: string };

export const info = ({ context, text }: Say) => context.io.out(`=> ${text}\n`);
export const skip = ({ context, text }: Say) => context.io.err(`SKIP ${text}\n`);
export const sub = ({ context, text }: Say) => context.io.out(`     ${text}\n`);

export type Outcome = "done" | "left" | "skipped" | "failed";

export interface VerbInfo {
  past: string;
  /** Whether a skipped session makes the exit status 1. */
  skipFails: boolean;
}

export const PASSES = {
  start: { past: "started", skipFails: false },
  resume: { past: "resumed", skipFails: false },
  stop: { past: "stopped", skipFails: true },
  restart: { past: "restarted", skipFails: true },
} satisfies Record<string, VerbInfo>;

/** One session's turn in a pass; whatever can refuse the whole pass is checked before. */
export interface Planned {
  /** The tmux name, or the worktree's path when none can be derived. */
  session: string;
  dir?: string;
  run(): Result<Outcome, Refusal>;
}

/** `(a, b)`, leaving out whatever is empty. */
export const paren = (...parts: (string | false | undefined)[]) => {
  const kept = parts.filter(Boolean);
  return kept.length ? ` (${kept.join(", ")})` : "";
};

interface Headline extends Say {
  details?: string[];
}

function headline({ context, text, details = [] }: Headline) {
  info({ context, text });
  for (const text of details) sub({ context, text });
}

export function done(line: Headline): Outcome {
  headline(line);
  return "done";
}

/** Looked at, and needs nothing. */
export function left(line: Headline): Outcome {
  headline(line);
  return "left";
}

export function skipped({
  context,
  session,
  reason,
  details = [],
}: {
  context: Pick<Context, "io">;
  session: string;
  reason: string;
  details?: string[];
}): Outcome {
  skip({ context, text: `${session} — ${reason}` });
  for (const text of details) context.io.err(`     ${text}\n`);
  return "skipped";
}

export function failed({
  context,
  session,
  what,
  retry,
}: {
  context: Pick<Context, "io">;
  session: string;
  what: string;
  retry: string;
}): Outcome {
  context.io.out(`FAILED ${session} — ${what}\n`);
  sub({ context, text: `retry: ${retry}` });
  return "failed";
}

export interface Launch extends NewSession {
  /** The command that tries again. */
  retry: string;
}

/** Blocks without a shell: the verbs are synchronous throughout. */
export function pause(milliseconds: number) {
  if (milliseconds > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

/** `tmux new-session` succeeds even when the command exits at once, so this looks again. */
export function checkLaunches(context: Context): string[] {
  const { exec, config, io, launched } = context;
  if (!launched.length) return [];
  pause(config.settleMs);
  const dead = launched.filter((launch) => !hasSession({ exec, name: launch.session }));
  context.launched = launched.filter((launch) => !dead.includes(launch));
  const seconds = Math.round(config.settleMs / 1000);
  for (const { session, retry, dir, argv } of dead) {
    io.out(`FAILED ${session} — ${config.harness.name} exited within ${seconds}s of launch\n`);
    sub({ context, text: `retry: ${retry}` });
    sub({ context, text: `see why: cd ${shQuote(dir)} && ${argvLine(argv)}` });
  }
  return dead.map((launch) => launch.session);
}

export function shQuote(text: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

export const argvLine = (argv: string[]) => argv.map(shQuote).join(" ");

/** Whether the exit status should be 0. */
export function runPass({
  context,
  verb,
  plans,
  dry,
}: {
  context: Context;
  verb: VerbInfo;
  plans: Planned[];
  dry: boolean;
}): Result<boolean, Refusal> {
  return safeTry<boolean, Refusal>(function* () {
    const outcomes: Outcome[] = [];
    for (const plan of plans) outcomes.push(yield* plan.run());
    const dead = dry ? 0 : checkLaunches(context).length;
    const count = outcomes.filter((outcome) => outcome === "done").length - dead;
    if (plans.length > 1)
      context.io.out(`--\n${count} of ${plans.length} ${dry ? "would be " : ""}${verb.past}\n`);
    const isBad = (outcome: Outcome) =>
      outcome === "failed" || (outcome === "skipped" && verb.skipFails);
    return ok(!dead && !outcomes.some(isBad));
  });
}
