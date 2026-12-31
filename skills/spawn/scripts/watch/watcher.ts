import { type RemoteState } from "../harness/index.ts";
import { type Context, type Io } from "../machine/context.ts";
import { type Refusal, describeRefusal } from "../machine/refusal.ts";
import { Registry } from "../machine/registry.ts";
import { type Launch, checkLaunches } from "../machine/report.ts";
import { killCheck, killSession, launch } from "../machine/sessionProcess.ts";
import { hasSession, panePid, tmuxWhy } from "../machine/tmux.ts";
import { type Clock } from "../reap/selfReap.ts";
import { type Result, ok } from "../shared/result.ts";
import { outcomeOf } from "./watch.ts";
import { type Watch, readWatch, writeWatch } from "./watchFile.ts";

/** Each look reads the registry and the transcripts, which takes seconds. */
const POLL_MS = 15_000;

interface Watching {
  context: Context;
  watch: Watch;
  /** False once a later pass has put its own watcher in the file. */
  isMine: () => boolean;
  clock: Clock;
}

const remoteOf = ({
  context: { exec, accounts, config, registry },
  session,
}: {
  context: Context;
  session: string;
}): RemoteState => {
  const pid = panePid({ exec, target: session });
  return config.harness.remote({ exec, accounts, registry, pid, tmuxSession: session });
};

/** Once per session, and never while somebody is using it: a busy one is looked at again later. */
function relaunchIfArchived({
  context,
  watch,
  isMine,
  hit,
}: Watching & { hit: Launch }): Result<void, Refusal> {
  const { session, retry } = hit;
  if (watch.relaunched.includes(session) || remoteOf({ context, session }) !== "archived")
    return ok();
  const free = killCheck({ context, session, force: false }).unwrapOr(undefined);
  if (!free || !isMine()) return ok();
  return killSession({ context, session }).map(() => {
    const result = launch({ context, ...hit });
    if (result.code === 0) watch.relaunched.push(session);
    else watch.lost.push({ session, why: tmuxWhy(result), retry });
  });
}

function checkRelaunches({ context, watch, clock }: Watching) {
  if (!context.launched.length) return;
  watch.until = clock.now() + context.config.watchMs;
  const dead = checkLaunches(context);
  watch.relaunched = watch.relaunched.filter((session) => !dead.includes(session));
  for (const { session, retry } of watch.launches)
    if (dead.includes(session)) watch.lost.push({ session, why: "it exited at once", retry });
}

/** One look at every session; one that has gone was stopped or reaped, and is no failure. */
function look(watching: Watching): Result<void, Refusal> {
  const { context, watch } = watching;
  const { exec } = context;
  watch.launches = watch.launches.filter(({ session }) => hasSession({ exec, name: session }));
  for (const hit of watch.launches) {
    const relaunched = relaunchIfArchived({ ...watching, hit });
    if (relaunched.isErr()) return relaunched;
  }
  checkRelaunches(watching);
  const isLost = (session: string) => watch.lost.some((loss) => loss.session === session);
  watch.launches = watch.launches.filter(({ session }) => !isLost(session));
  return ok();
}

function finish({ context, watch, clock }: Watching) {
  const states = watch.launches.map(({ session }) => ({
    session,
    remote: remoteOf({ context, session }),
  }));
  const not = states.filter(({ remote }) => remote !== "active");
  const total = states.length;
  watch.done = { at: clock.now(), connected: total - not.length, total, not };
}

/** False when a later watch took over, which leaves nothing to say. */
function keepWatching({ context, ...watching }: Watching): Result<boolean, Refusal> {
  const { watch, isMine, clock } = watching;
  for (;;) {
    clock.sleep(Math.max(0, Math.min(POLL_MS, watch.until - clock.now())));
    if (!isMine()) return ok(false);
    // Every launch since the last look has a new pid, and the registry is a snapshot.
    const now = {
      ...watching,
      context: { ...context, registry: Registry.load(context), launched: [] },
    };
    const looked = look(now);
    if (looked.isErr()) return looked.map(() => true);
    if (!isMine()) return ok(false);
    if (clock.now() >= watch.until) {
      finish(now);
      return ok(true);
    }
    writeWatch({ file: context.config.watchFile, watch });
  }
}

/** Best effort: `list` shows the same. The words go in as arguments, so none is read as script. */
function notify({ context: { exec }, text }: { context: Context; text: string }) {
  const script = [
    "on run argv",
    "display notification (item 1 of argv) with title (item 2 of argv)",
    "end run",
  ];
  const args = [...script.flatMap((line) => ["-e", line]), text, "sessions: late archives"];
  exec.run({ command: "osascript", args });
}

/** The watcher itself, in the tmux session `name`. */
export function watcher({
  name,
  file,
  fresh,
  clock,
}: {
  name: string;
  file: string;
  fresh: (io: Io) => Result<Context, Refusal>;
  clock: Clock;
}): number {
  const watch = readWatch(file);
  if (watch?.watcher !== name) return 0;
  const isMine = () => readWatch(file)?.watcher === name;
  let context: Context | undefined;
  // Nobody is there to see it fail, so whatever goes wrong is left in the file for `list`.
  try {
    const finished = fresh({ out: () => {}, err: () => {} }).andThen((opened) => {
      context = opened;
      return keepWatching({ context: opened, watch, isMine, clock });
    });
    if (finished.isOk() && !finished.value) return 0;
    if (finished.isErr()) watch.error = describeRefusal(finished.error);
  } catch (error) {
    watch.error = error instanceof Error ? error.message : String(error);
  }
  if (watch.error !== undefined && !isMine()) return 0;
  writeWatch({ file, watch });
  const { trouble, text } = outcomeOf(watch);
  if (context && trouble) notify({ context, text });
  return trouble ? 1 : 0;
}
