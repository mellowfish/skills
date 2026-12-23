/**
 * The watch that closes a bulk `restart` or `resume`. A session can come back, connect, and then be
 * cut off by an archive nobody asked for, up to minutes after its launch; the process lives on
 * unreachable, and only another launch brings it back. So the pass waits out the time those
 * archives arrive in, relaunches each session one hits, once, and says how every session ended.
 *
 * A relaunch passes the same checks as any other kill, so a session somebody has started using is
 * left alone. A session that goes away meanwhile was stopped or reaped, and is nobody's failure.
 */
import type { RemoteState } from "./harness/index.ts";
import { type Ctx, killCheck, killSession } from "./primary.ts";
import { Registry } from "./registry.ts";
import { type Launch, checkLaunches, failed, info, launched, sub, tmuxWhy } from "./report.ts";
import type { Clock } from "./self-reap.ts";
import { hasSession, panePid } from "./tmux.ts";

/** Between looks. Each look reads the registry and the transcripts, which takes seconds. */
const POLL_MS = 15_000;

/** The states a session does not leave by itself. */
const CUT_OFF: RemoteState[] = ["archived", "archived?", "auth", "failed"];

/** Watch the sessions this pass launched. Returns whether every one still there is reachable. */
export function watchLaunches(ctx: Ctx, clock: Clock): boolean {
  const { watchMs } = ctx.cfg;
  let watching = ctx.launched ?? [];
  if (!watching.length || watchMs <= 0) return true;
  info(
    ctx,
    `watching remote access for ${Math.round(watchMs / 1000)}s, to relaunch any session that gets archived; interrupting this harms nothing`
  );
  const again = new Set<string>();
  let ok = true;
  let until = clock.now() + watchMs;
  let now = ctx;
  for (;;) {
    clock.sleep(Math.max(0, Math.min(POLL_MS, until - clock.now())));
    // The registry is a snapshot, and every launch since the last one has a new pid.
    now = { ...ctx, reg: Registry.load(ctx.exec, ctx.cfg, ctx.accts), launched: [] };
    watching = watching.filter((l) => hasSession(ctx.exec, l.sess));
    const hit = watching.filter((l) => !again.has(l.sess) && remoteOf(now, l) === "archived");
    for (const l of hit) {
      // Refused while it is busy: looked at again next time, and reported if it stays that way.
      if (killCheck(now, l.sess, false).kind !== "ok") continue;
      again.add(l.sess);
      if (!relaunch(now, l)) {
        ok = false;
        watching = watching.filter((w) => w !== l);
      }
    }
    if (now.launched?.length) {
      const dead = checkLaunches(now);
      if (dead.length) ok = false;
      watching = watching.filter((l) => !dead.includes(l.sess));
      until = clock.now() + watchMs;
    }
    if (clock.now() >= until) break;
  }
  return summarise(now, watching) && ok;
}

const remoteOf = (ctx: Ctx, l: Launch): RemoteState =>
  ctx.cfg.harness.remote(ctx.exec, ctx.accts, ctx.reg, panePid(ctx.exec, l.sess), l.sess);

function relaunch(ctx: Ctx, l: Launch): boolean {
  killSession(ctx, l.sess);
  const r = ctx.exec.run("tmux", ["new-session", "-d", "-s", l.sess, "-c", l.dir, ...l.argv]);
  if (r.code !== 0) {
    failed(ctx, l.sess, `killed, but it did not come back up: ${tmuxWhy(r)}`, l.retry);
    return false;
  }
  launched(ctx, l);
  info(ctx, `relaunched ${l.sess} (archived after its launch)`);
  return true;
}

/** One line for the sessions that stayed reachable, and one for each that did not. */
function summarise(ctx: Ctx, watched: Launch[]): boolean {
  const states = watched.map((l) => ({ l, remote: remoteOf(ctx, l) }));
  const up = states.filter((s) => s.remote === "active").length;
  info(ctx, `${up} of ${watched.length} connected at the end of the watch`);
  for (const s of states) if (s.remote !== "active") sub(ctx, `${s.l.sess}: ${s.remote}`);
  return !states.some((s) => CUT_OFF.includes(s.remote));
}
