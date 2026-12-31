import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname } from "node:path";
import { outputTail } from "../lib/exec.ts";
import { git, gitSucceeds, isGit, unlockWorktree } from "../lib/git.ts";
import { tilde } from "../lib/paths.ts";
import { type Context } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { argvLine, checkLaunches, done, left, paren, shQuote } from "../machine/report.ts";
import { accountNote, launch, liveStatus, pidText } from "../machine/sessionProcess.ts";
import { panePid } from "../machine/tmux.ts";
import { type Result, err, fromThrowable, ok } from "../shared/result.ts";
import { rememberAccount } from "./account.ts";
import { hookState, runWorktreeCreated } from "./hook.ts";
import { type StartPlan, type WorktreeStartOptions, isPlan, planWorktree } from "./plan.ts";

interface Step {
  context: Context;
  plan: StartPlan;
}

interface LaunchStep extends Step {
  options: Pick<WorktreeStartOptions, "install" | "extra">;
}

function reportRunning({
  context,
  session,
  path,
}: {
  context: Context;
  session: string;
  path: string;
}) {
  const pid = panePid({ exec: context.exec, target: session });
  const detail = paren(pidText(pid), liveStatus({ context, pid }));
  left({
    context,
    text: `already running ${session}${detail} — left alone`,
    details: [`in ${path}`],
  });
}

const accountLines = ({ context, plan: { account } }: Step) =>
  context.accounts.implicit ? [] : [`account   ${account.account}   (${account.from})`];

function reportPlan({ context, plan, install = "(none)" }: Step & { install?: string }) {
  const { config } = context;
  const { taken, pullRequest, brief } = plan;
  const hook = config.worktreeCreatedHook;
  done({
    context,
    text: `would start ${plan.session}${paren(accountNote({ context, account: plan.account.account }))}`,
    details: [
      `repo      ${plan.repo}`,
      ...(pullRequest
        ? [`pr        #${pullRequest.number} (${pullRequest.head}), review branch never pushed`]
        : []),
      ...(taken ? [`checkout  ${taken.describe}`, ...taken.notes] : [`base      ${plan.base}`]),
      `branch    ${plan.branch}`,
      `worktree  ${plan.path}`,
      `name      ${plan.name}`,
      ...accountLines({ context, plan }),
      `brief     ${brief ? `${brief.typed} -> ${brief.destination}` : "(none)"}`,
      `install   ${install}`,
      ...(hookState(hook) === "absent" ? [] : [`hook      ${tilde({ config, path: hook })}`]),
      `command   ${argvLine(plan.argv)}`,
    ],
  });
}

function reportStarted({ context, plan }: Step) {
  const { config } = context;
  const { taken, session, account, base, branch } = plan;
  done({
    context,
    text: `started ${session}${paren(accountNote({ context, account: account.account }))}`,
    details: [
      `repo      ${basename(plan.repo)} (${taken?.describe ?? `${base} -> ${branch}`})`,
      ...(taken?.notes ?? []),
      `worktree  ${plan.path}`,
      `name      ${plan.name}   (remote access and ${config.harness.name}'s session list)`,
      ...accountLines({ context, plan }),
      ...(plan.brief ? [`brief     ${config.harness.briefPath}`] : []),
    ],
  });
}

/** The branch as it stands, one tracking origin's, or a new one that tracks nothing. */
function addArgs({ plan, lock }: { plan: StartPlan; lock: string[] }): string[] {
  const { path, branch, taken, base } = plan;
  const add = ["worktree", "add", "-q"];
  if (taken?.local) return [...add, ...lock, path, branch];
  if (taken) return [...add, ...lock, "--track", "-b", branch, path, taken.from];
  // Tracking its base, `git pull` in the new branch would merge the default branch into it.
  return [...add, "--no-track", ...lock, "-b", branch, path, base];
}

/** Of two starts at once only one gets the folder, so a rollback never touches the other's. */
function claimFolder({ path }: StartPlan): Result<void, Refusal> {
  mkdirSync(dirname(path), { recursive: true });
  // With `recursive`, it returns nothing when the folder was already there.
  return mkdirSync(path, { recursive: true })
    ? ok()
    : refuse({ reason: "WORKTREE_PATH_EXISTS", path });
}

function addWorktree({ context: { exec, config }, plan }: Step): Result<void, Refusal> {
  // Unlocked, the harness's own sweep may delete the worktree from under a live session.
  const lock = ["--lock", "--reason", config.harness.lockReason(plan.session)];
  const added = git({ exec, cwd: plan.repo, args: addArgs({ plan, lock }) });
  if (added.code === 0) return ok();
  const detail = added.stderr.trim() || `exit ${added.code}`;
  return refuse({ reason: "WORKTREE_ADD_FAILED", detail });
}

// Only once git has let go of the folder, and under the harness's own root: this deletes files.
export function pruneResidue({ context, dir }: { context: Context; dir: string }) {
  const { config, io } = context;
  if (!existsSync(dir) || isGit(dir)) return;
  if (!dir.includes(`/${config.harness.worktreeRoot}/`))
    return io.out(`     leftover dir ${dir} (unexpected shape, left alone)\n`);
  rmSync(dir, { recursive: true, force: true });
  io.out(`     cleared leftover ${dir}\n`);
}

/** Forcing is right only here: the worktree is seconds old and can hold no work. */
function rollBack({ context, plan: { repo, path, branch, taken } }: Step) {
  const { exec } = context;
  unlockWorktree({ exec, main: repo, worktree: path });
  git({ exec, cwd: repo, args: ["worktree", "remove", "--force", path] });
  pruneResidue({ context, dir: path });
  if (!taken?.local) git({ exec, cwd: repo, args: ["branch", "-D", branch] });
}

/** With pushRemote naming no remote, a stray `git push` fails instead of reaching the teammate. */
function blockPush({ context: { exec }, plan }: Step): Result<void, Refusal> {
  if (!plan.pullRequest) return ok();
  const args = ["config", `branch.${plan.branch}.pushRemote`, "no-push"];
  return gitSucceeds({ exec, cwd: plan.repo, args })
    ? ok()
    : refuse({ reason: "PUSH_REMOTE_FAILED", branch: plan.branch });
}

const copyBrief = fromThrowable(
  ({ source, destination }: NonNullable<StartPlan["brief"]>) => {
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  },
  () => undefined
);

function layBrief({ plan: { brief } }: Step): Result<void, Refusal> {
  if (!brief) return ok();
  return copyBrief(brief).mapErr((): Refusal => ({
    reason: "BRIEF_COPY_FAILED",
    path: brief.destination,
  }));
}

/** A failure only warns: a session can install for itself. */
function install({ context: { exec, config, io }, plan, options }: LaunchStep) {
  if (!options.install) return;
  io.err(`sessions: ${options.install} in ${plan.path}\n`);
  const args = ["-c", options.install];
  const result = exec.run({ command: "sh", args, cwd: plan.path, env: config.env });
  if (result.code === 0) return;
  io.err(`sessions: --install failed (exit ${result.code}) — the session will need to run it\n`);
  for (const line of outputTail({ result })) io.err(`  ${line}\n`);
}

function startSession({ context, plan, options }: LaunchStep): Result<void, Refusal> {
  const { session, path: dir, argv, prompt } = plan;
  const { extra } = options;
  // A resume, since the worktree stays when only the session dies.
  const retry = [
    `sessions resume --path ${shQuote(dir)}`,
    ...(prompt ? ["--prompt", shQuote(prompt)] : []),
    ...(extra.length ? ["--", argvLine(extra)] : []),
  ].join(" ");
  return launch({ context, session, dir, argv, retry }).code === 0
    ? ok()
    : refuse({ reason: "WORKTREE_LAUNCH_FAILED", session });
}

/** Whatever refuses in here is for the caller to roll back: a failed add can leave things too. */
function createAndLaunch(step: LaunchStep): Result<void, Refusal> {
  const { context, plan } = step;
  const { path: worktree, repo, label, branch, session } = plan;
  const { account } = plan.account;
  return addWorktree(step)
    .andThen(() => blockPush(step))
    .map(() => rememberAccount({ context, worktree, account }))
    .andThen(() => layBrief(step))
    .andThen(() => {
      // Before the install, which may need what the hook lays down.
      runWorktreeCreated({ context, worktree, repo, account, label, branch });
      install(step);
      context.config.harness.prepareWorktree({ context, worktree, account, session });
      return startSession(step);
    });
}

/** The worktree is kept when the session dies: what needs fixing is usually a forwarded flag. */
function checkSurvived({ context, plan: { session, path } }: Step): Result<void, Refusal> {
  return checkLaunches(context).length
    ? refuse({ reason: "WORKTREE_SESSION_DIED", session, path })
    : ok();
}

/** Safe to run again: the same start already running is reported and left alone. */
export function startWorktree({
  context,
  options,
}: {
  context: Context;
  options: WorktreeStartOptions;
}): Result<void, Refusal> {
  return planWorktree({ context, options }).andThen((plan): Result<void, Refusal> => {
    if (!isPlan(plan)) return ok(reportRunning({ context, ...plan }));
    if (options.dry) return ok(reportPlan({ context, plan, install: options.install }));
    return claimFolder(plan)
      .andThen(() =>
        createAndLaunch({ context, plan, options }).orElse((refusal) => {
          rollBack({ context, plan });
          return err<void, Refusal>(refusal);
        })
      )
      .andThen(() => checkSurvived({ context, plan }))
      .map(() => {
        context.roster.keepForWorktrees(plan.repo);
        reportStarted({ context, plan });
      });
  });
}
