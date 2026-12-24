/**
 * Worktree sessions: one detached, remotely reachable agent session per git worktree, in a tmux
 * session named `wts-<label>`. Ported from `worktree-session.sh`; `reap`, the verb that removes
 * worktrees, is in `reap.ts`.
 *
 * Facts this rests on, besides the ones in `tmux.ts`:
 *  - A reboot destroys every session and preserves every worktree, so recovery lands the machine in
 *    the one state `start` refuses — which is what `resume` is for.
 *  - The harness may sweep its own worktree root and delete what looks stale, which is where
 *    `start` puts worktrees. Only a lock stops it (see the harness's `lockReason`), taken at
 *    creation.
 *
 * Session identity comes from a short LABEL, never from the prompt. One label drives the branch,
 * the worktree directory, the tmux session and the name the harness shows, and every derived name
 * is validated before anything is written to disk.
 *
 * `wts-` is the authorization boundary: every function that kills a session or launches one refuses
 * a name outside it, so a worktree verb can never reach a `ps-` session or anything unrelated.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { resolveAccount } from "./accounts.ts";
import { SessionsError, WORKTREE_PREFIX } from "./config.ts";
import { output, outputTail } from "./exec.ts";
import { branchAt, dirFlag, gitRepos, resolveFolder, tilde } from "./folders.ts";
import { hookPlan, hookState, runWorktreeCreated } from "./hook.ts";
import { type Context, killCheck, killSession, shQuote, stopSession } from "./primary.ts";
import { occupantAt, statusDetail } from "./registry.ts";
import {
  type Outcome,
  type Planned,
  checkLaunches,
  done,
  failed,
  info,
  launched,
  left,
  moveNote,
  paren,
  refused,
  skip,
  tmuxWhy,
} from "./report.ts";
import { isGit } from "./roots.ts";
import { rosterKeepForWorktrees } from "./roster.ts";
import { hasSession, listSessions, panePid, panes, sessionPath } from "./tmux.ts";
import {
  ACCOUNT_SOURCE,
  LABEL_MAX,
  type Worktree,
  branchPointingAt,
  gitConfig,
  labelForWorktree,
  rememberAccount,
  repoOfWorktree,
  repoShortName,
  resolveBase,
  resolvedPath,
  rollbackStart,
  sanitizeLabel,
  timestampLabel,
  worktreeAccount,
  worktreeLaunch,
  worktreesOf,
} from "./worktreeSupport.ts";

/** The tmux session for a label. Derivable from the label alone: it is the authorization boundary. */
export const worktreeSessionFor = (label: string) => `${WORKTREE_PREFIX}-${label}`;
const labelOf = (session: string) => session.slice(WORKTREE_PREFIX.length + 1);

/** The prefix guard: the one thing a kill or a launch must never get wrong. */
export function assertWorktreeSession(session: string) {
  if (!session.startsWith(`${WORKTREE_PREFIX}-`))
    throw new SessionsError(`refusing '${session}' — not a ${WORKTREE_PREFIX}-* session`);
}

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The main checkout of whatever directory a caller named: itself, or the repo a worktree links to. */
export function mainCheckout({ context, dir }: { context: Context; dir: string }): string {
  if (isDir(join(dir, ".git"))) return dir;
  return repoOfWorktree({ exec: context.exec, dir }) ?? dir;
}

/**
 * What a caller typed for `--dir` on a worktree call, as a main checkout. A folder that is not a
 * git repo is refused, since worktrees are git's: its primary session needs none.
 */
export function resolveWorktreeRepo({
  context,
  typed,
  cwd,
}: {
  context: Context;
  typed: string;
  cwd?: string;
}): string {
  const { dir } = resolveFolder({ config: context.config, typed, cwd });
  if (!isGit(dir))
    throw new SessionsError(
      `${tilde({ config: context.config, path: dir })} is not a git repo, so it has no worktrees — \`sessions start --dir ${typed}\` runs its primary session, which needs none`
    );
  return mainCheckout({ context, dir });
}

/** `branch` as the table shows it: a detached worktree names the branch on its commit, or its sha. */
export function shownBranch({
  context,
  worktree,
}: {
  context: Context;
  worktree: Worktree;
}): string {
  if (worktree.branch) return worktree.branch;
  const at = branchPointingAt({ exec: context.exec, dir: worktree.path });
  return `(detached ${at ? `-> ${at}` : worktree.head.slice(0, 7)})`;
}

const argvLine = (argv: string[]) => argv.map(shQuote).join(" ");

// ── start ───────────────────────────────────────────────────────────────────

export interface WorktreeStartOptions {
  repo: string;
  label?: string;
  prompt?: string;
  brief?: string;
  branch?: string;
  /** An existing branch to take over, local or on origin, instead of cutting a new one. */
  checkout?: string;
  base?: string;
  /** The PR number as typed, so a non-number can be refused by name. */
  pr?: string;
  name?: string;
  account?: string;
  path?: string;
  /** The repo's own install command, run in the new worktree before launch. */
  install?: string;
  noFetch: boolean;
  dry: boolean;
  extra: string[];
  cwd?: string;
  now?: () => Date;
}

/** What `--checkout` found: where the worktree's branch comes from, and what to say about it. */
interface Taken {
  /** A local branch already exists, and is checked out as it stands. */
  local: boolean;
  /** What `git worktree add` starts from: the local branch, or `origin/<branch>`. */
  from: string;
  describe: string;
  /** Sub-lines worth the user's eye: a local branch behind or apart from origin's. */
  notes: string[];
}

/**
 * Resolve `--checkout <branch>`: fetch it from origin (unless --no-fetch, or a dry run), then take
 * the local branch if there is one, else origin's. A branch already checked out in another
 * worktree is refused, naming that worktree — git would refuse it too, less helpfully. A local
 * branch is never moved, even when origin is ahead: it may hold work origin does not, and a
 * session can pull for itself; the gap is reported instead.
 */
function existingBranch({
  context,
  repo,
  branch,
  noFetch,
  dry,
}: {
  context: Context;
  repo: string;
  branch: string;
  noFetch: boolean;
  dry: boolean;
}): Taken {
  const { exec, config, io } = context;
  if (!noFetch && !dry) {
    const env = { ...config.env, GIT_TERMINAL_PROMPT: "0" };
    const fetched = exec.run({
      command: "git",
      args: ["fetch", "--quiet", "origin", branch],
      cwd: repo,
      env,
    });
    if (fetched.code !== 0)
      io.err(`sessions: could not fetch ${branch} from origin — using what is local\n`);
  }
  const has = (ref: string) =>
    exec.run({ command: "git", args: ["show-ref", "--verify", "--quiet", ref], cwd: repo }).code ===
    0;
  const local = has(`refs/heads/${branch}`);
  const remote = has(`refs/remotes/origin/${branch}`);
  if (!local && !remote)
    throw new SessionsError(
      `no branch ${branch} in ${basename(repo)}, locally or on origin — \`--branch ${branch}\` creates one`
    );
  // `worktreesOf` leaves the main checkout out, and a branch parked there is the usual case.
  const mainBranch =
    output({
      exec,
      command: "git",
      args: ["symbolic-ref", "-q", "--short", "HEAD"],
      cwd: repo,
    })?.trim() ?? "";
  if (mainBranch === branch)
    throw new SessionsError(
      `${branch} is checked out in the main checkout ${repo} — switch it to another branch there first, then retry`
    );
  const holder = worktreesOf({ exec, repo }).find((worktree) => worktree.branch === branch);
  if (holder)
    throw new SessionsError(
      `${branch} is already checked out in ${holder.path} — \`sessions resume --path ${holder.path}\` puts a session there`
    );
  if (!local)
    return {
      local,
      from: `origin/${branch}`,
      describe: `origin/${branch} -> ${branch}, tracking it`,
      notes: [],
    };
  const notes: string[] = [];
  if (remote) {
    const count = (range: string) =>
      Number(
        output({ exec, command: "git", args: ["rev-list", "--count", range], cwd: repo })?.trim() ||
          0
      );
    const behind = count(`${branch}..origin/${branch}`);
    const ahead = count(`origin/${branch}..${branch}`);
    if (behind || ahead)
      notes.push(
        `note      local ${branch} is ${[ahead && `${ahead} ahead of`, behind && `${behind} behind`].filter(Boolean).join(" and ")} origin/${branch} — left as it is`
      );
  }
  return { local, from: branch, describe: `existing ${branch}`, notes };
}

/**
 * Create a worktree and start a session in it. Idempotent in the one way a retry needs: a session
 * already running under this label in this worktree is reported and left alone. Everything else
 * that already exists — a session elsewhere, a path with nothing running — is refused, naming the
 * command that would clear it. Returns whether anything was (or would be) started.
 */
export function startWorktree({
  context,
  ...options
}: { context: Context } & WorktreeStartOptions): boolean {
  const { exec, config, accounts, io } = context;
  const cwd = options.cwd ?? process.cwd();

  if (options.brief && options.prompt)
    throw new SessionsError("--brief and --prompt are mutually exclusive");
  const briefSource = options.brief ? resolve(cwd, options.brief) : "";
  if (briefSource && !isFile(briefSource))
    throw new SessionsError(`no such brief file: ${options.brief}`);

  if (options.checkout !== undefined) {
    if (options.pr !== undefined || options.branch || options.base)
      throw new SessionsError(
        "--checkout takes over an existing branch as it stands; drop --branch, --base and --pr"
      );
    if (!options.checkout.trim()) throw new SessionsError("--checkout needs a branch name");
  }

  const repo = resolveWorktreeRepo({ context, typed: options.repo, cwd });
  const repoName = basename(repo);

  // --pr: review a teammate's PR (review:branch-review's teammate-PR mode). Its step 1 is a local
  // `<headRefName>-review` branch at the PR head that can never be pushed, and `branchReview.ts
  // prepare --pr` refuses any other branch name — so the branch is fixed here, not derived from
  // the label, and --branch/--base make no sense alongside it. The head is fetched as
  // pull/<n>/head, which resolves for a fork's PR as well as a branch on origin.
  let pr: { head: string; oid: string; state: string } | undefined;
  let labelArg = options.label;
  let labelMax = LABEL_MAX;
  let branch = options.branch;
  let prompt = options.prompt;
  if (options.pr !== undefined) {
    if (!/^\d+$/.test(options.pr))
      throw new SessionsError(`--pr needs a PR number, not '${options.pr}'`);
    if (options.branch || options.base)
      throw new SessionsError("--pr sets the branch and base itself; drop --branch/--base");
    const result = exec.run({
      command: "gh",
      args: ["pr", "view", options.pr, "--json", "headRefName,headRefOid,state"],
      cwd: repo,
    });
    let parsed: { headRefName?: string; headRefOid?: string; state?: string } = {};
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      // handled below
    }
    if (result.code !== 0 || !parsed.headRefName || !parsed.headRefOid)
      throw new SessionsError(
        `gh could not read PR #${options.pr} in ${repoName} — is gh installed and logged in, and is the number right?`
      );
    pr = { head: parsed.headRefName, oid: parsed.headRefOid, state: parsed.state ?? "" };
    branch = `${pr.head}-review`;
    // One ticket's PRs share a head branch across repos, so a label taken from the branch alone
    // collides in the machine-wide tmux and Remote Control namespaces.
    // The repo goes in every time, not only on a collision, so the name never depends on what else
    // is running. The head branch is a name its author chose, so it is never shortened: this
    // label skips the length cap entirely.
    if (!labelArg) {
      labelArg = `${pr.head}-${repoShortName({ exec, repo })}-review`;
      labelMax = 0;
    }
  }

  // --checkout: take over a branch that already exists, which is how a session usually picks up
  // someone's — or an earlier session's — unfinished work. The label is the one `resume` would
  // derive from the branch, so the two verbs agree on the session's name afterwards.
  if (options.checkout !== undefined) {
    branch = options.checkout.replace(/^origin\//, "");
    if (!labelArg)
      labelArg = labelForWorktree({ exec, harness: config.harness, dir: repo, branch });
  }

  // The label is the single source of every derived name. It is never the prompt.
  const label = sanitizeLabel({
    text: labelArg || timestampLabel((options.now ?? (() => new Date()))()),
    max: labelMax,
  });
  if (!label)
    throw new SessionsError(
      `label '${labelArg}' sanitizes to nothing — use one with letters or digits`
    );
  // A phase number describes the path to the change, not the change; it belongs in the planning
  // doc, not in a branch name or a session list. Warn rather than refuse — an
  // unattended launch should not be blocked on a naming nit at 02:00.
  if (/[Pp]hase[-_]?[0-9]/.test(label))
    io.err(
      `sessions: label "${label}" carries phase language — name it after the work, not the plan step\n`
    );

  const session = worktreeSessionFor(label);
  // Validate every derived name BEFORE anything is written. tmux only rejects a bad session name
  // at `new-session`, which runs after `git worktree add` — so checking here is what keeps a
  // naming mistake from costing a manual cleanup.
  if (!/^[A-Za-z0-9_-]+$/.test(session))
    throw new SessionsError(`tmux would reject the session name '${session}'`);
  // The harness's own place for worktrees, which it keeps out of git.
  const worktreePath = options.path
    ? resolve(cwd, options.path)
    : join(repo, config.harness.worktreeRoot, label);

  if (hasSession({ exec, name: session })) {
    const at = sessionPath({ exec, target: session });
    if (at && resolvedPath(at) === resolvedPath(worktreePath) && existsSync(worktreePath)) {
      const pid = panePid({ exec, target: session });
      left({
        context,
        text: `already running ${session}${paren(`pid ${pid || "-"}`, statusDetail({ status: context.registry.status(pid), agent: context.registry.byPid(pid), cleared: config.harness.cleared({ accounts, registry: context.registry, pid }) }))} — left alone`,
        details: [`in ${worktreePath}`],
      });
      return false;
    }
    throw new SessionsError(
      `tmux session '${session}' already exists${at ? ` (in ${at})` : ""} — pick another --label, or \`sessions stop --label ${label}\` first`
    );
  }
  if (pr) {
    if (pr.state !== "OPEN")
      throw new SessionsError(
        `PR #${options.pr} is ${pr.state} — a teammate review needs an open PR`
      );
    if (
      exec.run({
        command: "git",
        args: ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
        cwd: repo,
      }).code === 0
    )
      throw new SessionsError(
        `review branch ${branch} already exists — a follow-up round resumes its worktree: \`sessions resume --dir ${options.repo} --label <its label>\``
      );
    if (!options.dry) {
      const env = { ...config.env, GIT_TERMINAL_PROMPT: "0" };
      if (
        exec.run({
          command: "git",
          args: ["fetch", "--quiet", "origin", `pull/${options.pr}/head`],
          cwd: repo,
          env,
        }).code !== 0
      )
        throw new SessionsError(`could not fetch pull/${options.pr}/head from origin`);
      if (
        exec.run({ command: "git", args: ["cat-file", "-e", `${pr.oid}^{commit}`], cwd: repo })
          .code !== 0
      )
        throw new SessionsError(`PR head ${pr.oid} is not in ${repoName} after the fetch`);
    }
    if (!options.brief && !prompt)
      prompt = `Review ${repoName} PR #${options.pr} with the review:branch-review skill in teammate-PR mode: run the generation phase. Teammate-PR step 1 is already done: this worktree is on the local review branch ${branch} at the PR head (${pr.oid.slice(0, 7)}), with pushRemote no-push set. Never push.`;
  }

  // Resolved before anything is written, so an unknown name costs nothing. A fresh worktree has
  // nothing remembered, so it is --account or the repo's.
  const choice = resolveAccount({ accounts, exec, explicit: options.account, dir: repo });
  if (!choice.ok) throw new SessionsError(choice.error);
  const account = choice.account;

  // The branch is the label itself, so it pushes under the name it has locally: a prefixed
  // default made agents push the bare name instead, splitting local from remote.
  // A repo can still set a prefix with `git config sessions.branchPrefix`.
  if (!branch)
    branch = (gitConfig({ exec, dir: repo, key: "sessions.branchPrefix" }) ?? "") + label;
  if (
    exec.run({ command: "git", args: ["check-ref-format", "--branch", branch], cwd: repo }).code !==
    0
  )
    throw new SessionsError(`invalid branch name: ${branch}`);
  const remoteName = options.name || label;
  const taken =
    options.checkout !== undefined
      ? existingBranch({ context, repo, branch, noFetch: options.noFetch, dry: options.dry })
      : undefined;
  const base =
    taken?.from ||
    options.base ||
    pr?.oid ||
    resolveBase({ context, repo, noFetch: options.noFetch, dry: options.dry });
  // Rollback deletes only a branch this start created: never one that was already here.
  const ownBranch = taken?.local ? "" : branch;

  if (existsSync(worktreePath))
    throw new SessionsError(
      `worktree path already exists: ${worktreePath} — \`sessions resume --path ${worktreePath}\` puts a session in it, or pick another --label`
    );
  if (
    !taken &&
    exec.run({
      command: "git",
      args: ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      cwd: repo,
    }).code === 0
  )
    throw new SessionsError(
      `branch ${branch} already exists — \`--checkout ${branch}\` takes it over, or pick another --branch/--label`
    );
  // Without a prefix a label can name someone else's branch. Checked against origin as last
  // fetched, which is no network call and catches every branch a fetch has ever seen.
  if (
    !taken &&
    !pr &&
    exec.run({
      command: "git",
      args: ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`],
      cwd: repo,
    }).code === 0
  )
    throw new SessionsError(
      `branch ${branch} already exists on origin — \`--checkout ${branch}\` takes it over, or pick another --branch/--label`
    );

  // A brief is copied INTO the worktree and pointed at by a RELATIVE path. Pointing at the
  // original instead means the session's first act is a read outside its own cwd, which stalls it
  // on a permission dialog (verified: the first real session sat at `waitingFor: dialog open`).
  // The on-disk copy also outlives a compaction, so an overnight session can re-read its brief.
  const brief = config.harness.briefPath;
  const briefDestination = options.brief ? join(worktreePath, brief) : "";
  if (options.brief) prompt = `Read ${brief} — that is your full task brief — then carry it out.`;

  const argv = worktreeLaunch({
    config,
    accounts,
    account,
    name: remoteName,
    continueConversation: false,
    extra: options.extra,
    prompt,
  });
  // Only with a map, so a map-less plan and summary read as they always did.
  const accountDetail = accounts.implicit ? "" : `account ${account}`;
  const accountLine = accounts.implicit ? [] : [`account   ${account}   (${choice.from})`];

  if (options.dry) {
    done({
      context,
      text: `would start ${session}${paren(accountDetail)}`,
      details: [
        `repo      ${repo}`,
        ...(pr ? [`pr        #${options.pr} (${pr.head}), review branch never pushed`] : []),
        ...(taken ? [`checkout  ${taken.describe}`, ...taken.notes] : [`base      ${base}`]),
        `branch    ${branch}`,
        `worktree  ${worktreePath}`,
        `name      ${remoteName}`,
        ...accountLine,
        `brief     ${options.brief ? `${options.brief} -> ${briefDestination}` : "(none)"}`,
        `install   ${options.install ?? "(none)"}`,
        ...(hookState(config.worktreeCreatedHook) === "absent"
          ? []
          : [`hook      ${tilde({ config, path: config.worktreeCreatedHook })}`]),
        `command   ${argvLine(argv)}`,
      ],
    });
    return true;
  }

  mkdirSync(dirname(worktreePath), { recursive: true });
  // -q: the checkout progress meter goes to stderr and would spray hundreds of lines over the
  // summary. --no-track: branching off a remote-tracking ref would otherwise set upstream to
  // origin/<default>, making `git status` report ahead/behind against main and turning `git pull`
  // into "merge main into this branch". --lock: the worktree lands in the harness's own managed
  // directory, which it may sweep for stale worktrees and delete out from under a live session;
  // the reason string is what makes the lock stick — see the harness's lockReason first.
  const lock = ["--lock", "--reason", config.harness.lockReason(session)];
  const addArgs = taken?.local
    ? // The branch is checked out as it stands: no new ref, and its upstream left as it was.
      ["worktree", "add", "-q", ...lock, worktreePath, branch]
    : taken
      ? // Only on origin: a local branch tracking it, so push and pull reach the existing PR.
        ["worktree", "add", "-q", ...lock, "--track", "-b", branch, worktreePath, taken.from]
      : ["worktree", "add", "-q", "--no-track", ...lock, "-b", branch, worktreePath, base];
  const add = exec.run({ command: "git", args: addArgs, cwd: repo });
  if (add.code !== 0)
    throw new SessionsError(`git worktree add failed: ${add.stderr.trim() || `exit ${add.code}`}`);

  // From here on a failure has a worktree on disk to clean up (see rollbackStart). A review
  // branch is never pushed: with pushRemote set to a name that is no remote, a stray `git push`
  // fails loudly instead of landing on the teammate's PR. (rollback's `branch -D` drops this
  // config section with the branch.)
  if (
    pr &&
    exec.run({
      command: "git",
      args: ["config", `branch.${branch}.pushRemote`, "no-push"],
      cwd: repo,
    }).code !== 0
  ) {
    rollbackStart({ context, repo, worktree: worktreePath, branch: ownBranch });
    throw new SessionsError(
      `could not set branch.${branch}.pushRemote — rolled back the worktree and branch`
    );
  }
  rememberAccount({ context, worktree: worktreePath, account });
  if (options.brief) {
    try {
      mkdirSync(dirname(briefDestination), { recursive: true });
      copyFileSync(briefSource, briefDestination);
    } catch {
      rollbackStart({ context, repo, worktree: worktreePath, branch: ownBranch });
      throw new SessionsError(
        `could not copy the brief to ${briefDestination} — rolled back the worktree and branch`
      );
    }
  }
  // Before --install, since what the hook lays down (an .npmrc, an .env) can be what install needs.
  runWorktreeCreated({ context, worktree: worktreePath, repo, account, label, branch });
  // A fresh worktree has none of what git ignores, dependencies included. The command is the
  // repo's own, as its docs give it: package managers differ, and so does what a repo calls its
  // install step. Never fatal: a session that starts and installs for itself beats one that never
  // starts.
  if (options.install) {
    io.err(`sessions: ${options.install} in ${worktreePath}\n`);
    const result = exec.run({
      command: "sh",
      args: ["-c", options.install],
      cwd: worktreePath,
      env: config.env,
    });
    if (result.code !== 0) {
      io.err(
        `sessions: --install failed (exit ${result.code}) — the session will need to run it\n`
      );
      for (const line of outputTail({ result })) io.err(`  ${line}\n`);
    }
  }

  config.harness.prepareWorktree({ context, worktree: worktreePath, account, session });
  if (
    exec.run({
      command: "tmux",
      args: ["new-session", "-d", "-s", session, "-c", worktreePath, ...argv],
    }).code !== 0
  ) {
    rollbackStart({ context, repo, worktree: worktreePath, branch: ownBranch });
    throw new SessionsError(
      `tmux new-session failed for '${session}' — rolled back the worktree and branch`
    );
  }
  // The worktree stays when the session dies at once: it is set up and locked, and what usually needs
  // fixing is a forwarded flag, so the retry is a resume into it rather than a fresh start.
  const again = [
    "sessions resume --path",
    shQuote(worktreePath),
    ...(prompt ? ["--prompt", shQuote(prompt)] : []),
    ...(options.extra.length ? ["--", ...options.extra.map(shQuote)] : []),
  ].join(" ");
  launched({ context, launch: { session, dir: worktreePath, argv, retry: again } });
  if (checkLaunches(context).length)
    throw new SessionsError(
      `${session} did not stay up — its worktree is kept at ${worktreePath} (\`sessions reap --path ${worktreePath}\` removes it)`
    );
  // So `resume --all` finds this worktree after a reboot even when no root reaches the repo.
  rosterKeepForWorktrees({ file: config.rosterFile, dir: repo });
  done({
    context,
    text: `started ${session}${paren(accountDetail)}`,
    details: [
      `repo      ${repoName} (${taken ? taken.describe : `${base} -> ${branch}`})`,
      ...(taken?.notes ?? []),
      `worktree  ${worktreePath}`,
      `name      ${remoteName}   (remote access and ${config.harness.name}'s session list)`,
      ...accountLine,
      ...(options.brief ? [`brief     ${brief}`] : []),
    ],
  });
  return true;
}

// ── resume ──────────────────────────────────────────────────────────────────

/** Whether `typed` names this worktree: its path, its directory name, or the label its branch gives. */
export function worktreeNamed({
  context,
  worktree,
  typed,
}: {
  context: Context;
  worktree: Worktree;
  typed: string;
}): boolean {
  if (worktree.path === typed || basename(worktree.path) === typed) return true;
  const label = labelForWorktree({
    exec: context.exec,
    harness: context.config.harness,
    dir: worktree.path,
    branch: worktree.branch,
  });
  return label === typed || label === sanitizeLabel({ text: typed });
}

export interface WorktreeSelection {
  /** Every linked worktree of every repo on the roster or under a root. */
  all: boolean;
  /** Repos named by --dir. */
  repos: string[];
  /** Worktrees named by --label: matched by label, directory name or path within the repo. */
  labels: string[];
  /** Worktrees named by --path, wherever they live. */
  paths: string[];
}

/**
 * The linked worktrees a resume means, deduplicated by path.
 *
 * A worktree is a target wherever it lives — hand-made ones included, since people set them up
 * outside the tool "for various reasons (staging files, etc)" and still want the session attached.
 */
export function selectWorktrees({
  context,
  selection,
  cwd,
}: {
  context: Context;
  selection: WorktreeSelection;
  cwd?: string;
}): Worktree[] {
  const { exec, config } = context;
  const out: Worktree[] = [];
  const add = (worktree: Worktree) => {
    if (!out.some((other) => resolvedPath(other.path) === resolvedPath(worktree.path)))
      out.push(worktree);
  };
  if (selection.all) {
    for (const repo of gitRepos(config)) worktreesOf({ exec, repo }).forEach(add);
    return out;
  }
  const repos = selection.repos.map((repo) => resolveWorktreeRepo({ context, typed: repo, cwd }));
  const named = ({
    repo,
    worktrees,
    typed,
  }: {
    repo: string;
    worktrees: Worktree[];
    typed: string;
  }): Worktree => {
    const hit = worktrees.find((worktree) => worktreeNamed({ context, worktree, typed }));
    if (!hit)
      throw new SessionsError(
        `no worktree '${typed}' in ${basename(repo)} — \`sessions list\` shows what is on disk`
      );
    return hit;
  };
  for (const path of selection.paths) {
    const dir = resolve(cwd ?? process.cwd(), path);
    if (!isDir(dir) || !existsSync(join(dir, ".git")))
      throw new SessionsError(`${path} is not a git worktree (no .git at ${dir})`);
    const main = repoOfWorktree({ exec, dir });
    if (!main) throw new SessionsError(`${path} is not inside a git repo`);
    if (repos.length && !repos.some((repo) => resolvedPath(repo) === resolvedPath(main)))
      throw new SessionsError(`${path} belongs to ${basename(main)}, not to the --dir named`);
    const hit = worktreesOf({ exec, repo: main }).find(
      (worktree) => resolvedPath(worktree.path) === resolvedPath(dir)
    );
    if (!hit)
      throw new SessionsError(
        `${path} is the main checkout of ${basename(main)}, not a linked worktree — \`sessions resume ${dirFlag({ config, dir: main })}\` is the primary session`
      );
    add(hit);
  }
  // With --path, --label names the session instead of selecting a worktree (see the caller), and
  // --dir only checks the path belongs to it.
  if (!selection.paths.length) {
    for (const repo of repos) {
      const worktrees = worktreesOf({ exec, repo });
      if (!worktrees.length) throw new SessionsError(`${basename(repo)} has no linked worktrees`);
      if (selection.labels.length)
        selection.labels.forEach((typed) => add(named({ repo, worktrees, typed })));
      else worktrees.forEach(add);
    }
  }
  return out;
}

export interface WorktreeResumeOptions {
  reattach: boolean;
  prompt?: string;
  account?: string;
  extra: string[];
  dry: boolean;
  /** Names the session, for one worktree named by --path (otherwise it is derived). */
  labelOverride?: string;
  /** Every worktree of a repo or the machine, rather than ones the person named. */
  sweep: boolean;
}

/**
 * Plan a session for each worktree that has none, continuing its last conversation — or starting
 * fresh when there is none, since continuing with nothing to continue can exit at once
 * (the harness's `canContinue`). A sweep skips one that never had a conversation on any account:
 * another session may have made it for its own use, and a blank session there is only noise.
 * Skips rather than repairs, and always says why, with the
 * command that would clear it: a name already taken, a detached HEAD, a directory whose `.git` link
 * is gone. A worktree already holding a live session is reported and left alone.
 *
 * By default this writes NO git state — nothing created, moved or fetched — and a hand-made
 * worktree's branch and staged files are left as found. `--reattach` is the single opt-in
 * exception, and only for the provably lossless case: a branch sitting on exactly the detached
 * HEAD, so `git checkout <branch>` moves no content. That case is the norm, not an edge: clearing a
 * desktop app's pane detaches its worktree in place. A detached HEAD with no branch on it is never
 * touched either way — naming someone's stranded commits is their call.
 */
export function planResume({
  context,
  candidates,
  prompt,
  labelOverride,
  extra,
  sweep,
  reattach,
  dry,
  account,
}: { context: Context; candidates: Worktree[] } & WorktreeResumeOptions): Planned[] {
  const { exec, config, accounts, registry } = context;
  if (prompt && candidates.length !== 1)
    throw new SessionsError("resume: --prompt needs exactly one worktree");
  if (labelOverride && candidates.length !== 1)
    throw new SessionsError("resume: --label with --path needs exactly one worktree");
  // One read per sweep: a fresh `tmux list-panes` per worktree would cost far more than it finds.
  const table = panes(exec);
  const continueConversation = !extra.some((arg) => arg === "--resume" || arg === "-r");
  const claimed = new Set<string>();
  // A session already running here goes by its own name, whatever label the branch would give.
  const sessionAt = new Map<string, string>();
  for (const session of listSessions({ exec, prefix: WORKTREE_PREFIX }))
    sessionAt.set(resolvedPath(sessionPath({ exec, target: session })), session);
  const usable = (session: string) => /^[A-Za-z0-9_-]+$/.test(session);

  return candidates.map((worktree) => {
    const nameFor = (branch: string) =>
      labelOverride
        ? sanitizeLabel({ text: labelOverride })
        : labelForWorktree({ exec, harness: config.harness, dir: worktree.path, branch });
    const first = nameFor(worktree.branch);
    const running = sessionAt.get(resolvedPath(worktree.path));
    const keyed =
      running ??
      (first && usable(worktreeSessionFor(first)) ? worktreeSessionFor(first) : worktree.path);

    const run = (): Outcome => {
      let branch = worktree.branch;
      let label = first;
      let session = worktreeSessionFor(label);
      /** What the headline cannot say: a reattach, which happened before the launch. */
      const details: string[] = [];
      const who = () => (label && usable(session) ? session : worktree.path);
      const held = () => running ?? who();

      if (!existsSync(join(worktree.path, ".git")))
        return refused({
          context,
          session: who(),
          reason:
            "residue, no .git link — inspect and remove it by hand, then `git worktree prune`",
        });
      // Occupancy is checked BEFORE the detached handling below, which is the only part of this
      // that can write anything: a worktree someone is working in must not be touched, even by an
      // operation that is safe on an idle one. Matching on cwd rather than tmux state is what sees
      // a session this tool did not start — a desktop pane has no tmux session at all.
      const occupant = occupantAt({
        exec,
        registry,
        dir: worktree.path,
        harness: config.harness,
        table,
      });
      // A primary that entered this worktree is named as itself: a wts- name here would be a
      // session that does not exist, and resuming one beside it would put two sessions in it.
      if (occupant?.ours && occupant.ours !== running)
        return left({
          context,
          text: `already running ${occupant.ours} in worktree ${first || worktree.path}${paren(`pid ${occupant.pid || "-"}`, registry.status(occupant.pid))} — left alone`,
        });
      if (occupant && registry.isRegistered(occupant.pid)) {
        // The same detail a primary's "already running" line carries: status, not name.
        const status = statusDetail({
          status: registry.status(occupant.pid),
          agent: registry.byPid(occupant.pid),
          cleared: config.harness.cleared({ accounts, registry, pid: occupant.pid }),
        });
        return left({
          context,
          text: `already running ${held()}${paren(`pid ${occupant.pid}`, status)} — left alone`,
        });
      }
      if (occupant)
        return left({
          context,
          text: `already running ${held()}${paren(`tmux session ${occupant.name}`, "not registered yet")} — left alone`,
        });
      if (
        sweep &&
        continueConversation &&
        !prompt &&
        !accounts.list.some((account) =>
          config.harness.canContinue({
            accounts,
            account: account.name,
            dir: worktree.path,
            want: true,
          })
        )
      )
        return refused({
          context,
          session: who(),
          reason: `no conversation to resume — \`sessions resume --path ${worktree.path}\` starts a fresh one`,
        });
      if (!branch) {
        const at = branchPointingAt({ exec, dir: worktree.path });
        const sha = worktree.head.slice(0, 7);
        if (!at)
          return refused({
            context,
            session: who(),
            reason: `detached at ${sha}, on no branch — \`git branch <name> ${sha}\` first`,
          });
        if (!reattach)
          return refused({
            context,
            session: who(),
            reason: `detached at ${sha} — \`git checkout ${at}\` reattaches it, or pass --reattach`,
          });
        if (dry) details.push(`would reattach to ${at}`);
        else if (
          exec.run({ command: "git", args: ["checkout", "--quiet", at], cwd: worktree.path })
            .code === 0
        )
          details.push(`reattached to ${at}`);
        else
          // The realistic cause is the branch being checked out in some other worktree, which git
          // refuses and is right to.
          return refused({
            context,
            session: who(),
            reason: `could not check out ${at} — is it checked out elsewhere?`,
          });
        branch = at;
        label = nameFor(branch);
        session = worktreeSessionFor(label);
      }
      const how = `\`sessions resume --path ${worktree.path} --label <name>\``;
      if (!label || !usable(session))
        return refused({
          context,
          session: worktree.path,
          reason: `derives no usable session name — name it with ${how}`,
          details: details,
        });
      if (hasSession({ exec, name: session }))
        return refused({
          context,
          session,
          reason: `tmux session ${session} is taken — name this one differently with ${how}`,
          details: details,
        });
      if (claimed.has(label))
        return refused({
          context,
          session,
          reason: `another worktree claimed ${session} this run — name this one with ${how}`,
          details: details,
        });
      // A remembered account the map no longer has is skipped like any other unresumable worktree,
      // never launched on some other account instead.
      const choice = resolveAccount({
        accounts,
        exec,
        explicit: account,
        remembered: worktreeAccount({ exec, worktree: worktree.path }),
        rememberedFrom: ACCOUNT_SOURCE,
        dir: worktree.path,
      });
      if (!choice.ok) return refused({ context, session, reason: choice.error, details: details });
      const accountDetail = accounts.implicit ? "" : `account ${choice.account}`;
      const argv = worktreeLaunch({
        config,
        accounts,
        account: choice.account,
        name: label,
        continueConversation: config.harness.canContinue({
          accounts,
          account: choice.account,
          dir: worktree.path,
          want: continueConversation,
        }),
        extra,
        prompt,
      });
      if (dry) {
        claimed.add(label);
        return done({
          context,
          text: `would resume ${session}${paren(accountDetail)}`,
          details: [
            ...details,
            `in ${worktree.path}, branch ${branch}`,
            ...hookPlan({ context, worktree: worktree.path }),
            argvLine(argv),
          ],
        });
      }
      const repo = repoOfWorktree({ exec, dir: worktree.path });
      if (repo)
        runWorktreeCreated({
          context,
          worktree: worktree.path,
          repo,
          account: choice.account,
          label,
          branch,
        });
      config.harness.prepareWorktree({
        context,
        worktree: worktree.path,
        account: choice.account,
        session,
      });
      const result = exec.run({
        command: "tmux",
        args: ["new-session", "-d", "-s", session, "-c", worktree.path, ...argv],
      });
      const retry = `sessions resume --path ${worktree.path}${labelOverride ? ` --label ${labelOverride}` : ""}`;
      if (result.code !== 0)
        return failed({
          context,
          session,
          what: `tmux new-session failed: ${tmuxWhy(result)}`,
          retry,
        });
      launched({ context, launch: { session, dir: worktree.path, argv, retry } });
      rememberAccount({ context, worktree: worktree.path, account: choice.account });
      claimed.add(label);
      return done({ context, text: `resumed ${session}${paren(accountDetail)}`, details: details });
    };
    return { session: keyed, dir: worktree.path, run };
  });
}

// ── stop / restart ──────────────────────────────────────────────────────────

/** The live `wts-` sessions — what `--all` means for stop and restart. */
export const runningWorktreeSessions = (context: Context) =>
  listSessions({ exec: context.exec, prefix: WORKTREE_PREFIX });

/**
 * The sessions `--label` names, as `wts-<label>`. A label never carries the prefix itself, so a
 * name that starts `wts-` is refused rather than guessed at — and a `ps-` session cannot be
 * reached by any spelling, since the prefix is always put in front. With `--dir`, the session's
 * worktree must belong to one of those repos.
 */
export function sessionsForLabels({
  context,
  labels,
  repos,
  cwd,
}: {
  context: Context;
  labels: string[];
  repos: string[];
  cwd?: string;
}) {
  const mains = repos.map((repo) =>
    resolvedPath(resolveWorktreeRepo({ context, typed: repo, cwd }))
  );
  return labels.map((label) => {
    if (label.startsWith(`${WORKTREE_PREFIX}-`))
      throw new SessionsError(
        `--label takes the label without its prefix — '${label.slice(WORKTREE_PREFIX.length + 1)}', not '${label}'`
      );
    const session = worktreeSessionFor(label);
    if (mains.length && hasSession({ exec: context.exec, name: session })) {
      const at = sessionPath({ exec: context.exec, target: session });
      const main = at && isDir(at) ? repoOfWorktree({ exec: context.exec, dir: at }) : undefined;
      if (!main || !mains.includes(resolvedPath(main)))
        throw new SessionsError(
          `${session} is not a worktree of ${repos.join(", ")}${at ? ` (it runs in ${at})` : ""} — drop --dir to name it by label alone`
        );
    }
    return session;
  });
}

/** A session `killGate` let through: its pane's pid, registry status and starting directory. */
export interface Killable {
  pid: string;
  status: string;
  worktree: string;
}

/**
 * The checks `reap` makes before it kills a worktree session — the same `killCheck` `stop` uses,
 * reported in `reap`'s own words. A name with no session is a note. Returns "absent" or "skipped"
 * when there is nothing to kill.
 */
export function killGate({
  context,
  session,
  force,
}: {
  context: Context;
  session: string;
  force: boolean;
}): Killable | "absent" | "skipped" {
  assertWorktreeSession(session);
  const check = killCheck({ context, session, force });
  if (check.kind === "absent") {
    info({ context, text: `${session} has no session` });
    return "absent";
  }
  if (check.kind === "refused") {
    skip({ context, text: `${session} — ${check.why}` });
    return "skipped";
  }
  return {
    pid: check.pid,
    status: check.status,
    worktree: sessionPath({ exec: context.exec, target: session }),
  };
}

/** Kill a session `killGate` let through. A failed kill ends the run: nothing after it is safe. */
export function killWorktreeSession({ context, session }: { context: Context; session: string }) {
  assertWorktreeSession(session);
  killSession({ context, session });
}

/** Plan a stop for each worktree session, leaving its worktree. */
export function planStopWorktrees({
  context,
  sessions,
  ...options
}: {
  context: Context;
  sessions: string[];
  force: boolean;
  dry: boolean;
}): Planned[] {
  return sessions.map((session): Planned => {
    assertWorktreeSession(session);
    return { session, run: () => stopSession({ context, session, ...options }) };
  });
}

/**
 * Plan a restart for each session: kill it and bring it straight back up in the same worktree,
 * under the same name, resuming its conversation — the way to roll sessions onto a new CLI build,
 * since a running one keeps executing the build it launched with. It writes NO git state: the
 * worktree exists, its branch is checked out and its lock stays as it was.
 *
 * Every refusal is found here, before anything is killed. One is absolute, and --force does not
 * override it: a session whose worktree is GONE. Those are real — a harness's stale-worktree
 * sweep deleted two out from under live sessions — and there is no directory to launch into. The
 * conversation is not what is at risk when the harness keys its transcripts by the path string, as
 * Claude Code's do: recreating the worktree at the same path and restarting picks it back up. What is lost with the directory is anything uncommitted that was sitting in it.
 */
export function planRestartWorktrees({
  context,
  sessions,
  prompt,
  account,
  extra,
  force,
  dry,
}: {
  context: Context;
  sessions: string[];
  force: boolean;
  dry: boolean;
  account?: string;
  prompt?: string;
  extra: string[];
}): Planned[] {
  const { exec, config, accounts, registry } = context;
  if (prompt && sessions.length !== 1)
    throw new SessionsError("restart: --prompt needs exactly one target");
  // An explicit account the map lacks is a typo, and no session should be touched for it.
  if (account && sessions.length) {
    const choice = resolveAccount({ accounts, exec, explicit: account, dir: config.home });
    if (!choice.ok) throw new SessionsError(choice.error);
  }
  // Always continues: a restart that drops the conversation is a reset nobody asks for. An
  // explicit --resume after -- names the conversation itself, and conflicts with --continue.
  const continueConversation = !extra.some((arg) => arg === "--resume" || arg === "-r");
  return sessions.map((session): Planned => {
    assertWorktreeSession(session);
    const no = ({
      reason,
      dir,
      details = [],
    }: {
      reason: string;
      dir?: string;
      details?: string[];
    }): Planned => ({
      session,
      dir,
      run: () => refused({ context, session, reason, details: details }),
    });
    if (!hasSession({ exec, name: session })) return no({ reason: "no such session" });
    const worktree = sessionPath({ exec, target: session });
    // Checked before status and before --force, because no amount of forcing conjures the
    // directory back.
    if (!worktree || !isDir(worktree))
      return no({
        reason: `worktree gone (${worktree || "unknown"})`,
        details: [
          "recreate it on its branch (git worktree add --lock --reason …), then restart",
          "the transcript survives in projects/ under its account folder; anything uncommitted in the directory does not",
        ],
      });
    if (!existsSync(join(worktree, ".git")))
      return no({
        reason: `${worktree} has no .git link (residue, not a worktree)`,
        dir: worktree,
      });
    const pid = panePid({ exec, target: session });
    // Before the busy check, so an unknown name refuses without killing anything. What the
    // worktree remembers comes first; a session from before there was a map remembers nothing,
    // and the account it is running on is the right one to bring it back on.
    const was = accounts.implicit ? "" : (registry.accountOf(pid) ?? "");
    let remembered = worktreeAccount({ exec, worktree });
    let from = ACCOUNT_SOURCE;
    if (!remembered && was) {
      remembered = was;
      from = "the running session";
    }
    const choice = resolveAccount({
      accounts,
      exec,
      explicit: account,
      remembered,
      rememberedFrom: from,
      dir: worktree,
    });
    if (!choice.ok) return no({ reason: choice.error, dir: worktree });
    const check = killCheck({ context, session, force: force, then: " to restart anyway" });
    if (check.kind === "refused") return no({ reason: check.why, dir: worktree });
    const status = registry.status(pid);
    // The session name IS the identity being preserved — which is what separates this from resume,
    // where the label is re-derived from the branch. A session renamed to its ticket comes back
    // under that ticket.
    const argv = worktreeLaunch({
      config,
      accounts,
      account: choice.account,
      name: labelOf(session),
      continueConversation: config.harness.canContinue({
        accounts,
        account: choice.account,
        dir: worktree,
        want: continueConversation,
      }),
      extra,
      prompt,
    });
    // A move reappears under the other subscription's Remote Control, and its conversation stays
    // behind by construction: transcripts are per account.
    const moved =
      was && was !== choice.account
        ? [moveNote({ was, to: choice.account, continueConversation })]
        : [];
    const run = (): Outcome => {
      const previousProcess = paren(`${dry ? "" : "was "}pid ${pid || "-"}`, status);
      if (dry)
        return done({
          context,
          text: `would restart ${session}${previousProcess}`,
          details: [`in ${worktree}`, ...hookPlan({ context, worktree }), ...moved, argvLine(argv)],
        });
      // Before the kill, so a hook that hangs does not leave the session down.
      const repo = repoOfWorktree({ exec, dir: worktree });
      const at = branchAt({ exec, dir: worktree });
      if (repo)
        runWorktreeCreated({
          context,
          worktree,
          repo,
          account: choice.account,
          label: labelOf(session),
          branch: at === "HEAD" || at === "?" ? "" : at,
        });
      exec.run({ command: "tmux", args: ["kill-session", "-t", `=${session}`] });
      config.harness.prepareWorktree({ context, worktree, account: choice.account, session });
      // tmux tears the session down synchronously, so the name is free by here.
      const result = exec.run({
        command: "tmux",
        args: ["new-session", "-d", "-s", session, "-c", worktree, ...argv],
      });
      if (result.code !== 0)
        return failed({
          context,
          session,
          what: `killed, but it did not come back up: ${tmuxWhy(result)}`,
          retry: `sessions resume --path ${worktree}`,
        });
      launched({
        context,
        launch: { session, dir: worktree, argv, retry: `sessions resume --path ${worktree}` },
      });
      rememberAccount({ context, worktree, account: choice.account });
      return done({ context, text: `restarted ${session}${previousProcess}`, details: moved });
    };
    return { session, dir: worktree, run };
  });
}
