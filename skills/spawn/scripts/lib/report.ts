/**
 * How every verb that acts on sessions reports them — `start`, `resume`, `stop`, `restart` and
 * `reap` — in one place, so the two kinds of session (primary `ps-<repo>`, worktree `wts-<label>`)
 * cannot drift into separate dialects.
 *
 * One session is one headline, `=> <outcome> <session> (<detail>)`, with five-space sub-lines only
 * for what the headline cannot carry. A refusal is `SKIP <session> — <reason>`; a launch that fails
 * is `FAILED <session> — <what>` plus a `retry:` sub-line, and the pass carries on.
 */
import type { Ctx } from "./primary.ts";
import { hasSession } from "./tmux.ts";

export const info = (ctx: Ctx, s: string) => ctx.io.out(`=> ${s}\n`);
export const skip = (ctx: Ctx, s: string) => ctx.io.err(`SKIP ${s}\n`);
export const sub = (ctx: Ctx, s: string) => ctx.io.out(`     ${s}\n`);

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
  sess: string;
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
export function done(ctx: Ctx, text: string, subs: string[] = []): Outcome {
  info(ctx, text);
  for (const s of subs) sub(ctx, s);
  return "done";
}

/** A headline for a session that was looked at and needs nothing — not a failure, not a success. */
export function left(ctx: Ctx, text: string, subs: string[] = []): Outcome {
  info(ctx, text);
  for (const s of subs) sub(ctx, s);
  return "left";
}

/** A refusal, with the command that clears it in the reason. Its sub-lines follow it to stderr. */
export function refused(ctx: Ctx, sess: string, reason: string, subs: string[] = []): Outcome {
  skip(ctx, `${sess} — ${reason}`);
  for (const s of subs) ctx.io.err(`     ${s}\n`);
  return "skipped";
}

/** A launch that did not take. The pass goes on to the next session. */
export function failed(ctx: Ctx, sess: string, what: string, retry: string): Outcome {
  ctx.io.out(`FAILED ${sess} — ${what}\n`);
  sub(ctx, `retry: ${retry}`);
  return "failed";
}

/** tmux's own words for why it refused, when it gave any. */
export const tmuxWhy = (r: { code: number; stderr: string }) => r.stderr.trim() || `exit ${r.code}`;

/** The sub-line for a restart that puts a session on another account. */
export const moveNote = (was: string, to: string, cont: boolean) =>
  `account ${was} -> ${to} — shows in that account's Remote Control${cont ? "; --continue finds no conversation there" : ""}`;

/** A session this run launched, with what to tell the user if it does not stay up. */
export interface Launch {
  sess: string;
  /** The command that tries again. */
  retry: string;
  /** Where it was launched and with what, so the user can run it by hand and see the harness's words. */
  dir: string;
  argv: string[];
}

/** Record a launch tmux accepted, for the survival check that closes the pass. */
export function launched(ctx: Ctx, l: Launch) {
  (ctx.launched ??= []).push(l);
}

/** Block for `ms` without a shell: the verbs are synchronous throughout. */
export function pause(ms: number) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Wait once for every launch recorded so far, then report each session that is already gone.
 * `tmux new-session` succeeds as soon as the command starts, so a session that exits at once — a
 * `--continue` with nothing to continue, a bad forwarded flag — used to read as resumed. One wait
 * per pass, not per launch, so `resume --all` costs the same few seconds as one resume.
 * Returns the sessions that died; the ones still up stay recorded, for `watch.ts`.
 */
export function checkLaunches(ctx: Ctx): string[] {
  const all = ctx.launched ?? [];
  if (!all.length) return [];
  pause(ctx.cfg.settleMs);
  const dead = all.filter((l) => !hasSession(ctx.exec, l.sess));
  ctx.launched = all.filter((l) => !dead.includes(l));
  for (const l of dead) {
    ctx.io.out(
      `FAILED ${l.sess} — ${ctx.cfg.harness.name} exited within ${Math.round(ctx.cfg.settleMs / 1000)}s of launch\n`
    );
    sub(ctx, `retry: ${l.retry}`);
    sub(ctx, `see why: cd ${shQuote(l.dir)} && ${l.argv.map(shQuote).join(" ")}`);
  }
  return dead.map((l) => l.sess);
}

/** POSIX single-quoting, for showing a command line; the launch itself never goes through a shell. */
export function shQuote(s: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Run a pass, in the order given, and close it with one footer when it had more than one target.
 * Returns whether the exit status should be 0.
 */
export function runPass(ctx: Ctx, verb: VerbInfo, plans: Planned[], o: { dry: boolean }): boolean {
  let ok = true;
  let n = 0;
  for (const p of plans) {
    const out = p.run();
    if (out === "done") n++;
    if (out === "failed" || (out === "skipped" && verb.skipFails)) ok = false;
  }
  const dead = o.dry ? [] : checkLaunches(ctx);
  if (dead.length) {
    ok = false;
    n -= dead.length;
  }
  if (plans.length > 1)
    ctx.io.out(`--\n${n} of ${plans.length} ${o.dry ? `would be ${verb.past}` : verb.past}\n`);
  return ok;
}
