/**
 * How every verb that acts on sessions reports them — `start`, `resume`, `stop`, `restart` and
 * `reap` — in one place, so the two kinds of session (primary `ps-<repo>`, worktree `wts-<label>`)
 * cannot drift into separate dialects.
 *
 * One session is one headline, `=> <outcome> <session> (<detail>)`, with five-space sub-lines only
 * for what the headline cannot carry. A refusal is `SKIP <session> — <reason>`; a launch that fails
 * is `FAILED <session> — <what>` plus a `retry:` sub-line, and the pass carries on.
 */
import type { Context } from "./primary.ts";
import { hasSession } from "./tmux.ts";

export const info = ({ context, text }: { context: Context; text: string }) =>
  context.io.out(`=> ${text}\n`);
export const skip = ({ context, text }: { context: Context; text: string }) =>
  context.io.err(`SKIP ${text}\n`);
export const sub = ({ context, text }: { context: Context; text: string }) =>
  context.io.out(`     ${text}\n`);

/** What became of one target of a pass. */
export type Outcome = "done" | "left" | "skipped" | "failed";

/** A verb's past participle (for the footer) and whether a refusal makes the exit status 1. */
export interface VerbInfo {
  past: string;
  skipFails: boolean;
}

export const VERBS: Record<"start" | "resume" | "stop" | "restart", VerbInfo> = {
  start: { past: "started", skipFails: false },
  resume: { past: "resumed", skipFails: false },
  stop: { past: "stopped", skipFails: true },
  restart: { past: "restarted", skipFails: true },
};

/** One session's turn in a pass. Everything that can be checked is checked before `run` is built. */
export interface Planned {
  /** The tmux name, or — when none can be derived — the worktree's path. */
  session: string;
  /** Where the checkout is, when known: the second key a pass is put in `list` order by. */
  dir?: string;
  run(): Outcome;
}

/** `(a, b)`, leaving out whatever is empty; nothing at all when nothing is left. */
export const paren = (...parts: (string | false | undefined)[]) => {
  const kept = parts.filter(Boolean);
  return kept.length ? ` (${kept.join(", ")})` : "";
};

/** A headline for a session that was acted on (or would be). */
export function done({
  context,
  text,
  details = [],
}: {
  context: Context;
  text: string;
  details?: string[];
}): Outcome {
  info({ context, text });
  for (const text of details) sub({ context, text });
  return "done";
}

/** A headline for a session that was looked at and needs nothing — not a failure, not a success. */
export function left({
  context,
  text,
  details = [],
}: {
  context: Context;
  text: string;
  details?: string[];
}): Outcome {
  info({ context, text });
  for (const text of details) sub({ context, text });
  return "left";
}

/** A refusal, with the command that clears it in the reason. Its sub-lines follow it to stderr. */
export function refused({
  context,
  session,
  reason,
  details = [],
}: {
  context: Context;
  session: string;
  reason: string;
  details?: string[];
}): Outcome {
  skip({ context, text: `${session} — ${reason}` });
  for (const text of details) context.io.err(`     ${text}\n`);
  return "skipped";
}

/** A launch that did not take. The pass goes on to the next session. */
export function failed({
  context,
  session,
  what,
  retry,
}: {
  context: Context;
  session: string;
  what: string;
  retry: string;
}): Outcome {
  context.io.out(`FAILED ${session} — ${what}\n`);
  sub({ context, text: `retry: ${retry}` });
  return "failed";
}

/** tmux's own words for why it refused, when it gave any. */
export const tmuxWhy = (result: { code: number; stderr: string }) =>
  result.stderr.trim() || `exit ${result.code}`;

/** The sub-line for a restart that puts a session on another account. */
export const moveNote = ({
  was,
  to,
  continueConversation,
}: {
  was: string;
  to: string;
  continueConversation: boolean;
}) =>
  `account ${was} -> ${to} — shows in that account's Remote Control${continueConversation ? "; --continue finds no conversation there" : ""}`;

/** A session this run launched, with what to tell the user if it does not stay up. */
export interface Launch {
  session: string;
  /** The command that tries again. */
  retry: string;
  /** Where it was launched and with what, so the user can run it by hand and see the harness's words. */
  dir: string;
  argv: string[];
}

/** Record a launch tmux accepted, for the survival check that closes the pass. */
export function launched({ context, launch }: { context: Context; launch: Launch }) {
  (context.launched ??= []).push(launch);
}

/** Block for `milliseconds` without a shell: the verbs are synchronous throughout. */
export function pause(milliseconds: number) {
  if (milliseconds > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

/**
 * Wait once for every launch recorded so far, then report each session that is already gone.
 * `tmux new-session` succeeds as soon as the command starts, so a session that exits at once — a
 * `--continue` with nothing to continue, a bad forwarded flag — used to read as resumed. One wait
 * per pass, not per launch, so `resume --all` costs the same few seconds as one resume.
 * Returns the sessions that died; the ones still up stay recorded, for `watch.ts`.
 */
export function checkLaunches(context: Context): string[] {
  const all = context.launched ?? [];
  if (!all.length) return [];
  pause(context.config.settleMs);
  const dead = all.filter((launch) => !hasSession({ exec: context.exec, name: launch.session }));
  context.launched = all.filter((launch) => !dead.includes(launch));
  for (const launch of dead) {
    context.io.out(
      `FAILED ${launch.session} — ${context.config.harness.name} exited within ${Math.round(context.config.settleMs / 1000)}s of launch\n`
    );
    sub({ context, text: `retry: ${launch.retry}` });
    sub({
      context,
      text: `see why: cd ${shQuote(launch.dir)} && ${launch.argv.map(shQuote).join(" ")}`,
    });
  }
  return dead.map((launch) => launch.session);
}

/** POSIX single-quoting, for showing a command line; the launch itself never goes through a shell. */
export function shQuote(text: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * Run a pass, in the order given, and close it with one footer when it had more than one target.
 * Returns whether the exit status should be 0.
 */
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
}): boolean {
  let ok = true;
  let count = 0;
  for (const plan of plans) {
    const out = plan.run();
    if (out === "done") count++;
    if (out === "failed" || (out === "skipped" && verb.skipFails)) ok = false;
  }
  const dead = dry ? [] : checkLaunches(context);
  if (dead.length) {
    ok = false;
    count -= dead.length;
  }
  if (plans.length > 1)
    context.io.out(
      `--\n${count} of ${plans.length} ${dry ? `would be ${verb.past}` : verb.past}\n`
    );
  return ok;
}
