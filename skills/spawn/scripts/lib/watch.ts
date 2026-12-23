/**
 * The watch that follows a bulk `restart` or `resume`. A session can come back, connect, and then be
 * cut off by an archive nobody asked for, up to minutes after its launch; the process lives on
 * unreachable, and only another launch brings it back. Nothing marks such a session beforehand, so
 * the time those archives arrive in has to be waited out.
 *
 * The person need not wait with it: the pass starts a WATCHER in a tmux session of its own and
 * returns. The watcher relaunches each session an archive hits, once, and leaves what it found in
 * the watch file, which `list` shows; it raises a notification only when there is something to say.
 *
 * There is one watch file, and the watcher it names is the only one that acts. A second pass takes
 * over the sessions still being watched and writes its own name there, and the older watcher sees
 * that and ends.
 *
 * A relaunch passes the same checks as any other kill, so a session somebody is using is left
 * alone. A session that goes away meanwhile was stopped or reaped, and is nobody's failure.
 */
import fs from "node:fs";
import path from "node:path";
import { detach } from "./detach.ts";
import type { RemoteState } from "./harness/index.ts";
import { type Ctx, type Io, killCheck, killSession } from "./primary.ts";
import { Registry } from "./registry.ts";
import { type Launch, checkLaunches, info, launched, sub, tmuxWhy } from "./report.ts";
import type { Clock } from "./self-reap.ts";
import { hasSession, panePid } from "./tmux.ts";
import { writeFileAtomic } from "./write-file.ts";

/** The verb the watcher runs under. Internal: the help leaves it out. */
export const WATCHER_VERB = "watcher";

/** Between looks. Each look reads the registry and the transcripts, which takes seconds. */
const POLL_MS = 15_000;
/** How long past its end a watch may still be finishing before it counts as dead. */
const GRACE_MS = 60_000;
/** How long `list` goes on showing a finished watch. */
const SHOWN_MS = 24 * 60 * 60_000;

interface Watch {
  /** The tmux session of the watcher this file belongs to. */
  watcher: string;
  startedAt: number;
  until: number;
  launches: Launch[];
  relaunched: string[];
  /** Relaunches that did not take, with the command that tries again. */
  lost: { sess: string; why: string; retry: string }[];
  /** Set once it is over. */
  done?: { at: number; connected: number; total: number; not: { sess: string; remote: string }[] };
  /** Why it ended early. */
  error?: string;
}

function read(file: string): Watch | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Watch;
  } catch {
    // Never written, or not ours to read: either way there is no watch to speak of.
    return undefined;
  }
}

const write = (file: string, w: Watch) => writeFileAtomic(file, `${JSON.stringify(w)}\n`);

/** Hand the sessions this pass launched to a watcher, and say so. */
export function startWatch(ctx: Ctx, clock: Clock) {
  const { cfg } = ctx;
  const mine = ctx.launched ?? [];
  if (!mine.length || cfg.watchMs <= 0) return;
  const now = clock.now();
  const before = read(cfg.watchFile);
  // Still watched by an earlier pass, and not launched again by this one.
  const theirs =
    before && !over(before, now)
      ? before.launches.filter((l) => !mine.some((m) => m.sess === l.sess))
      : [];
  const w: Watch = {
    watcher: `sessions-watcher-${now}`,
    startedAt: now,
    until: now + cfg.watchMs,
    launches: [...mine, ...theirs],
    relaunched: [],
    lost: [],
  };
  fs.mkdirSync(path.dirname(cfg.watchFile), { recursive: true });
  write(cfg.watchFile, w);
  const r = detach(ctx, w.watcher, cfg.home, [WATCHER_VERB, w.watcher]);
  if (r.code !== 0) {
    write(cfg.watchFile, { ...w, error: `it did not start: ${tmuxWhy(r)}` });
    info(
      ctx,
      `no watch for late archives: ${tmuxWhy(r)} — look at \`sessions list\` in ${mins(cfg.watchMs)}`
    );
    return;
  }
  info(
    ctx,
    `watching for late archives in the background for ${mins(cfg.watchMs)}; any session hit is relaunched, with a notification`
  );
}

const over = (w: Watch, now: number) =>
  w.done !== undefined || w.error !== undefined || now > w.until + GRACE_MS;

const mins = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`;

/** The watcher itself. `fresh` reads the machine; `name` is the tmux session it runs in. */
export function watcher(name: string, file: string, fresh: (io: Io) => Ctx, clock: Clock): number {
  const w = read(file);
  if (!w || w.watcher !== name) return 0;
  const mine = () => read(file)?.watcher === name;
  let ctx: Ctx | undefined;
  try {
    ctx = fresh({ out: () => {}, err: () => {} });
    if (!watch(ctx, w, mine, clock)) return 0;
  } catch (e) {
    if (!mine()) return 0;
    w.error = e instanceof Error ? e.message : String(e);
  }
  write(file, w);
  const said = outcome(w);
  if (ctx && said.trouble) notify(ctx, said.text);
  return said.trouble ? 1 : 0;
}

/** Watch until the time is up. False when a later watch took over, which leaves nothing to say. */
function watch(ctx: Ctx, w: Watch, mine: () => boolean, clock: Clock): boolean {
  const { exec, cfg, accts } = ctx;
  for (;;) {
    clock.sleep(Math.max(0, Math.min(POLL_MS, w.until - clock.now())));
    if (!mine()) return false;
    // The registry is a snapshot, and every launch since the last one has a new pid.
    const now: Ctx = { ...ctx, reg: Registry.load(exec, cfg, accts), launched: [] };
    w.launches = w.launches.filter((l) => hasSession(exec, l.sess));
    for (const l of w.launches) {
      if (w.relaunched.includes(l.sess) || remoteOf(now, l) !== "archived") continue;
      // Refused while it is busy: looked at again next time, and reported if it stays that way.
      if (killCheck(now, l.sess, false).kind !== "ok") continue;
      if (!mine()) return false;
      killSession(now, l.sess);
      const r = exec.run("tmux", ["new-session", "-d", "-s", l.sess, "-c", l.dir, ...l.argv]);
      if (r.code === 0) {
        w.relaunched.push(l.sess);
        launched(now, l);
      } else w.lost.push({ sess: l.sess, why: tmuxWhy(r), retry: l.retry });
    }
    if (now.launched?.length) {
      w.until = clock.now() + cfg.watchMs;
      for (const sess of checkLaunches(now)) {
        const l = w.launches.find((x) => x.sess === sess)!;
        w.relaunched = w.relaunched.filter((s) => s !== sess);
        w.lost.push({ sess, why: "it exited at once", retry: l.retry });
      }
    }
    w.launches = w.launches.filter((l) => !w.lost.some((x) => x.sess === l.sess));
    if (!mine()) return false;
    if (clock.now() < w.until) {
      write(cfg.watchFile, w);
      continue;
    }
    const states = w.launches.map((l) => ({ sess: l.sess, remote: remoteOf(now, l) }));
    const not = states.filter((s) => s.remote !== "active");
    w.done = {
      at: clock.now(),
      connected: states.length - not.length,
      total: states.length,
      not,
    };
    return true;
  }
}

const remoteOf = (ctx: Ctx, l: Launch): RemoteState =>
  ctx.cfg.harness.remote(ctx.exec, ctx.accts, ctx.reg, panePid(ctx.exec, l.sess), l.sess);

/** A finished watch in words, and whether it is worth interrupting somebody for. */
function outcome(w: Watch): { text: string; trouble: boolean } {
  const parts = [
    w.error !== undefined && `it stopped early: ${w.error}`,
    w.done && `${w.done.connected} of ${w.done.total} connected`,
    w.relaunched.length > 0 && `relaunched ${w.relaunched.join(", ")}`,
    w.lost.length > 0 && `lost ${w.lost.map((l) => l.sess).join(", ")}`,
  ].filter(Boolean);
  const trouble =
    w.error !== undefined ||
    w.relaunched.length > 0 ||
    w.lost.length > 0 ||
    (w.done?.not.length ?? 0) > 0;
  return { text: parts.join("; "), trouble };
}

/** A desktop notification. Best effort: `list` shows the same thing. */
function notify(ctx: Ctx, text: string) {
  // The words go in as arguments, so nothing in them is read as script.
  ctx.exec.run("osascript", [
    "-e",
    "on run argv",
    "-e",
    "display notification (item 1 of argv) with title (item 2 of argv)",
    "-e",
    "end run",
    text,
    "sessions: late archives",
  ]);
}

/** What `list` says of the last watch: how it is going, or how it ended, for a day. */
export function reportWatch(ctx: Ctx, clock: Clock) {
  const w = read(ctx.cfg.watchFile);
  const now = clock.now();
  if (!w || now - (w.done?.at ?? w.until) > SHOWN_MS) return;
  if (!over(w, now)) {
    const hit = w.relaunched.length ? `; relaunched ${w.relaunched.join(", ")}` : "";
    info(
      ctx,
      `watching ${w.launches.length} sessions for late archives, about ${mins(Math.max(0, w.until - now))} left${hit}`
    );
    return;
  }
  const at = new Date(w.done?.at ?? w.until).toTimeString().slice(0, 5);
  const dead = !w.done && w.error === undefined;
  info(
    ctx,
    `last watch for late archives, ended ${at}: ${dead ? "it stopped without finishing" : outcome(w).text}`
  );
  for (const l of w.lost) sub(ctx, `${l.sess}: ${l.why} — ${l.retry}`);
  for (const s of w.done?.not ?? []) sub(ctx, `${s.sess}: ${s.remote} when it ended`);
}
