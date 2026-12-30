import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type Context } from "../machine/context.ts";
import { detach } from "../machine/detach.ts";
import { info, sub } from "../machine/report.ts";
import { tmuxWhy } from "../machine/tmux.ts";
import { type Clock } from "../reap/selfReap.ts";
import { type Watch, readWatch, writeWatch } from "./watchFile.ts";

/** Internal: the help leaves it out. */
export const WATCHER_VERB = "watcher";

/** How long past its end a watch may still be finishing before it counts as dead. */
const GRACE_MS = 60_000;
/** How long `list` goes on showing a finished watch. */
const SHOWN_MS = 24 * 60 * 60_000;

interface Watched {
  context: Context;
  clock: Clock;
}

const isOver = ({ watch, now }: { watch: Watch; now: number }) =>
  watch.done !== undefined || watch.error !== undefined || now > watch.until + GRACE_MS;

const minutesText = (milliseconds: number) =>
  milliseconds < 60_000
    ? `${Math.round(milliseconds / 1000)}s`
    : `${Math.round(milliseconds / 60_000)} min`;

/** Takes over what an earlier pass is still watching, whose watcher then sees this name and ends. */
function newWatch({ context: { config, launched }, clock }: Watched): Watch {
  const now = clock.now();
  const before = readWatch(config.watchFile);
  const stillWatched = before && !isOver({ watch: before, now }) ? before.launches : [];
  const isMine = (session: string) => launched.some((launch) => launch.session === session);
  return {
    watcher: `sessions-watcher-${now}`,
    startedAt: now,
    until: now + config.watchMs,
    launches: [...launched, ...stillWatched.filter((launch) => !isMine(launch.session))],
    relaunched: [],
    lost: [],
  };
}

/** Hand what this pass launched to a watcher of its own, so nobody waits at a silent prompt. */
export function startWatch({ context, clock }: Watched) {
  const { config, launched } = context;
  const { watchFile: file, watchMs, home } = config;
  if (!launched.length || watchMs <= 0) return;
  const watch = newWatch({ context, clock });
  mkdirSync(dirname(file), { recursive: true });
  writeWatch({ file, watch });
  const args = [WATCHER_VERB, watch.watcher];
  const result = detach({ context, name: watch.watcher, cwd: home, args });
  const time = minutesText(watchMs);
  if (result.code !== 0) {
    const why = tmuxWhy(result);
    writeWatch({ file, watch: { ...watch, error: `it did not start: ${why}` } });
    const advice = `look at \`sessions list\` in ${time}`;
    return info({ context, text: `no watch for late archives: ${why} — ${advice}` });
  }
  const promise = "any session hit is relaunched, with a notification";
  const text = `watching for late archives in the background for ${time}; ${promise}`;
  info({ context, text });
}

const namesOf = (items: { session: string }[]) => items.map(({ session }) => session).join(", ");

/** A finished watch in words, and whether it is worth interrupting somebody for. */
export function outcomeOf({ error, done, relaunched, lost }: Watch): {
  text: string;
  trouble: boolean;
} {
  const parts = [
    error !== undefined && `it stopped early: ${error}`,
    done && `${done.connected} of ${done.total} connected`,
    relaunched.length > 0 && `relaunched ${relaunched.join(", ")}`,
    lost.length > 0 && `lost ${namesOf(lost)}`,
  ];
  const unconnected = done?.not.length ?? 0;
  const trouble = error !== undefined || relaunched.length + lost.length + unconnected > 0;
  return { text: parts.filter(Boolean).join("; "), trouble };
}

function reportOngoing({ context, watch, now }: { context: Context; watch: Watch; now: number }) {
  const hit = watch.relaunched.length ? `; relaunched ${watch.relaunched.join(", ")}` : "";
  const remaining = minutesText(Math.max(0, watch.until - now));
  const text = `watching ${watch.launches.length} sessions for late archives, about ${remaining} left${hit}`;
  info({ context, text });
}

/** What `list` says of the last watch. */
export function reportWatch({ context, clock }: Watched) {
  const watch = readWatch(context.config.watchFile);
  if (!watch) return;
  const now = clock.now();
  const { done, error, until, lost } = watch;
  const endedAt = done?.at ?? until;
  if (now - endedAt > SHOWN_MS) return;
  if (!isOver({ watch, now })) return reportOngoing({ context, watch, now });
  const died = !done && error === undefined;
  const how = died ? "it stopped without finishing" : outcomeOf(watch).text;
  const at = new Date(endedAt).toTimeString().slice(0, 5);
  info({ context, text: `last watch for late archives, ended ${at}: ${how}` });
  for (const { session, why, retry } of lost)
    sub({ context, text: `${session}: ${why} — ${retry}` });
  for (const { session, remote } of done?.not ?? [])
    sub({ context, text: `${session}: ${remote} when it ended` });
}
