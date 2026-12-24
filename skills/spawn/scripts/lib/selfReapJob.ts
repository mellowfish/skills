/** `self-reap/<session>.json`: what `reap --self` hands the reaper, and the reaper's answer. */
import { mkdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { BRANCH_CHOICES, type BranchChoice } from "./reap.ts";
import { hasShape, isNumber, isOneOf, isOptional, isRecord, isString, versionOf } from "./shape.ts";
import { writeFileAtomic } from "./writeFile.ts";

const VERSION = 2;

export interface Job {
  session: string;
  pid: string;
  sessionId: string;
  /** Where the transcript records this command being run; anything after it is judged. */
  mark: number;
  worktree: string;
  /** The branch and its tip; or, detached, the commit alone. */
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

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The session a job is for, which its file is named after, so it is known even if the job is not. */
export const jobSession = (file: string) => basename(file, ".json");

/** The job, or why this version will not act on it. */
export function readJob(file: string): { job: Job } | { job?: undefined; unreadable: string } {
  const saved = parsed(readFileSync(file, "utf8"));
  if (!isRecord(saved)) return { unreadable: "its job file is not a job" };
  const version = versionOf(saved);
  if (version === 1 && isJobV1(saved)) return { job: fromV1(saved) };
  if (version === VERSION && isJob(saved)) return { job: saved };
  if (isNumber(version) && version > VERSION)
    return {
      unreadable: `its job file is version ${version}, newer than this copy of the tool reads (${VERSION})`,
    };
  return { unreadable: `its job file is not a version ${String(version)} job` };
}

export function writeJob({ file, job }: { file: string; job: Job }) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic({ file, content: `${JSON.stringify({ ...job, version: VERSION })}\n` });
}

/**
 * The reaper's last word, for the command waiting on the job. The two may be different versions, so
 * the rest of the file stays as it was, and both sides look for `notReaped` alone.
 */
export function writeNotReaped({ file, why }: { file: string; why: string }) {
  const saved = parsed(textOf(file) ?? "");
  const kept = isRecord(saved) ? saved : {};
  writeFileAtomic({ file, content: `${JSON.stringify({ ...kept, notReaped: why })}\n` });
}

/** What has become of a job: cleared by the reaper, refused with a reason, or neither yet. */
export function jobAnswer(file: string): { cleared: boolean; notReaped?: string } {
  const text = textOf(file);
  if (text === undefined) return { cleared: true };
  const saved = parsed(text);
  return {
    cleared: false,
    notReaped: isRecord(saved) && isString(saved.notReaped) ? saved.notReaped : undefined,
  };
}

function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
