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
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { detach } from "./detach.ts";
import type { RemoteState } from "./harness/index.ts";
import { type Context, type Io, killCheck, killSession } from "./primary.ts";
import { Registry } from "./registry.ts";
import { type Launch, checkLaunches, info, launched, sub, tmuxWhy } from "./report.ts";
import type { Clock } from "./selfReap.ts";
import { hasSession, panePid } from "./tmux.ts";
import { type Watch, readWatch, writeWatch } from "./watchFile.ts";

/** The verb the watcher runs under. Internal: the help leaves it out. */
export const WATCHER_VERB = "watcher";

/** Between looks. Each look reads the registry and the transcripts, which takes seconds. */
const POLL_MS = 15_000;
/** How long past its end a watch may still be finishing before it counts as dead. */
const GRACE_MS = 60_000;
/** How long `list` goes on showing a finished watch. */
const SHOWN_MS = 24 * 60 * 60_000;

/** Hand the sessions this pass launched to a watcher, and say so. */
export function startWatch({ context, clock }: { context: Context; clock: Clock }) {
  const { config } = context;
  const mine = context.launched ?? [];
  if (!mine.length || config.watchMs <= 0) return;
  const now = clock.now();
  const before = readWatch(config.watchFile);
  // Still watched by an earlier pass, and not launched again by this one.
  const theirs =
    before && !over({ watch: before, now })
      ? before.launches.filter(
          (launch) => !mine.some((launched) => launched.session === launch.session)
        )
      : [];
  const watch: Watch = {
    watcher: `sessions-watcher-${now}`,
    startedAt: now,
    until: now + config.watchMs,
    launches: [...mine, ...theirs],
    relaunched: [],
    lost: [],
  };
  mkdirSync(dirname(config.watchFile), { recursive: true });
  writeWatch({ file: config.watchFile, watch });
  const result = detach({
    context,
    name: watch.watcher,
    cwd: config.home,
    args: [WATCHER_VERB, watch.watcher],
  });
  if (result.code !== 0) {
    writeWatch({
      file: config.watchFile,
      watch: { ...watch, error: `it did not start: ${tmuxWhy(result)}` },
    });
    info({
      context,
      text: `no watch for late archives: ${tmuxWhy(result)} — look at \`sessions list\` in ${minutesText(config.watchMs)}`,
    });
    return;
  }
  info({
    context,
    text: `watching for late archives in the background for ${minutesText(config.watchMs)}; any session hit is relaunched, with a notification`,
  });
}

const over = ({ watch, now }: { watch: Watch; now: number }) =>
  watch.done !== undefined || watch.error !== undefined || now > watch.until + GRACE_MS;

const minutesText = (milliseconds: number) =>
  milliseconds < 60_000
    ? `${Math.round(milliseconds / 1000)}s`
    : `${Math.round(milliseconds / 60_000)} min`;

/** The watcher itself. `fresh` reads the machine; `name` is the tmux session it runs in. */
export function watcher({
  name,
  file,
  fresh,
  clock,
}: {
  name: string;
  file: string;
  fresh: (io: Io) => Context;
  clock: Clock;
}): number {
  const watch = readWatch(file);
  if (!watch || watch.watcher !== name) return 0;
  const mine = () => readWatch(file)?.watcher === name;
  let context: Context | undefined;
  try {
    context = fresh({ out: () => {}, err: () => {} });
    if (!keepWatching({ context, watch, mine, clock })) return 0;
  } catch (error) {
    if (!mine()) return 0;
    watch.error = error instanceof Error ? error.message : String(error);
  }
  writeWatch({ file, watch });
  const said = outcome(watch);
  if (context && said.trouble) notify({ context, text: said.text });
  return said.trouble ? 1 : 0;
}

/** Watch until the time is up. False when a later watch took over, which leaves nothing to say. */
function keepWatching({
  context,
  watch,
  mine,
  clock,
}: {
  context: Context;
  watch: Watch;
  mine: () => boolean;
  clock: Clock;
}): boolean {
  const { exec, config, accounts } = context;
  for (;;) {
    clock.sleep(Math.max(0, Math.min(POLL_MS, watch.until - clock.now())));
    if (!mine()) return false;
    // The registry is a snapshot, and every launch since the last one has a new pid.
    const now: Context = {
      ...context,
      registry: Registry.load({ exec, config, accounts }),
      launched: [],
    };
    watch.launches = watch.launches.filter((launch) => hasSession({ exec, name: launch.session }));
    for (const launch of watch.launches) {
      if (
        watch.relaunched.includes(launch.session) ||
        remoteOf({ context: now, launch }) !== "archived"
      )
        continue;
      // Refused while it is busy: looked at again next time, and reported if it stays that way.
      if (killCheck({ context: now, session: launch.session, force: false }).kind !== "ok")
        continue;
      if (!mine()) return false;
      killSession({ context: now, session: launch.session });
      const result = exec.run({
        command: "tmux",
        args: ["new-session", "-d", "-s", launch.session, "-c", launch.dir, ...launch.argv],
      });
      if (result.code === 0) {
        watch.relaunched.push(launch.session);
        launched({ context: now, launch });
      } else
        watch.lost.push({ session: launch.session, why: tmuxWhy(result), retry: launch.retry });
    }
    if (now.launched?.length) {
      watch.until = clock.now() + config.watchMs;
      for (const session of checkLaunches(now)) {
        const launch = watch.launches.find((other) => other.session === session)!;
        watch.relaunched = watch.relaunched.filter((relaunched) => relaunched !== session);
        watch.lost.push({ session, why: "it exited at once", retry: launch.retry });
      }
    }
    watch.launches = watch.launches.filter(
      (launch) => !watch.lost.some((other) => other.session === launch.session)
    );
    if (!mine()) return false;
    if (clock.now() < watch.until) {
      writeWatch({ file: config.watchFile, watch });
      continue;
    }
    const states = watch.launches.map((launch) => ({
      session: launch.session,
      remote: remoteOf({ context: now, launch }),
    }));
    const not = states.filter((relaunched) => relaunched.remote !== "active");
    watch.done = {
      at: clock.now(),
      connected: states.length - not.length,
      total: states.length,
      not,
    };
    return true;
  }
}

const remoteOf = ({ context, launch }: { context: Context; launch: Launch }): RemoteState =>
  context.config.harness.remote({
    exec: context.exec,
    accounts: context.accounts,
    registry: context.registry,
    pid: panePid({ exec: context.exec, target: launch.session }),
    tmuxSession: launch.session,
  });

/** A finished watch in words, and whether it is worth interrupting somebody for. */
function outcome(watch: Watch): { text: string; trouble: boolean } {
  const parts = [
    watch.error !== undefined && `it stopped early: ${watch.error}`,
    watch.done && `${watch.done.connected} of ${watch.done.total} connected`,
    watch.relaunched.length > 0 && `relaunched ${watch.relaunched.join(", ")}`,
    watch.lost.length > 0 && `lost ${watch.lost.map((loss) => loss.session).join(", ")}`,
  ].filter(Boolean);
  const trouble =
    watch.error !== undefined ||
    watch.relaunched.length > 0 ||
    watch.lost.length > 0 ||
    (watch.done?.not.length ?? 0) > 0;
  return { text: parts.join("; "), trouble };
}

/** A desktop notification. Best effort: `list` shows the same thing. */
function notify({ context, text }: { context: Context; text: string }) {
  // The words go in as arguments, so nothing in them is read as script.
  context.exec.run({
    command: "osascript",
    args: [
      "-e",
      "on run argv",
      "-e",
      "display notification (item 1 of argv) with title (item 2 of argv)",
      "-e",
      "end run",
      text,
      "sessions: late archives",
    ],
  });
}

/** What `list` says of the last watch: how it is going, or how it ended, for a day. */
export function reportWatch({ context, clock }: { context: Context; clock: Clock }) {
  const watch = readWatch(context.config.watchFile);
  const now = clock.now();
  if (!watch || now - (watch.done?.at ?? watch.until) > SHOWN_MS) return;
  if (!over({ watch, now })) {
    const hit = watch.relaunched.length ? `; relaunched ${watch.relaunched.join(", ")}` : "";
    info({
      context,
      text: `watching ${watch.launches.length} sessions for late archives, about ${minutesText(Math.max(0, watch.until - now))} left${hit}`,
    });
    return;
  }
  const at = new Date(watch.done?.at ?? watch.until).toTimeString().slice(0, 5);
  const dead = !watch.done && watch.error === undefined;
  info({
    context,
    text: `last watch for late archives, ended ${at}: ${dead ? "it stopped without finishing" : outcome(watch).text}`,
  });
  for (const loss of watch.lost)
    sub({ context, text: `${loss.session}: ${loss.why} — ${loss.retry}` });
  for (const relaunched of watch.done?.not ?? [])
    sub({ context, text: `${relaunched.session}: ${relaunched.remote} when it ended` });
}
