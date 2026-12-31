import { mkdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  decodeJson,
  hasShape,
  isNumber,
  isOneOf,
  isOptional,
  isRecord,
  isString,
  versionOf,
} from "../lib/shape.ts";
import { writeFileAtomic } from "../lib/writeFile.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok } from "../shared/result.ts";
import { BRANCH_CHOICES, type BranchChoice } from "./reap.ts";

const VERSION = 2;

export interface Job {
  session: string;
  pid: string;
  sessionId: string;
  /** Where the transcript records this command being run; anything after it is judged. */
  mark: number;
  worktree: string;
  /** With its tip; or, detached, the commit alone. */
  branch?: string;
  branchTip?: string;
  detachedAt?: string;
  choice?: BranchChoice;
}

const sameInBoth = {
  pid: isString,
  sessionId: isString,
  mark: isNumber,
  detachedAt: isOptional(isString),
  choice: isOptional(isOneOf(BRANCH_CHOICES)),
};

const isJob = hasShape<Job>({
  ...sameInBoth,
  session: isString,
  worktree: isString,
  branch: isOptional(isString),
  branchTip: isOptional(isString),
});

/* eslint-disable id-denylist -- the keys as version 1 saved them */
interface JobV1 extends Omit<Job, "session" | "worktree" | "branch" | "branchTip"> {
  sess: string;
  wt: string;
  br?: string;
  tip?: string;
}

const isJobV1 = hasShape<JobV1>({
  ...sameInBoth,
  sess: isString,
  wt: isString,
  br: isOptional(isString),
  tip: isOptional(isString),
});

const fromV1 = ({ sess, wt, br, tip, ...rest }: JobV1): Job => ({
  ...rest,
  session: sess,
  worktree: wt,
  branch: br,
  branchTip: tip,
});

/* eslint-enable id-denylist */

/** The session a job is for, which its file is named after, so it is known even if the job is not. */
export const jobSession = (file: string) => basename(file, ".json");

export function readJob(file: string): Result<Job, Refusal> {
  return decodeJson({ text: readFileSync(file, "utf8"), is: isRecord })
    .mapErr((): Refusal => ({ reason: "JOB_NOT_A_JOB" }))
    .andThen((saved): Result<Job, Refusal> => {
      const version = versionOf(saved);
      if (version === 1 && isJobV1(saved)) return ok(fromV1(saved));
      if (version === VERSION && isJob(saved)) return ok(saved);
      return isNumber(version) && version > VERSION
        ? refuse({ reason: "JOB_TOO_NEW", version, known: VERSION })
        : refuse({ reason: "JOB_MALFORMED", version: String(version) });
    });
}

export function writeJob({ file, job }: { file: string; job: Job }) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic({ file, content: `${JSON.stringify({ ...job, version: VERSION })}\n` });
}

const recordIn = (text: string): Record<string, unknown> =>
  decodeJson({ text, is: isRecord }).unwrapOr({});

/** The waiting command may be another version, so the rest of the file stays as it was. */
export function writeNotReaped({ file, why }: { file: string; why: string }) {
  const kept = recordIn(textOf(file) ?? "");
  writeFileAtomic({ file, content: `${JSON.stringify({ ...kept, notReaped: why })}\n` });
}

/** Cleared by the reaper, refused with a reason, or neither yet. */
export function jobAnswer(file: string): { cleared: boolean; notReaped?: string } {
  const text = textOf(file);
  if (text === undefined) return { cleared: true };
  const { notReaped } = recordIn(text);
  return { cleared: false, notReaped: isString(notReaped) ? notReaped : undefined };
}

/** Only a missing file means reaped, so any other failure to read it is thrown. */
function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
