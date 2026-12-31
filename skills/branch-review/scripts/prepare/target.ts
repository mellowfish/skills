import { type Checkout, currentBranch, git, resolves, tryGit } from "../lib/git.ts";
import { pullRequest } from "../lib/github.ts";
import { type Refusal, refuse } from "../lib/refusal.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

interface Tips {
  branch: string;
  head: string;
  baseRef: string;
}

type Subject = Tips & ({ mode: "own" } | { mode: "teammate-pr"; pr: number });

export type Target = Subject & { base: string };

interface TargetOptions {
  checkout: Checkout;
  pr?: number;
  base?: string;
}

// A stale local copy would move the merge-base back and sweep merged work into the review.
function freshestBase({ checkout, name }: { checkout: Checkout; name: string }): string {
  tryGit({ checkout, args: ["fetch", "--quiet", "origin", name] });
  const remote = `origin/${name}`;
  return resolves({ checkout, ref: remote }) ? remote : name;
}

function defaultBranch(checkout: Checkout): string {
  const args = ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"];
  const remoteHead = tryGit({ checkout, args });
  const name = remoteHead.code === 0 ? remoteHead.stdout.trim().replace(/^origin\//, "") : "";
  return name || "main";
}

function ownSubject({ checkout, base }: TargetOptions): Result<Subject, Refusal> {
  const branch = currentBranch(checkout);
  if (!branch) return refuse({ reason: "DETACHED_HEAD" });
  return git({ checkout, args: ["rev-parse", "HEAD"] }).map((head) => {
    const freshest = freshestBase({ checkout, name: defaultBranch(checkout) });
    return { mode: "own", branch, head, baseRef: base ?? freshest };
  });
}

function warnUnlessPushIsBlocked({
  checkout,
  branch,
}: {
  checkout: Checkout;
  branch: string;
}): void {
  const setting = `branch.${branch}.pushRemote`;
  const pushRemote = tryGit({ checkout, args: ["config", setting] }).stdout.trim();
  if (pushRemote === "no-push") return;
  checkout.deps.err(
    `warning: ${setting} is not 'no-push' — a stray git push would reach their remote. ` +
      `Set it: git config ${setting} no-push`
  );
}

function teammateSubject({
  checkout,
  pr,
  base,
}: TargetOptions & { pr: number }): Result<Subject, Refusal> {
  return pullRequest({ checkout, pr }).andThen(
    ({ headBranch, head, baseBranch }): Result<Subject, Refusal> => {
      const expected = `${headBranch}-review`;
      const current = currentBranch(checkout);
      if (current !== expected) {
        return refuse({ reason: "NOT_ON_REVIEW_BRANCH", pr, current, expected });
      }
      warnUnlessPushIsBlocked({ checkout, branch: current });
      if (!resolves({ checkout, ref: head })) {
        return refuse({ reason: "PR_HEAD_NOT_FETCHED", pr, head });
      }
      const freshest = freshestBase({ checkout, name: baseBranch });
      return ok({ mode: "teammate-pr", pr, branch: headBranch, head, baseRef: base ?? freshest });
    }
  );
}

function refuseBehindBase({
  checkout,
  subject: { branch, head, baseRef },
}: {
  checkout: Checkout;
  subject: Subject;
}): Result<void, Refusal> {
  const args = ["rev-list", "--count", `${head}..${baseRef}`];
  return git({ checkout, args }).andThen((count): Result<void, Refusal> => {
    const behind = Number(count);
    return behind > 0 ? refuse({ reason: "BEHIND_BASE", branch, baseRef, behind }) : ok();
  });
}

export function findTarget({ checkout, pr, base }: TargetOptions): Result<Target, Refusal> {
  return safeTry<Target, Refusal>(function* () {
    const subject = yield* pr === undefined
      ? ownSubject({ checkout, base })
      : teammateSubject({ checkout, pr, base });
    const { head, baseRef } = subject;
    if (!resolves({ checkout, ref: baseRef })) {
      return refuse({ reason: "BASE_NOT_FOUND", baseRef });
    }
    if (subject.mode === "own") yield* refuseBehindBase({ checkout, subject });
    const mergeBase = yield* git({ checkout, args: ["merge-base", baseRef, head] });
    if (mergeBase === head) return refuse({ reason: "NOTHING_AHEAD", baseRef });
    return ok({ ...subject, base: mergeBase });
  });
}
