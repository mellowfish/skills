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
import fs from "node:fs";
import path from "node:path";
import { resolveAccount } from "./accounts.ts";
import { SessionsError, WORKTREE_PREFIX } from "./config.ts";
import { output, outputTail } from "./exec.ts";
import { branchAt, dirFlag, gitRepos, resolveFolder, tilde } from "./folders.ts";
import { hookPlan, hookState, runWorktreeCreated } from "./hook.ts";
import { type Ctx, killCheck, killSession, shQuote, stopSession } from "./primary.ts";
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
  ACCT_SRC,
  LABEL_MAX,
  type Wt,
  branchPointingAt,
  gitConfig,
  labelForWorktree,
  norm,
  rememberAccount,
  repoOfWorktree,
  repoShortName,
  resolveBase,
  rollbackStart,
  sanitizeLabel,
  timestampLabel,
  worktreeAccount,
  worktreesOf,
  wtLaunch,
} from "./worktree-support.ts";

/** The tmux session for a label. Derivable from the label alone: it is the authorization boundary. */
export const wtSessFor = (label: string) => `${WORKTREE_PREFIX}-${label}`;
const labelOf = (sess: string) => sess.slice(WORKTREE_PREFIX.length + 1);

/** The prefix guard: the one thing a kill or a launch must never get wrong. */
export function assertWorktreeSession(sess: string) {
  if (!sess.startsWith(`${WORKTREE_PREFIX}-`))
    throw new SessionsError(`refusing '${sess}' — not a ${WORKTREE_PREFIX}-* session`);
}

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** The main checkout of whatever directory a caller named: itself, or the repo a worktree links to. */
export function mainCheckout(ctx: Ctx, dir: string): string {
  if (isDir(path.join(dir, ".git"))) return dir;
  return repoOfWorktree(ctx.exec, dir) ?? dir;
}

/**
 * What a caller typed for `--dir` on a worktree call, as a main checkout. A folder that is not a
 * git repo is refused, since worktrees are git's: its primary session needs none.
 */
export function resolveWorktreeRepo(ctx: Ctx, typed: string, cwd?: string): string {
  const { dir } = resolveFolder(ctx.cfg, typed, cwd);
  if (!isGit(dir))
    throw new SessionsError(
      `${tilde(ctx.cfg, dir)} is not a git repo, so it has no worktrees — \`sessions start --dir ${typed}\` runs its primary session, which needs none`
    );
  return mainCheckout(ctx, dir);
}

/** `branch` as the table shows it: a detached worktree names the branch on its commit, or its sha. */
export function shownBranch(ctx: Ctx, w: Wt): string {
  if (w.branch) return w.branch;
  const at = branchPointingAt(ctx.exec, w.path);
  return `(detached ${at ? `-> ${at}` : w.head.slice(0, 7)})`;
}

const argvLine = (argv: string[]) => argv.map(shQuote).join(" ");

// ── start ───────────────────────────────────────────────────────────────────

export interface WtStartOpts {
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
function existingBranch(
  ctx: Ctx,
  repo: string,
  branch: string,
  o: { noFetch: boolean; dry: boolean }
): Taken {
  const { exec, cfg, io } = ctx;
  if (!o.noFetch && !o.dry) {
    const env = { ...cfg.env, GIT_TERMINAL_PROMPT: "0" };
    const f = exec.run("git", ["fetch", "--quiet", "origin", branch], { cwd: repo, env });
    if (f.code !== 0)
      io.err(`sessions: could not fetch ${branch} from origin — using what is local\n`);
  }
  const has = (ref: string) =>
    exec.run("git", ["show-ref", "--verify", "--quiet", ref], { cwd: repo }).code === 0;
  const local = has(`refs/heads/${branch}`);
  const remote = has(`refs/remotes/origin/${branch}`);
  if (!local && !remote)
    throw new SessionsError(
      `no branch ${branch} in ${path.basename(repo)}, locally or on origin — \`--branch ${branch}\` creates one`
    );
  // `worktreesOf` leaves the main checkout out, and a branch parked there is the usual case.
  const mainBranch =
    output(exec, "git", ["symbolic-ref", "-q", "--short", "HEAD"], { cwd: repo })?.trim() ?? "";
  if (mainBranch === branch)
    throw new SessionsError(
      `${branch} is checked out in the main checkout ${repo} — switch it to another branch there first, then retry`
    );
  const holder = worktreesOf(exec, repo).find((w) => w.branch === branch);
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
      Number(output(exec, "git", ["rev-list", "--count", range], { cwd: repo })?.trim() || 0);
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
export function startWorktree(ctx: Ctx, o: WtStartOpts): boolean {
  const { exec, cfg, accts, io } = ctx;
  const cwd = o.cwd ?? process.cwd();

  if (o.brief && o.prompt) throw new SessionsError("--brief and --prompt are mutually exclusive");
  const briefSrc = o.brief ? path.resolve(cwd, o.brief) : "";
  if (briefSrc && !isFile(briefSrc)) throw new SessionsError(`no such brief file: ${o.brief}`);

  if (o.checkout !== undefined) {
    if (o.pr !== undefined || o.branch || o.base)
      throw new SessionsError(
        "--checkout takes over an existing branch as it stands; drop --branch, --base and --pr"
      );
    if (!o.checkout.trim()) throw new SessionsError("--checkout needs a branch name");
  }

  const repo = resolveWorktreeRepo(ctx, o.repo, cwd);
  const repoName = path.basename(repo);

  // --pr: review a teammate's PR (review:branch-review's teammate-PR mode). Its step 1 is a local
  // `<headRefName>-review` branch at the PR head that can never be pushed, and `branch-review.ts
  // prepare --pr` refuses any other branch name — so the branch is fixed here, not derived from
  // the label, and --branch/--base make no sense alongside it. The head is fetched as
  // pull/<n>/head, which resolves for a fork's PR as well as a branch on origin.
  let pr: { head: string; oid: string; state: string } | undefined;
  let labelArg = o.label;
  let labelMax = LABEL_MAX;
  let branch = o.branch;
  let prompt = o.prompt;
  if (o.pr !== undefined) {
    if (!/^\d+$/.test(o.pr)) throw new SessionsError(`--pr needs a PR number, not '${o.pr}'`);
    if (o.branch || o.base)
      throw new SessionsError("--pr sets the branch and base itself; drop --branch/--base");
    const r = exec.run("gh", ["pr", "view", o.pr, "--json", "headRefName,headRefOid,state"], {
      cwd: repo,
    });
    let j: { headRefName?: string; headRefOid?: string; state?: string } = {};
    try {
      j = JSON.parse(r.stdout);
    } catch {
      // handled below
    }
    if (r.code !== 0 || !j.headRefName || !j.headRefOid)
      throw new SessionsError(
        `gh could not read PR #${o.pr} in ${repoName} — is gh installed and logged in, and is the number right?`
      );
    pr = { head: j.headRefName, oid: j.headRefOid, state: j.state ?? "" };
    branch = `${pr.head}-review`;
    // One ticket's PRs share a head branch across repos, so a label taken from the branch alone
    // collides in the machine-wide tmux and Remote Control namespaces.
    // The repo goes in every time, not only on a collision, so the name never depends on what else
    // is running. The head branch is a name its author chose, so it is never shortened: this
    // label skips the length cap entirely.
    if (!labelArg) {
      labelArg = `${pr.head}-${repoShortName(exec, repo)}-review`;
      labelMax = 0;
    }
  }

  // --checkout: take over a branch that already exists, which is how a session usually picks up
  // someone's — or an earlier session's — unfinished work. The label is the one `resume` would
  // derive from the branch, so the two verbs agree on the session's name afterwards.
  if (o.checkout !== undefined) {
    branch = o.checkout.replace(/^origin\//, "");
    if (!labelArg) labelArg = labelForWorktree(exec, cfg.harness, repo, branch);
  }

  // The label is the single source of every derived name. It is never the prompt.
  const label = sanitizeLabel(
    labelArg || timestampLabel((o.now ?? (() => new Date()))()),
    labelMax
  );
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

  const sess = wtSessFor(label);
  // Validate every derived name BEFORE anything is written. tmux only rejects a bad session name
  // at `new-session`, which runs after `git worktree add` — so checking here is what keeps a
  // naming mistake from costing a manual cleanup.
  if (!/^[A-Za-z0-9_-]+$/.test(sess))
    throw new SessionsError(`tmux would reject the session name '${sess}'`);
  // The harness's own place for worktrees, which it keeps out of git.
  const wtPath = o.path
    ? path.resolve(cwd, o.path)
    : path.join(repo, cfg.harness.worktreeRoot, label);

  if (hasSession(exec, sess)) {
    const at = sessionPath(exec, sess);
    if (at && norm(at) === norm(wtPath) && fs.existsSync(wtPath)) {
      const pid = panePid(exec, sess);
      left(
        ctx,
        `already running ${sess}${paren(`pid ${pid || "-"}`, statusDetail(ctx.reg.status(pid), ctx.reg.byPid(pid), cfg.harness.cleared(accts, ctx.reg, pid)))} — left alone`,
        [`in ${wtPath}`]
      );
      return false;
    }
    throw new SessionsError(
      `tmux session '${sess}' already exists${at ? ` (in ${at})` : ""} — pick another --label, or \`sessions stop --label ${label}\` first`
    );
  }
  if (pr) {
    if (pr.state !== "OPEN")
      throw new SessionsError(`PR #${o.pr} is ${pr.state} — a teammate review needs an open PR`);
    if (
      exec.run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repo })
        .code === 0
    )
      throw new SessionsError(
        `review branch ${branch} already exists — a follow-up round resumes its worktree: \`sessions resume --dir ${o.repo} --label <its label>\``
      );
    if (!o.dry) {
      const env = { ...cfg.env, GIT_TERMINAL_PROMPT: "0" };
      if (
        exec.run("git", ["fetch", "--quiet", "origin", `pull/${o.pr}/head`], { cwd: repo, env })
          .code !== 0
      )
        throw new SessionsError(`could not fetch pull/${o.pr}/head from origin`);
      if (exec.run("git", ["cat-file", "-e", `${pr.oid}^{commit}`], { cwd: repo }).code !== 0)
        throw new SessionsError(`PR head ${pr.oid} is not in ${repoName} after the fetch`);
    }
    if (!o.brief && !prompt)
      prompt = `Review ${repoName} PR #${o.pr} with the review:branch-review skill in teammate-PR mode: run the generation phase. Teammate-PR step 1 is already done: this worktree is on the local review branch ${branch} at the PR head (${pr.oid.slice(0, 7)}), with pushRemote no-push set. Never push.`;
  }

  // Resolved before anything is written, so an unknown name costs nothing. A fresh worktree has
  // nothing remembered, so it is --account or the repo's.
  const c = resolveAccount(accts, exec, { explicit: o.account, dir: repo });
  if (!c.ok) throw new SessionsError(c.error);
  const account = c.account;

  // The branch is the label itself, so it pushes under the name it has locally: a prefixed
  // default made agents push the bare name instead, splitting local from remote.
  // A repo can still set a prefix with `git config sessions.branchPrefix`.
  if (!branch) branch = (gitConfig(exec, repo, "sessions.branchPrefix") ?? "") + label;
  if (exec.run("git", ["check-ref-format", "--branch", branch], { cwd: repo }).code !== 0)
    throw new SessionsError(`invalid branch name: ${branch}`);
  const rcName = o.name || label;
  const taken = o.checkout !== undefined ? existingBranch(ctx, repo, branch, o) : undefined;
  const base =
    taken?.from || o.base || pr?.oid || resolveBase(ctx, repo, { noFetch: o.noFetch, dry: o.dry });
  // Rollback deletes only a branch this start created: never one that was already here.
  const ownBranch = taken?.local ? "" : branch;

  if (fs.existsSync(wtPath))
    throw new SessionsError(
      `worktree path already exists: ${wtPath} — \`sessions resume --path ${wtPath}\` puts a session in it, or pick another --label`
    );
  if (
    !taken &&
    exec.run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repo })
      .code === 0
  )
    throw new SessionsError(
      `branch ${branch} already exists — \`--checkout ${branch}\` takes it over, or pick another --branch/--label`
    );
  // Without a prefix a label can name someone else's branch. Checked against origin as last
  // fetched, which is no network call and catches every branch a fetch has ever seen.
  if (
    !taken &&
    !pr &&
    exec.run("git", ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`], {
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
  const brief = cfg.harness.briefPath;
  const briefDest = o.brief ? path.join(wtPath, brief) : "";
  if (o.brief) prompt = `Read ${brief} — that is your full task brief — then carry it out.`;

  const argv = wtLaunch(cfg, accts, account, rcName, { cont: false, extra: o.extra, prompt });
  // Only with a map, so a map-less plan and summary read as they always did.
  const acctDetail = accts.implicit ? "" : `account ${account}`;
  const acctLine = accts.implicit ? [] : [`account   ${account}   (${c.from})`];

  if (o.dry) {
    done(ctx, `would start ${sess}${paren(acctDetail)}`, [
      `repo      ${repo}`,
      ...(pr ? [`pr        #${o.pr} (${pr.head}), review branch never pushed`] : []),
      ...(taken ? [`checkout  ${taken.describe}`, ...taken.notes] : [`base      ${base}`]),
      `branch    ${branch}`,
      `worktree  ${wtPath}`,
      `name      ${rcName}`,
      ...acctLine,
      `brief     ${o.brief ? `${o.brief} -> ${briefDest}` : "(none)"}`,
      `install   ${o.install ?? "(none)"}`,
      ...(hookState(cfg.worktreeCreatedHook) === "absent"
        ? []
        : [`hook      ${tilde(cfg, cfg.worktreeCreatedHook)}`]),
      `command   ${argvLine(argv)}`,
    ]);
    return true;
  }

  fs.mkdirSync(path.dirname(wtPath), { recursive: true });
  // -q: the checkout progress meter goes to stderr and would spray hundreds of lines over the
  // summary. --no-track: branching off a remote-tracking ref would otherwise set upstream to
  // origin/<default>, making `git status` report ahead/behind against main and turning `git pull`
  // into "merge main into this branch". --lock: the worktree lands in the harness's own managed
  // directory, which it may sweep for stale worktrees and delete out from under a live session;
  // the reason string is what makes the lock stick — see the harness's lockReason first.
  const lock = ["--lock", "--reason", cfg.harness.lockReason(sess)];
  const addArgs = taken?.local
    ? // The branch is checked out as it stands: no new ref, and its upstream left as it was.
      ["worktree", "add", "-q", ...lock, wtPath, branch]
    : taken
      ? // Only on origin: a local branch tracking it, so push and pull reach the existing PR.
        ["worktree", "add", "-q", ...lock, "--track", "-b", branch, wtPath, taken.from]
      : ["worktree", "add", "-q", "--no-track", ...lock, "-b", branch, wtPath, base];
  const add = exec.run("git", addArgs, { cwd: repo });
  if (add.code !== 0)
    throw new SessionsError(`git worktree add failed: ${add.stderr.trim() || `exit ${add.code}`}`);

  // From here on a failure has a worktree on disk to clean up (see rollbackStart). A review
  // branch is never pushed: with pushRemote set to a name that is no remote, a stray `git push`
  // fails loudly instead of landing on the teammate's PR. (rollback's `branch -D` drops this
  // config section with the branch.)
  if (
    pr &&
    exec.run("git", ["config", `branch.${branch}.pushRemote`, "no-push"], { cwd: repo }).code !== 0
  ) {
    rollbackStart(ctx, repo, wtPath, ownBranch);
    throw new SessionsError(
      `could not set branch.${branch}.pushRemote — rolled back the worktree and branch`
    );
  }
  rememberAccount(ctx, wtPath, account);
  if (o.brief) {
    try {
      fs.mkdirSync(path.dirname(briefDest), { recursive: true });
      fs.copyFileSync(briefSrc, briefDest);
    } catch {
      rollbackStart(ctx, repo, wtPath, ownBranch);
      throw new SessionsError(
        `could not copy the brief to ${briefDest} — rolled back the worktree and branch`
      );
    }
  }
  // Before --install, since what the hook lays down (an .npmrc, an .env) can be what install needs.
  runWorktreeCreated(ctx, { wt: wtPath, repo, account, label, branch });
  // A fresh worktree has none of what git ignores, dependencies included. The command is the
  // repo's own, as its docs give it: package managers differ, and so does what a repo calls its
  // install step. Never fatal: a session that starts and installs for itself beats one that never
  // starts.
  if (o.install) {
    io.err(`sessions: ${o.install} in ${wtPath}\n`);
    const r = exec.run("sh", ["-c", o.install], { cwd: wtPath, env: cfg.env });
    if (r.code !== 0) {
      io.err(`sessions: --install failed (exit ${r.code}) — the session will need to run it\n`);
      for (const l of outputTail(r)) io.err(`  ${l}\n`);
    }
  }

  cfg.harness.prepareWorktree(ctx, wtPath, account, sess);
  if (exec.run("tmux", ["new-session", "-d", "-s", sess, "-c", wtPath, ...argv]).code !== 0) {
    rollbackStart(ctx, repo, wtPath, ownBranch);
    throw new SessionsError(
      `tmux new-session failed for '${sess}' — rolled back the worktree and branch`
    );
  }
  // The worktree stays when the session dies at once: it is set up and locked, and what usually needs
  // fixing is a forwarded flag, so the retry is a resume into it rather than a fresh start.
  const again = [
    "sessions resume --path",
    shQuote(wtPath),
    ...(prompt ? ["--prompt", shQuote(prompt)] : []),
    ...(o.extra.length ? ["--", ...o.extra.map(shQuote)] : []),
  ].join(" ");
  launched(ctx, { sess, dir: wtPath, argv, retry: again });
  if (checkLaunches(ctx).length)
    throw new SessionsError(
      `${sess} did not stay up — its worktree is kept at ${wtPath} (\`sessions reap --path ${wtPath}\` removes it)`
    );
  // So `resume --all` finds this worktree after a reboot even when no root reaches the repo.
  rosterKeepForWorktrees(cfg.rosterFile, repo);
  done(ctx, `started ${sess}${paren(acctDetail)}`, [
    `repo      ${repoName} (${taken ? taken.describe : `${base} -> ${branch}`})`,
    ...(taken?.notes ?? []),
    `worktree  ${wtPath}`,
    `name      ${rcName}   (remote access and ${cfg.harness.name}'s session list)`,
    ...acctLine,
    ...(o.brief ? [`brief     ${brief}`] : []),
  ]);
  return true;
}

// ── resume ──────────────────────────────────────────────────────────────────

/** Whether `t` names this worktree: its path, its directory name, or the label its branch gives. */
export function worktreeNamed(ctx: Ctx, w: Wt, t: string): boolean {
  if (w.path === t || path.basename(w.path) === t) return true;
  const label = labelForWorktree(ctx.exec, ctx.cfg.harness, w.path, w.branch);
  return label === t || label === sanitizeLabel(t);
}

export interface WtSelection {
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
export function selectWorktrees(ctx: Ctx, sel: WtSelection, cwd?: string): Wt[] {
  const { exec, cfg } = ctx;
  const out: Wt[] = [];
  const add = (w: Wt) => {
    if (!out.some((x) => norm(x.path) === norm(w.path))) out.push(w);
  };
  if (sel.all) {
    for (const repo of gitRepos(cfg)) worktreesOf(exec, repo).forEach(add);
    return out;
  }
  const repos = sel.repos.map((r) => resolveWorktreeRepo(ctx, r, cwd));
  const named = (repo: string, wts: Wt[], t: string): Wt => {
    const hit = wts.find((w) => worktreeNamed(ctx, w, t));
    if (!hit)
      throw new SessionsError(
        `no worktree '${t}' in ${path.basename(repo)} — \`sessions list\` shows what is on disk`
      );
    return hit;
  };
  for (const p of sel.paths) {
    const dir = path.resolve(cwd ?? process.cwd(), p);
    if (!isDir(dir) || !fs.existsSync(path.join(dir, ".git")))
      throw new SessionsError(`${p} is not a git worktree (no .git at ${dir})`);
    const main = repoOfWorktree(exec, dir);
    if (!main) throw new SessionsError(`${p} is not inside a git repo`);
    if (repos.length && !repos.some((r) => norm(r) === norm(main)))
      throw new SessionsError(`${p} belongs to ${path.basename(main)}, not to the --dir named`);
    const hit = worktreesOf(exec, main).find((w) => norm(w.path) === norm(dir));
    if (!hit)
      throw new SessionsError(
        `${p} is the main checkout of ${path.basename(main)}, not a linked worktree — \`sessions resume ${dirFlag(cfg, main)}\` is the primary session`
      );
    add(hit);
  }
  // With --path, --label names the session instead of selecting a worktree (see the caller), and
  // --dir only checks the path belongs to it.
  if (!sel.paths.length) {
    for (const repo of repos) {
      const wts = worktreesOf(exec, repo);
      if (!wts.length) throw new SessionsError(`${path.basename(repo)} has no linked worktrees`);
      if (sel.labels.length) sel.labels.forEach((t) => add(named(repo, wts, t)));
      else wts.forEach(add);
    }
  }
  return out;
}

export interface WtResumeOpts {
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
export function planResume(ctx: Ctx, cands: Wt[], o: WtResumeOpts): Planned[] {
  const { exec, cfg, accts, reg } = ctx;
  if (o.prompt && cands.length !== 1)
    throw new SessionsError("resume: --prompt needs exactly one worktree");
  if (o.labelOverride && cands.length !== 1)
    throw new SessionsError("resume: --label with --path needs exactly one worktree");
  // One read per sweep: a fresh `tmux list-panes` per worktree would cost far more than it finds.
  const table = panes(exec);
  const cont = !o.extra.some((a) => a === "--resume" || a === "-r");
  const claimed = new Set<string>();
  // A session already running here goes by its own name, whatever label the branch would give.
  const sessAt = new Map<string, string>();
  for (const s of listSessions(exec, WORKTREE_PREFIX)) sessAt.set(norm(sessionPath(exec, s)), s);
  const usable = (sess: string) => /^[A-Za-z0-9_-]+$/.test(sess);

  return cands.map((w) => {
    const nameFor = (branch: string) =>
      o.labelOverride
        ? sanitizeLabel(o.labelOverride)
        : labelForWorktree(exec, cfg.harness, w.path, branch);
    const first = nameFor(w.branch);
    const running = sessAt.get(norm(w.path));
    const keyed = running ?? (first && usable(wtSessFor(first)) ? wtSessFor(first) : w.path);

    const run = (): Outcome => {
      let branch = w.branch;
      let label = first;
      let sess = wtSessFor(label);
      /** What the headline cannot say: a reattach, which happened before the launch. */
      const subs: string[] = [];
      const who = () => (label && usable(sess) ? sess : w.path);
      const held = () => running ?? who();

      if (!fs.existsSync(path.join(w.path, ".git")))
        return refused(
          ctx,
          who(),
          "residue, no .git link — inspect and remove it by hand, then `git worktree prune`"
        );
      // Occupancy is checked BEFORE the detached handling below, which is the only part of this
      // that can write anything: a worktree someone is working in must not be touched, even by an
      // operation that is safe on an idle one. Matching on cwd rather than tmux state is what sees
      // a session this tool did not start — a desktop pane has no tmux session at all.
      const occ = occupantAt(exec, reg, w.path, cfg.harness, table);
      // A primary that entered this worktree is named as itself: a wts- name here would be a
      // session that does not exist, and resuming one beside it would put two sessions in it.
      if (occ?.ours && occ.ours !== running)
        return left(
          ctx,
          `already running ${occ.ours} in worktree ${first || w.path}${paren(`pid ${occ.pid || "-"}`, reg.status(occ.pid))} — left alone`
        );
      if (occ && reg.isRegistered(occ.pid)) {
        // The same detail a primary's "already running" line carries: status, not name.
        const st = statusDetail(
          reg.status(occ.pid),
          reg.byPid(occ.pid),
          cfg.harness.cleared(accts, reg, occ.pid)
        );
        return left(ctx, `already running ${held()}${paren(`pid ${occ.pid}`, st)} — left alone`);
      }
      if (occ)
        return left(
          ctx,
          `already running ${held()}${paren(`tmux session ${occ.name}`, "not registered yet")} — left alone`
        );
      if (
        o.sweep &&
        cont &&
        !o.prompt &&
        !accts.list.some((a) => cfg.harness.canContinue(accts, a.name, w.path, true))
      )
        return refused(
          ctx,
          who(),
          `no conversation to resume — \`sessions resume --path ${w.path}\` starts a fresh one`
        );
      if (!branch) {
        const at = branchPointingAt(exec, w.path);
        const sha = w.head.slice(0, 7);
        if (!at)
          return refused(
            ctx,
            who(),
            `detached at ${sha}, on no branch — \`git branch <name> ${sha}\` first`
          );
        if (!o.reattach)
          return refused(
            ctx,
            who(),
            `detached at ${sha} — \`git checkout ${at}\` reattaches it, or pass --reattach`
          );
        if (o.dry) subs.push(`would reattach to ${at}`);
        else if (exec.run("git", ["checkout", "--quiet", at], { cwd: w.path }).code === 0)
          subs.push(`reattached to ${at}`);
        else
          // The realistic cause is the branch being checked out in some other worktree, which git
          // refuses and is right to.
          return refused(ctx, who(), `could not check out ${at} — is it checked out elsewhere?`);
        branch = at;
        label = nameFor(branch);
        sess = wtSessFor(label);
      }
      const how = `\`sessions resume --path ${w.path} --label <name>\``;
      if (!label || !usable(sess))
        return refused(ctx, w.path, `derives no usable session name — name it with ${how}`, subs);
      if (hasSession(exec, sess))
        return refused(
          ctx,
          sess,
          `tmux session ${sess} is taken — name this one differently with ${how}`,
          subs
        );
      if (claimed.has(label))
        return refused(
          ctx,
          sess,
          `another worktree claimed ${sess} this run — name this one with ${how}`,
          subs
        );
      // A remembered account the map no longer has is skipped like any other unresumable worktree,
      // never launched on some other account instead.
      const c = resolveAccount(accts, exec, {
        explicit: o.account,
        remembered: worktreeAccount(exec, w.path),
        rememberedFrom: ACCT_SRC,
        dir: w.path,
      });
      if (!c.ok) return refused(ctx, sess, c.error, subs);
      const acct = accts.implicit ? "" : `account ${c.account}`;
      const argv = wtLaunch(cfg, accts, c.account, label, {
        cont: cfg.harness.canContinue(accts, c.account, w.path, cont),
        extra: o.extra,
        prompt: o.prompt,
      });
      if (o.dry) {
        claimed.add(label);
        return done(ctx, `would resume ${sess}${paren(acct)}`, [
          ...subs,
          `in ${w.path}, branch ${branch}`,
          ...hookPlan(ctx, w.path),
          argvLine(argv),
        ]);
      }
      const repo = repoOfWorktree(exec, w.path);
      if (repo) runWorktreeCreated(ctx, { wt: w.path, repo, account: c.account, label, branch });
      cfg.harness.prepareWorktree(ctx, w.path, c.account, sess);
      const r = exec.run("tmux", ["new-session", "-d", "-s", sess, "-c", w.path, ...argv]);
      const retry = `sessions resume --path ${w.path}${o.labelOverride ? ` --label ${o.labelOverride}` : ""}`;
      if (r.code !== 0) return failed(ctx, sess, `tmux new-session failed: ${tmuxWhy(r)}`, retry);
      launched(ctx, { sess, dir: w.path, argv, retry });
      rememberAccount(ctx, w.path, c.account);
      claimed.add(label);
      return done(ctx, `resumed ${sess}${paren(acct)}`, subs);
    };
    return { sess: keyed, dir: w.path, run };
  });
}

// ── stop / restart ──────────────────────────────────────────────────────────

/** The live `wts-` sessions — what `--all` means for stop and restart. */
export const runningWorktreeSessions = (ctx: Ctx) => listSessions(ctx.exec, WORKTREE_PREFIX);

/**
 * The sessions `--label` names, as `wts-<label>`. A label never carries the prefix itself, so a
 * name that starts `wts-` is refused rather than guessed at — and a `ps-` session cannot be
 * reached by any spelling, since the prefix is always put in front. With `--dir`, the session's
 * worktree must belong to one of those repos.
 */
export function sessionsForLabels(ctx: Ctx, labels: string[], repos: string[], cwd?: string) {
  const mains = repos.map((r) => norm(resolveWorktreeRepo(ctx, r, cwd)));
  return labels.map((label) => {
    if (label.startsWith(`${WORKTREE_PREFIX}-`))
      throw new SessionsError(
        `--label takes the label without its prefix — '${label.slice(WORKTREE_PREFIX.length + 1)}', not '${label}'`
      );
    const sess = wtSessFor(label);
    if (mains.length && hasSession(ctx.exec, sess)) {
      const at = sessionPath(ctx.exec, sess);
      const main = at && isDir(at) ? repoOfWorktree(ctx.exec, at) : undefined;
      if (!main || !mains.includes(norm(main)))
        throw new SessionsError(
          `${sess} is not a worktree of ${repos.join(", ")}${at ? ` (it runs in ${at})` : ""} — drop --dir to name it by label alone`
        );
    }
    return sess;
  });
}

/** A session `killGate` let through: its pane's pid, registry status and starting directory. */
export interface Killable {
  pid: string;
  st: string;
  wt: string;
}

/**
 * The checks `reap` makes before it kills a worktree session — the same `killCheck` `stop` uses,
 * reported in `reap`'s own words. A name with no session is a note. Returns "absent" or "skipped"
 * when there is nothing to kill.
 */
export function killGate(ctx: Ctx, sess: string, force: boolean): Killable | "absent" | "skipped" {
  assertWorktreeSession(sess);
  const g = killCheck(ctx, sess, force);
  if (g.kind === "absent") {
    info(ctx, `${sess} has no session`);
    return "absent";
  }
  if (g.kind === "refused") {
    skip(ctx, `${sess} — ${g.why}`);
    return "skipped";
  }
  return { pid: g.pid, st: g.st, wt: sessionPath(ctx.exec, sess) };
}

/** Kill a session `killGate` let through. A failed kill ends the run: nothing after it is safe. */
export function killWorktreeSession(ctx: Ctx, sess: string) {
  assertWorktreeSession(sess);
  killSession(ctx, sess);
}

/** Plan a stop for each worktree session, leaving its worktree. */
export function planStopWorktrees(
  ctx: Ctx,
  sessions: string[],
  o: { force: boolean; dry: boolean }
): Planned[] {
  return sessions.map((sess) => {
    assertWorktreeSession(sess);
    return { sess, run: () => stopSession(ctx, sess, o) };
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
export function planRestartWorktrees(
  ctx: Ctx,
  sessions: string[],
  o: { force: boolean; dry: boolean; account?: string; prompt?: string; extra: string[] }
): Planned[] {
  const { exec, cfg, accts, reg } = ctx;
  if (o.prompt && sessions.length !== 1)
    throw new SessionsError("restart: --prompt needs exactly one target");
  // An explicit account the map lacks is a typo, and no session should be touched for it.
  if (o.account && sessions.length) {
    const c = resolveAccount(accts, exec, { explicit: o.account, dir: cfg.home });
    if (!c.ok) throw new SessionsError(c.error);
  }
  // Always continues: a restart that drops the conversation is a reset nobody asks for. An
  // explicit --resume after -- names the conversation itself, and conflicts with --continue.
  const cont = !o.extra.some((a) => a === "--resume" || a === "-r");
  return sessions.map((sess): Planned => {
    assertWorktreeSession(sess);
    const no = (reason: string, dir?: string, subs: string[] = []): Planned => ({
      sess,
      dir,
      run: () => refused(ctx, sess, reason, subs),
    });
    if (!hasSession(exec, sess)) return no("no such session");
    const wt = sessionPath(exec, sess);
    // Checked before status and before --force, because no amount of forcing conjures the
    // directory back.
    if (!wt || !isDir(wt))
      return no(`worktree gone (${wt || "unknown"})`, undefined, [
        "recreate it on its branch (git worktree add --lock --reason …), then restart",
        "the transcript survives in projects/ under its account folder; anything uncommitted in the directory does not",
      ]);
    if (!fs.existsSync(path.join(wt, ".git")))
      return no(`${wt} has no .git link (residue, not a worktree)`, wt);
    const pid = panePid(exec, sess);
    // Before the busy check, so an unknown name refuses without killing anything. What the
    // worktree remembers comes first; a session from before there was a map remembers nothing,
    // and the account it is running on is the right one to bring it back on.
    const was = accts.implicit ? "" : (reg.accountOf(pid) ?? "");
    let rem = worktreeAccount(exec, wt);
    let from = ACCT_SRC;
    if (!rem && was) {
      rem = was;
      from = "the running session";
    }
    const c = resolveAccount(accts, exec, {
      explicit: o.account,
      remembered: rem,
      rememberedFrom: from,
      dir: wt,
    });
    if (!c.ok) return no(c.error, wt);
    const g = killCheck(ctx, sess, o.force, " to restart anyway");
    if (g.kind === "refused") return no(g.why, wt);
    const st = reg.status(pid);
    // The session name IS the identity being preserved — which is what separates this from resume,
    // where the label is re-derived from the branch. A session renamed to its ticket comes back
    // under that ticket.
    const argv = wtLaunch(cfg, accts, c.account, labelOf(sess), {
      cont: cfg.harness.canContinue(accts, c.account, wt, cont),
      extra: o.extra,
      prompt: o.prompt,
    });
    // A move reappears under the other subscription's Remote Control, and its conversation stays
    // behind by construction: transcripts are per account.
    const moved = was && was !== c.account ? [moveNote(was, c.account, cont)] : [];
    const run = (): Outcome => {
      const was_ = paren(`${o.dry ? "" : "was "}pid ${pid || "-"}`, st);
      if (o.dry)
        return done(ctx, `would restart ${sess}${was_}`, [
          `in ${wt}`,
          ...hookPlan(ctx, wt),
          ...moved,
          argvLine(argv),
        ]);
      // Before the kill, so a hook that hangs does not leave the session down.
      const repo = repoOfWorktree(exec, wt);
      const at = branchAt(exec, wt);
      if (repo)
        runWorktreeCreated(ctx, {
          wt,
          repo,
          account: c.account,
          label: labelOf(sess),
          branch: at === "HEAD" || at === "?" ? "" : at,
        });
      exec.run("tmux", ["kill-session", "-t", `=${sess}`]);
      cfg.harness.prepareWorktree(ctx, wt, c.account, sess);
      // tmux tears the session down synchronously, so the name is free by here.
      const r = exec.run("tmux", ["new-session", "-d", "-s", sess, "-c", wt, ...argv]);
      if (r.code !== 0)
        return failed(
          ctx,
          sess,
          `killed, but it did not come back up: ${tmuxWhy(r)}`,
          `sessions resume --path ${wt}`
        );
      launched(ctx, { sess, dir: wt, argv, retry: `sessions resume --path ${wt}` });
      rememberAccount(ctx, wt, c.account);
      return done(ctx, `restarted ${sess}${was_}`, moved);
    };
    return { sess, dir: wt, run };
  });
}
