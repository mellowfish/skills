/** `watch.json`: the one watch there is, saved by the pass that starts it and by its watcher. */
import { readFileSync } from "node:fs";
import type { Launch } from "./report.ts";
import {
  hasShape,
  isListOf,
  isNumber,
  isOptional,
  isRecord,
  isString,
  versionOf,
} from "./shape.ts";
import { writeFileAtomic } from "./writeFile.ts";

const VERSION = 2;

export interface Watch {
  /** The tmux session of the watcher this file belongs to. Never renamed: see MAINTAINING.md. */
  watcher: string;
  startedAt: number;
  until: number;
  launches: Launch[];
  relaunched: string[];
  /** Relaunches that did not take, with the command that tries again. */
  lost: { session: string; why: string; retry: string }[];
  /** Set once it is over. */
  done?: {
    at: number;
    connected: number;
    total: number;
    not: { session: string; remote: string }[];
  };
  /** Why it ended early. */
  error?: string;
}

type Done = NonNullable<Watch["done"]>;

const sameInBoth = {
  watcher: isString,
  startedAt: isNumber,
  until: isNumber,
  relaunched: isListOf(isString),
  error: isOptional(isString),
};
const launchFields = { retry: isString, dir: isString, argv: isListOf(isString) };
const lossFields = { why: isString, retry: isString };
const doneFields = { at: isNumber, connected: isNumber, total: isNumber };

const isWatch = hasShape<Watch>({
  ...sameInBoth,
  launches: isListOf(hasShape<Launch>({ session: isString, ...launchFields })),
  lost: isListOf(hasShape<Watch["lost"][number]>({ session: isString, ...lossFields })),
  done: isOptional(
    hasShape<Done>({
      ...doneFields,
      not: isListOf(hasShape<Done["not"][number]>({ session: isString, remote: isString })),
    })
  ),
});

/* eslint-disable id-denylist -- the keys as version 1 saved them */
type SessionAsSess<T extends { session: string }> = Omit<T, "session"> & { sess: string };

interface WatchV1 extends Omit<Watch, "launches" | "lost" | "done"> {
  launches: SessionAsSess<Launch>[];
  lost: SessionAsSess<Watch["lost"][number]>[];
  done?: Omit<Done, "not"> & { not: SessionAsSess<Done["not"][number]>[] };
}

const isWatchV1 = hasShape<WatchV1>({
  ...sameInBoth,
  launches: isListOf(hasShape<WatchV1["launches"][number]>({ sess: isString, ...launchFields })),
  lost: isListOf(hasShape<WatchV1["lost"][number]>({ sess: isString, ...lossFields })),
  done: isOptional(
    hasShape<NonNullable<WatchV1["done"]>>({
      ...doneFields,
      not: isListOf(
        hasShape<NonNullable<WatchV1["done"]>["not"][number]>({ sess: isString, remote: isString })
      ),
    })
  ),
});

const fromV1 = ({ launches, lost, done, ...rest }: WatchV1): Watch => ({
  ...rest,
  launches: launches.map(({ sess, ...launch }) => ({ session: sess, ...launch })),
  lost: lost.map(({ sess, ...loss }) => ({ session: sess, ...loss })),
  ...(done && {
    done: { ...done, not: done.not.map(({ sess, remote }) => ({ session: sess, remote })) },
  }),
});

/* eslint-enable id-denylist */

/** The last watch, or undefined when there is none this version can read. */
export function readWatch(file: string): Watch | undefined {
  let saved: unknown;
  try {
    saved = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecord(saved)) return undefined;
  const version = versionOf(saved);
  if (version === 1 && isWatchV1(saved)) return fromV1(saved);
  if (version === VERSION && isWatch(saved)) return saved;
  return undefined;
}

export const writeWatch = ({ file, watch }: { file: string; watch: Watch }) =>
  writeFileAtomic({ file, content: `${JSON.stringify({ ...watch, version: VERSION })}\n` });
