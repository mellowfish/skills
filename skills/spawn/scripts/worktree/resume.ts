import {
  type Worktree,
  branchPointingAt,
  gitSucceeds,
  isGit,
  repoOfWorktree,
  shortSha,
} from "../lib/git.ts";
import { resolvedPath } from "../lib/paths.ts";
import { type AccountChoice } from "../machine/accounts.ts";
import { type Context } from "../machine/context.ts";
import { isUsableName, worktreeSessionFor } from "../machine/names.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import { occupantAt } from "../machine/registry.ts";
import {
  type Outcome,
  type Planned,
  argvLine,
  done,
  failed,
  left,
  paren,
  skipped,
} from "../machine/report.ts";
import {
  accountNote,
  continuesByDefault,
  launch,
  launchArgv,
  liveStatus,
  pidText,
} from "../machine/sessionProcess.ts";
import {
  type Pane,
  hasSession,
  panes,
  sessionPath,
  tmuxWhy,
  worktreeSessions,
} from "../machine/tmux.ts";
import { type Result, ok } from "../shared/result.ts";
import { rememberAccount, worktreeAccount } from "./account.ts";
import { hookPlan, runWorktreeCreated } from "./hook.ts";
import { labelForWorktree, sanitizeLabel } from "./labels.ts";

export interface WorktreeResumeOptions {
  /** Put a detached worktree back on the branch at its commit. */
  reattach: boolean;
  prompt?: string;
  account?: string;
  extra: string[];
  dry: boolean;
  /** Names the session of the one worktree --path gave. */
  labelOverride?: string;
  /** Every worktree of a repo or the machine, rather than ones the person named. */
  sweep: boolean;
}

/** What every worktree of one pass shares. */
interface Pass {
  context: Context;
  options: WorktreeResumeOptions;
  table: Pane[];
  sessionAt: Map<string, string>;
  /** Labels this pass has given out. */
  claimed: Set<string>;
}

interface Resume extends Pass {
  worktree: Worktree;
}

interface Naming {
  branch?: string;
  label: string;
  /** What happened before the launch. */
  details: string[];
}

export function sessionsByPath({ exec }: Pick<Context, "exec">): Map<string, string> {
  const byPath = new Map<string, string>();
  for (const session of worktreeSessions(exec)) {
    const path = sessionPath({ exec, target: session });
    if (path) byPath.set(resolvedPath(path), session);
  }
  return byPath;
}

function labelFor({
  context: { exec, config },
  options: { labelOverride },
  worktree: { path: dir },
  branch,
}: Resume & { branch: string | undefined }): string {
  return labelOverride
    ? sanitizeLabel({ text: labelOverride })
    : labelForWorktree({ exec, harness: config.harness, dir, branch });
}

const shownName = ({ label, worktree }: { label: string; worktree: Worktree }) =>
  isUsableName(label) ? worktreeSessionFor(label) : worktree.path;

/** A line for whoever is already here; checked before anything that could write to it. */
function reportOccupant(resume: Resume & { label: string }): Outcome | undefined {
  const { context, table, worktree, label } = resume;
  const { exec, config, registry } = context;
  const { path: dir } = worktree;
  const occupant = occupantAt({ exec, registry, dir, harness: config.harness, table });
  if (!occupant) return undefined;
  const { pid, name, ours } = occupant;
  const running = resume.sessionAt.get(resolvedPath(dir));
  const say = (text: string) => left({ context, text: `already running ${text} — left alone` });
  if (ours && ours !== running)
    return say(`${ours} in worktree ${label || dir}${paren(pidText(pid), registry.status(pid))}`);
  const session = running ?? shownName({ label, worktree });
  return registry.isRegistered(pid)
    ? say(`${session}${paren(pidText(pid), liveStatus({ context, pid }))}`)
    : say(`${session}${paren(`tmux session ${name}`, "not registered yet")}`);
}

/** Another session may have made it for its own use, and a blank session there is only noise. */
function neverUsed({ context, options, worktree: { path: dir } }: Resume): boolean {
  const { sweep, prompt, extra } = options;
  if (!sweep || prompt || !continuesByDefault(extra)) return false;
  const { accounts, config } = context;
  return !accounts.list.some(({ name: account }) =>
    config.harness.canContinue({ accounts, account, dir, want: true })
  );
}

/** Only moves HEAD onto a branch already at its commit, so no content can change. */
function reattach(resume: Resume): Result<Naming, Refusal> {
  const { context, options, worktree } = resume;
  const { exec } = context;
  const { path: dir, head } = worktree;
  const branch = branchPointingAt({ exec, dir });
  const sha = shortSha(head);
  if (!branch) return refuse({ reason: "DETACHED_ON_NO_BRANCH", sha });
  if (!options.reattach) return refuse({ reason: "DETACHED_ON_BRANCH", sha, branch });
  const label = labelFor({ ...resume, branch });
  if (options.dry) return ok({ branch, label, details: [`would reattach to ${branch}`] });
  return gitSucceeds({ exec, cwd: dir, args: ["checkout", "--quiet", branch] })
    ? ok({ branch, label, details: [`reattached to ${branch}`] })
    : refuse({ reason: "REATTACH_FAILED", branch });
}

function checkName({
  context: { exec },
  claimed,
  worktree: { path },
  label,
}: Resume & { label: string }): Result<string, Refusal> {
  if (!isUsableName(label)) return refuse({ reason: "NO_USABLE_SESSION_NAME", path });
  const session = worktreeSessionFor(label);
  if (hasSession({ exec, name: session }))
    return refuse({ reason: "WORKTREE_SESSION_TAKEN", session, path });
  return claimed.has(label)
    ? refuse({ reason: "WORKTREE_SESSION_CLAIMED", session, path })
    : ok(session);
}

interface Ready extends Resume {
  naming: Naming;
  account: AccountChoice["account"];
}

/** What the harness and the person's hook need before a session starts here. */
function furnish({ context, worktree: { path: worktree }, naming, account }: Ready) {
  const { label, branch = "" } = naming;
  const repo = repoOfWorktree({ exec: context.exec, dir: worktree });
  if (repo) runWorktreeCreated({ context, worktree, repo, account, label, branch });
  const session = worktreeSessionFor(label);
  context.config.harness.prepareWorktree({ context, worktree, account, session });
}

function resumeReady(ready: Ready): Outcome {
  const { context, options, naming, account, claimed } = ready;
  const { path: dir } = ready.worktree;
  const { label, branch, details } = naming;
  const { prompt, extra, labelOverride } = options;
  const session = worktreeSessionFor(label);
  const continueConversation = continuesByDefault(extra);
  const line = { account, dir, name: label, continueConversation, extra, prompt };
  const argv = launchArgv({ context, ...line });
  const onAccount = paren(accountNote({ context, account }));
  if (options.dry) {
    claimed.add(label);
    const plan = [`in ${dir}, branch ${branch}`, ...hookPlan({ context, worktree: dir })];
    return done({
      context,
      text: `would resume ${session}${onAccount}`,
      details: [...details, ...plan, argvLine(argv)],
    });
  }
  furnish(ready);
  const retry = `sessions resume --path ${dir}${labelOverride ? ` --label ${labelOverride}` : ""}`;
  const result = launch({ context, session, dir, argv, retry });
  if (result.code !== 0)
    return failed({ context, session, what: `tmux new-session failed: ${tmuxWhy(result)}`, retry });
  rememberAccount({ context, worktree: dir, account });
  claimed.add(label);
  return done({ context, text: `resumed ${session}${onAccount}`, details });
}

/** Writes no git state but a --reattach, so hand-made worktrees stay as they are. */
function resumeWorktree(resume: Resume): Outcome {
  const { context, options, worktree } = resume;
  const { path, branch } = worktree;
  const first: Naming = { branch, label: labelFor({ ...resume, branch }), details: [] };
  const skip = ({ naming: { label, details }, refusal }: { naming: Naming; refusal: Refusal }) =>
    skipped({
      context,
      session: shownName({ label, worktree }),
      reason: describeRefusal(refusal),
      details,
    });
  if (!isGit(path)) return skip({ naming: first, refusal: { reason: "RESIDUE" } });
  const occupied = reportOccupant({ ...resume, label: first.label });
  if (occupied) return occupied;
  if (neverUsed(resume))
    return skip({ naming: first, refusal: { reason: "NO_CONVERSATION", path } });
  const attached = branch ? ok<Naming, Refusal>(first) : reattach(resume);
  if (attached.isErr()) return skip({ naming: first, refusal: attached.error });
  const naming = attached.value;
  return checkName({ ...resume, label: naming.label })
    .andThen(() => worktreeAccount({ context, worktree: path, explicit: options.account }))
    .match(
      ({ account }) => resumeReady({ ...resume, naming, account }),
      (refusal) => skip({ naming, refusal })
    );
}

/** One that cannot be resumed is skipped with its fix, so it never takes the others down. */
export function planResume({
  context,
  candidates,
  options,
}: {
  context: Context;
  candidates: Worktree[];
  options: WorktreeResumeOptions;
}): Result<Planned[], Refusal> {
  if (options.prompt && candidates.length !== 1)
    return refuse({ reason: "RESUME_PROMPT_NEEDS_ONE" });
  if (options.labelOverride && candidates.length !== 1)
    return refuse({ reason: "RESUME_LABEL_NEEDS_ONE" });
  const pass: Pass = {
    context,
    options,
    table: panes(context.exec),
    sessionAt: sessionsByPath(context),
    claimed: new Set(),
  };
  return ok(
    candidates.map((worktree) => {
      const { path: dir, branch } = worktree;
      const label = labelFor({ ...pass, worktree, branch });
      return {
        session: pass.sessionAt.get(resolvedPath(dir)) ?? shownName({ label, worktree }),
        dir,
        run: () => ok(resumeWorktree({ ...pass, worktree })),
      };
    })
  );
}
