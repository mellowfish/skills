import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { gitConfig, gitSucceeds, hasBranch, originHas, shortSha } from "../lib/git.ts";
import { isFile, samePath } from "../lib/paths.ts";
import { type AccountChoice, resolveAccount } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { isUsableName, worktreeSessionFor } from "../machine/names.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { launchArgv } from "../machine/sessionProcess.ts";
import { hasSession, sessionPath } from "../machine/tmux.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { labelForWorktree, repoShortName, sanitizeLabel, timestampLabel } from "./labels.ts";
import { resolveWorktreeRepo } from "./select.ts";
import {
  type PullRequest,
  type TakenBranch,
  fetchPullRequest,
  readPullRequest,
  resolveBase,
  takeBranch,
} from "./source.ts";

export interface WorktreeStartOptions {
  /** As typed for `--dir`. */
  repo: string;
  label?: string;
  prompt?: string;
  brief?: string;
  branch?: string;
  /** An existing branch to take over, here or on origin. */
  checkout?: string;
  base?: string;
  pr?: string;
  name?: string;
  account?: string;
  path?: string;
  install?: string;
  noFetch: boolean;
  dry: boolean;
  extra: string[];
  now: () => Date;
}

/** Every name a start derives from its label. */
interface Identity {
  repo: string;
  pullRequest?: PullRequest;
  label: string;
  session: string;
  path: string;
  /** Absent when it comes from the label. */
  branch?: string;
}

interface Brief {
  typed: string;
  source: string;
  destination: string;
}

export interface StartPlan extends Omit<Identity, "branch"> {
  branch: string;
  account: AccountChoice;
  taken?: TakenBranch;
  base: string;
  brief?: Brief;
  prompt?: string;
  name: string;
  argv: string[];
}

interface Starting {
  context: Context;
  options: WorktreeStartOptions;
}

export const absolute = ({ context: { cwd }, path }: { context: Context; path: string }) =>
  resolve(cwd ?? "", path);

function checkFlags({ context, options }: Starting): Result<void, Refusal> {
  const { brief, prompt, checkout, pr, branch, base } = options;
  if (brief && prompt) return refuse({ reason: "BRIEF_AND_PROMPT" });
  if (brief && !isFile(absolute({ context, path: brief })))
    return refuse({ reason: "NO_BRIEF_FILE", file: brief });
  if (checkout === undefined) return ok();
  if (pr !== undefined || branch || base) return refuse({ reason: "CHECKOUT_WITH_BRANCH" });
  return checkout.trim() ? ok() : refuse({ reason: "CHECKOUT_EMPTY" });
}

function findPullRequest({
  context,
  options: { pr: number, branch, base },
  repo,
}: Starting & { repo: string }): Result<PullRequest | undefined, Refusal> {
  if (number === undefined) return ok(undefined);
  if (!/^\d+$/.test(number)) return refuse({ reason: "PR_NOT_A_NUMBER", value: number });
  if (branch || base) return refuse({ reason: "PR_WITH_BRANCH" });
  return readPullRequest({ context, repo, number });
}

/** `branch-review` refuses any other branch name for a teammate's pull request. */
const reviewBranch = ({ head }: PullRequest) => `${head}-review`;

function labelText({
  context: { exec, config },
  options: { label, now },
  repo,
  pullRequest,
  taken,
}: Starting & { repo: string; pullRequest?: PullRequest; taken?: string }) {
  if (label) return { text: label };
  // One ticket's pull requests share a head branch across repos, so the repo goes in every time.
  if (pullRequest)
    return { text: `${pullRequest.head}-${repoShortName({ exec, repo })}-review`, max: 0 };
  const derived =
    taken && labelForWorktree({ exec, harness: config.harness, dir: repo, branch: taken });
  return { text: derived || timestampLabel(now()) };
}

/** Checks every name before anything is written: tmux would refuse one only after the worktree. */
function identify(starting: Starting): Result<Identity, Refusal> {
  const { context, options } = starting;
  return safeTry<Identity, Refusal>(function* () {
    const repo = yield* resolveWorktreeRepo({ context, typed: options.repo });
    const pullRequest = yield* findPullRequest({ ...starting, repo });
    const taken = options.checkout?.replace(/^origin\//, "");
    const { text, max } = labelText({ ...starting, repo, pullRequest, taken });
    const label = sanitizeLabel({ text, max });
    if (!isUsableName(label)) return refuse({ reason: "LABEL_EMPTY", label: text });
    if (/[Pp]hase[-_]?[0-9]/.test(label))
      context.io.err(
        `sessions: label "${label}" carries phase language — name it after the work, not the plan step\n`
      );
    return ok({
      repo,
      pullRequest,
      label,
      session: worktreeSessionFor(label),
      path: options.path
        ? absolute({ context, path: options.path })
        : join(repo, context.config.harness.worktreeRoot, label),
      branch: pullRequest ? reviewBranch(pullRequest) : (taken ?? options.branch),
    });
  });
}

/** Whether this very start already ran; a session of that name anywhere else is refused. */
function isRunning({
  context: { exec },
  identity: { session, path, label },
}: {
  context: Context;
  identity: Identity;
}): Result<boolean, Refusal> {
  if (!hasSession({ exec, name: session })) return ok(false);
  const at = sessionPath({ exec, target: session });
  return at && samePath(at, path) && existsSync(path)
    ? ok(true)
    : refuse({ reason: "WORKTREE_SESSION_EXISTS", session, at, label });
}

function preparePullRequest({
  context,
  options,
  repo,
  pullRequest,
}: Starting & { repo: string; pullRequest: PullRequest }): Result<void, Refusal> {
  const { number: pr, state } = pullRequest;
  if (state !== "OPEN") return refuse({ reason: "PR_NOT_OPEN", pr, state });
  const branch = reviewBranch(pullRequest);
  if (hasBranch({ exec: context.exec, repo, branch }))
    return refuse({ reason: "REVIEW_BRANCH_EXISTS", branch, typed: options.repo });
  return options.dry ? ok() : fetchPullRequest({ context, repo, pullRequest });
}

function nameBranch({
  context: { exec },
  identity: { repo, label, branch: chosen },
}: {
  context: Context;
  identity: Identity;
}): Result<string, Refusal> {
  const prefix = () => gitConfig({ exec, dir: repo, key: "sessions.branchPrefix" }) ?? "";
  const branch = chosen || prefix() + label;
  const args = ["check-ref-format", "--branch", branch];
  return gitSucceeds({ exec, cwd: repo, args })
    ? ok(branch)
    : refuse({ reason: "BRANCH_NAME_INVALID", branch });
}

function checkIsNew({
  context: { exec },
  repo,
  path,
  branch,
  taken,
  pullRequest,
}: { context: Context } & Pick<
  StartPlan,
  "repo" | "path" | "branch" | "taken" | "pullRequest"
>): Result<void, Refusal> {
  if (existsSync(path)) return refuse({ reason: "WORKTREE_PATH_EXISTS", path });
  if (taken) return ok();
  if (hasBranch({ exec, repo, branch }))
    return refuse({ reason: "BRANCH_EXISTS", branch, onOrigin: false });
  // A label can name someone else's branch.
  return !pullRequest && originHas({ exec, repo, branch })
    ? refuse({ reason: "BRANCH_EXISTS", branch, onOrigin: true })
    : ok();
}

const reviewPrompt = ({ repo, pullRequest }: { repo: string; pullRequest: PullRequest }) =>
  `Review ${basename(repo)} PR #${pullRequest.number} with the review:branch-review skill in teammate-PR mode: run the generation phase. Teammate-PR step 1 is already done: this worktree is on the local review branch ${reviewBranch(pullRequest)} at the PR head (${shortSha(pullRequest.oid)}), with pushRemote no-push set. Never push.`;

function firstPrompt({
  context,
  options: { brief, prompt },
  repo,
  pullRequest,
}: Starting & { repo: string; pullRequest?: PullRequest }): string | undefined {
  // Relative: a session whose first act is a read outside its own folder stalls on a permission.
  if (brief)
    return `Read ${context.config.harness.briefPath} — that is your full task brief — then carry it out.`;
  return prompt ?? (pullRequest && reviewPrompt({ repo, pullRequest }));
}

function planBranch(
  starting: Starting & { identity: Identity }
): Result<Pick<StartPlan, "account" | "branch" | "taken" | "base">, Refusal> {
  const { context, options, identity } = starting;
  const { repo, path, pullRequest } = identity;
  const { noFetch, dry } = options;
  return safeTry<Pick<StartPlan, "account" | "branch" | "taken" | "base">, Refusal>(function* () {
    const { accounts, exec } = context;
    const account = yield* resolveAccount({ accounts, exec, explicit: options.account, dir: repo });
    const branch = yield* nameBranch({ context, identity });
    const taken =
      options.checkout === undefined
        ? undefined
        : yield* takeBranch({ context, repo, branch, fetch: !noFetch && !dry });
    const base =
      taken?.from ||
      options.base ||
      pullRequest?.oid ||
      resolveBase({ context, repo, noFetch, dry });
    yield* checkIsNew({ context, repo, path, branch, taken, pullRequest });
    return ok({ account, branch, taken, base });
  });
}

/** Everything that can refuse a start; nothing is on disk yet. No plan means it is running. */
export function planWorktree(starting: Starting): Result<StartPlan | Identity, Refusal> {
  const { context, options } = starting;
  return safeTry<StartPlan | Identity, Refusal>(function* () {
    yield* checkFlags(starting);
    const identity = yield* identify(starting);
    const { repo, path, pullRequest } = identity;
    if (yield* isRunning({ context, identity })) return ok(identity);
    if (pullRequest) yield* preparePullRequest({ ...starting, repo, pullRequest });
    const planned = yield* planBranch({ ...starting, identity });
    const name = options.name || identity.label;
    const prompt = firstPrompt({ ...starting, repo, pullRequest });
    const line = { dir: path, name, continueConversation: false, extra: options.extra, prompt };
    return ok({
      ...identity,
      ...planned,
      name,
      prompt,
      brief: options.brief
        ? {
            typed: options.brief,
            source: absolute({ context, path: options.brief }),
            destination: join(path, context.config.harness.briefPath),
          }
        : undefined,
      argv: launchArgv({ context, account: planned.account.account, ...line }),
    });
  });
}

export const isPlan = (planned: StartPlan | Identity): planned is StartPlan => "argv" in planned;
