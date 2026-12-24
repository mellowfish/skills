/**
 * The Claude Code harness: its session registry (`claude agents --json`), transcripts, Remote
 * Control state, CLI build, launch line, account folders and pre-launch preparation. Everything
 * here was checked against a named Claude Code build, given where it matters; nothing outside the
 * harness folder names Claude.
 */
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { type AccountEnv, type Accounts, accountDir, accountEnv, applyEnv } from "../accounts.ts";
import { type Exec, output } from "../exec.ts";
import type { Agent, Registry } from "../registry.ts";
import { capturePane, paneCommand } from "../tmux.ts";
import { resolvedPath } from "../worktreeSupport.ts";
import { writeFileAtomic } from "../writeFile.ts";
import type { Harness, PreparationContext, RemoteState, TurnState } from "./index.ts";

/** The harness, with the binary and record folder the environment names. */
export function claudeCode({ env, home }: { env: NodeJS.ProcessEnv; home: string }): Harness {
  const bin = env.SESSIONS_CLAUDE || join(home, ".local", "bin", "claude");
  // Claude's per-pid session records; empty means every account's `sessions/`.
  const records = env.SESSIONS_RECORDS || "";
  return {
    name: "claude",
    bin,
    marker: "CLAUDE.md",
    briefPath: BRIEF_REL,
    worktreeRoot: WORKTREE_ROOT,
    branchPrefix: "claude/",
    // Desktop shows a restarted session as archived for a couple of minutes, then picks the
    // replacement up on its own (seen 2026-10-05).
    restartNote:
      "Desktop may show restarted sessions as archived for a couple of minutes; most self-heal",
    notRunnable: () =>
      runnable(bin) ? undefined : `claude not executable at ${bin} — set SESSIONS_CLAUDE`,
    stablePath: marketplaceCopy,
    lockReason: worktreeLockReason,
    defaultAccountDir: () => env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    accountEnv: (dir) => configDirEnv({ dir, home }),
    agents: ({ exec, accounts }) => loadAgents({ exec, env, home, bin, accounts }),
    runsIn: ({ exec, pid }) => runsClaude({ exec, pid, claudeBin: bin }),
    launchArgv: (options) => launchArgv({ bin, ...options }),
    canContinue,
    cleared: ({ accounts, registry, pid }) =>
      sessionCleared({ accounts, sessionId: registry.sessionRecord(pid).sessionId }),
    turnMark,
    turnSince,
    remote: remoteControlState,
    sessionVersion,
    installedVersion: (exec) => installedVersion({ exec, claudeBin: bin }),
    recordedName: ({ accounts, dir, prefix }) =>
      recordedName({ dirs: recordDirs({ override: records, accounts }), repoDir: dir, prefix }),
    prepareWorktree({ context, worktree, account, session }) {
      approveIncludes({ context, worktree, account });
      warnUntrusted({ context, dir: worktree, account, session });
    },
    warnUnattended: warnUntrusted,
  };
}

// ── binary and process ──────────────────────────────────────────────────────

function runnable(bin: string): boolean {
  try {
    accessSync(bin, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether this pid's command line runs the claude binary. Read from argv, never from tmux's
 * `pane_current_command`, which claude overwrites with its version string ("2.1.236") and which
 * would misreport every live session as dead.
 */
export function runsClaude({
  exec,
  pid,
  claudeBin,
}: {
  exec: Exec;
  pid: string;
  claudeBin: string;
}): boolean {
  if (!pid) return false;
  return (output({ exec, command: "ps", args: ["-o", "args=", "-p", pid] }) ?? "").includes(
    claudeBin
  );
}

/**
 * The marketplace clone's copy of a launcher installed from a plugin. A plugin runs from
 * `plugins/cache/<marketplace>/<plugin>/<version>/`, a folder per installed version that an update
 * leaves behind for cleanup, so a link into it goes stale; the marketplace's own clone at
 * `plugins/marketplaces/<marketplace>/` keeps its path: an update clones afresh beside it and swaps
 * it in, and one that fails leaves the old clone. Every plugin here is the whole repo
 * (`"source": "./"`), so the path below the version is the same in both. Checked through a real
 * install and update 2026-12-21 on 2.1.354.
 */
export function marketplaceCopy(launcher: string): string | undefined {
  const match = /^(.*\/plugins)\/cache\/([^/]+)\/[^/]+\/[^/]+\/(.+)$/.exec(launcher);
  if (!match) return undefined;
  const copy = join(match[1]!, "marketplaces", match[2]!, match[3]!);
  return existsSync(copy) ? copy : undefined;
}

// ── accounts ────────────────────────────────────────────────────────────────

/**
 * The environment change that puts a process on the account whose config folder is `dir`.
 *
 * For the default folder the variable is REMOVED rather than set to it: with CLAUDE_CONFIG_DIR
 * unset Claude reads ~/.claude.json, and with it set it reads $CLAUDE_CONFIG_DIR/.claude.json — so
 * CLAUDE_CONFIG_DIR=~/.claude is a separate, logged-out install that merely shares the folder.
 * Checked 2026-09-26: `claude auth status` reported the personal login with the variable unset and
 * `loggedIn: false` with it set.
 */
function configDirEnv({ dir, home }: { dir: string; home: string }): AccountEnv {
  if (dir === join(home, ".claude")) return { unset: ["CLAUDE_CONFIG_DIR"], set: {} };
  return { unset: [], set: { CLAUDE_CONFIG_DIR: dir } };
}

// ── registry ────────────────────────────────────────────────────────────────

/**
 * Every account's sessions: one `claude agents --json` per account, each in that account's
 * environment; with no map that is one call in the inherited environment. A failed or malformed
 * call is no sessions.
 */
function loadAgents({
  exec,
  env,
  home,
  bin,
  accounts,
}: {
  exec: Exec;
  env: NodeJS.ProcessEnv;
  home: string;
  bin: string;
  accounts: Accounts;
}): Agent[] {
  const all: Agent[] = [];
  const harness = { accountEnv: (dir: string) => configDirEnv({ dir, home }) };
  for (const account of accounts.list) {
    const out = output({
      exec,
      command: bin,
      args: ["agents", "--json"],
      env: applyEnv({ base: env, change: accountEnv({ accounts, name: account.name, harness }) }),
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(out ?? "[]");
    } catch {
      parsed = [];
    }
    if (!Array.isArray(parsed)) continue;
    for (const entry of parsed)
      if (entry && typeof entry === "object")
        all.push({ ...(entry as Agent), account: account.name });
  }
  return all;
}

/**
 * Where Claude's session records are: the override, else every account's `sessions/`. All of
 * them rather than the launch account's, because the name belongs to the folder — a repo moved to
 * the other account keeps it.
 */
export function recordDirs({
  override,
  accounts,
}: {
  override: string;
  accounts: Accounts;
}): string[] {
  if (override) return [override];
  return accounts.list.map((account) => join(account.dir, "sessions"));
}

/**
 * The display name last seen for a folder's own primary session, from Claude's records. Filtered
 * to tmux sessions under `prefix`, so a Desktop pane or a worktree session that ran in the same
 * directory cannot donate its name. Newest wins. Claude deletes a record when its process exits.
 */
export function recordedName({
  dirs,
  repoDir,
  prefix,
}: {
  dirs: string[];
  repoDir: string;
  prefix: string;
}): string {
  let best: { at: number; name: string } | undefined;
  const want = resolvedPath(repoDir);
  for (const recordDir of dirs) {
    let names: string[];
    try {
      names = readdirSync(recordDir).sort();
    } catch {
      continue;
    }
    for (const entryName of names) {
      if (!entryName.endsWith(".json")) continue;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(readFileSync(join(recordDir, entryName), "utf8"));
      } catch {
        continue;
      }
      if (!record || typeof record.cwd !== "string" || resolvedPath(record.cwd) !== want) continue;
      if (!String(record.tmux ?? "").startsWith(`${prefix}-`)) continue;
      const name = typeof record.name === "string" ? record.name : "";
      if (!name) continue;
      const at = Number(record.updatedAt ?? record.startedAt ?? 0) || 0;
      if (!best || at >= best.at) best = { at, name };
    }
  }
  return best?.name ?? "";
}

// ── launch ──────────────────────────────────────────────────────────────────

/**
 * The claude half of a launch line. `--name` is separate from `--remote-control`: the latter is
 * what Claude Desktop lists, the former what `claude agents --json`, /resume and the terminal
 * title show. Left unset the second is derived from the directory plus a random suffix, so the two
 * disagree and neither can look up the other.
 *
 * A literal `--` goes before the prompt, on every launch. Forwarded args come first, and a variadic
 * claude flag (`--add-dir <directories...>`) otherwise takes the prompt as one more value: the
 * session comes up connected and idle, looking healthy, with no task.
 */
function launchArgv({
  bin,
  name,
  continueConversation,
  extra,
  prompt,
}: {
  bin: string;
  name: string;
  continueConversation: boolean;
  extra: string[];
  prompt?: string;
}): string[] {
  return [
    bin,
    "--remote-control",
    name,
    "--name",
    name,
    ...(continueConversation ? ["--continue"] : []),
    ...extra,
    ...(prompt ? ["--", prompt] : []),
  ];
}

// ── worktrees ───────────────────────────────────────────────────────────────

/** Where `--brief` lands inside the worktree. Relative: the launch prompt points at this string. */
const BRIEF_REL = ".claude/session-brief.md";

/** Claude Desktop's own convention for worktrees, and `.claude/` is already gitignored. */
const WORKTREE_ROOT = ".claude/worktrees";

/**
 * The lock reason a worktree is created under. Its SHAPE is load-bearing.
 *
 * Claude Code runs a `cleanupStaleAgentWorktrees` sweep over `<repo>/.claude/worktrees/*` — exactly
 * where worktree sessions go by default, since that is Desktop's own convention. Anything whose
 * directory mtime is older than its cutoff is a candidate, and the ONLY thing that saves one is the
 * lock. Its keep condition, read out of the 2.1.281 binary (`mayReleaseWorktreeLock`), tests the
 * reason against:
 *
 *   /^claude (?:agent|session) .{1,255} \(pid (\d{1,10})(?: start (.{1,255}))?\)$/
 *
 *   - no lock at all      -> removable
 *   - reason MATCHES      -> removable as soon as that pid is dead
 *   - reason does not     -> kept, indefinitely
 *
 * So the reason has to be one Claude Code would not have written. Do NOT "tidy" it into something
 * starting `claude session …`. It keeps the legacy script's name on purpose: worktrees already on
 * disk carry exactly this string, and a lock must read the same whichever tool took it.
 *
 * This is not belt-and-braces: unlocked, a worktree whose session has been cleared and left quiet
 * ages past the cutoff and is deleted out from under the still-running process. On 2026-09-24 two
 * sessions were found live in directories that no longer existed, with only their pushed branches
 * surviving.
 */
export const worktreeLockReason = (session: string) =>
  `worktree-session: live tmux session ${session}`;

// ── pre-launch ──────────────────────────────────────────────────────────────

/** The `.claude.json` a launch on this account will read. */
export function claudeJsonPath({
  context,
  account,
}: {
  context: PreparationContext;
  account: string;
}): string | undefined {
  const { config, accounts } = context;
  if (accounts.implicit) return join(config.env.CLAUDE_CONFIG_DIR || config.home, ".claude.json");
  const dir = accountDir({ accounts, name: account });
  if (dir === undefined) return undefined;
  return dir === join(config.home, ".claude")
    ? join(config.home, ".claude.json")
    : join(dir, ".claude.json");
}

type ClaudeJson = { projects?: Record<string, Record<string, unknown> | undefined> };

function readClaudeJson(file: string): ClaudeJson | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Pre-approve external CLAUDE.md includes for a worktree, in the `.claude.json` the launch will
 * read. A CLAUDE.md that imports a file from outside the repo, such as a symlinked local context
 * folder, needs approval, and Claude gates those per project directory — a worktree is its own —
 * on `hasClaudeMdExternalIncludesApproved`, read once when the process starts. A worktree with no
 * entry imports none of them, silently: the session runs without that context and nothing says
 * so. Setting it before launch is what makes it land, since nothing after startup re-reads it.
 *
 * Best effort by design: a temp file and an atomic rename, so a failure leaves the file as it was;
 * the running Claude processes merge on write-back rather than clobber. A missing or unreadable
 * file is skipped, not fatal — the session still launches, just without the imports.
 */
export function approveIncludes({
  context,
  worktree,
  account,
}: {
  context: PreparationContext;
  worktree: string;
  account: string;
}) {
  const file = claudeJsonPath({ context, account });
  if (!file) return;
  const parsed = readClaudeJson(file);
  if (!parsed) return;
  if (parsed.projects?.[worktree]?.hasClaudeMdExternalIncludesApproved === true) return;
  parsed.projects = {
    ...parsed.projects,
    [worktree]: {
      ...parsed.projects?.[worktree],
      hasClaudeMdExternalIncludesApproved: true,
      hasClaudeMdExternalIncludesWarningShown: true,
    },
  };
  try {
    writeFileAtomic({
      file,
      content: `${JSON.stringify(parsed, null, 2)}\n`,
      mode: statSync(file).mode,
    });
  } catch {
    // Unwritable: the person approves the includes in the session instead.
  }
}

/**
 * Warn when nothing has trusted the folder. Claude's trust check walks up from the cwd (stopping
 * short of $HOME, whose own trust covers nothing below it), so a worktree inside a trusted
 * checkout inherits its trust with no entry of its own. A repo whose checkout was never opened in
 * Claude has nothing to inherit, and the session sits at "Do you trust this folder?" before
 * reading its brief, unregistered and unreachable by Remote Control (2026-10-23: three days). Only
 * a warning: trusting a folder is the user's call, so this never writes the flag.
 */
export function warnUntrusted({
  context,
  dir,
  account,
  session,
  hint = "trusting the main checkout covers later worktrees",
}: {
  context: PreparationContext;
  dir: string;
  account: string;
  session: string;
  hint?: string;
}) {
  const file = claudeJsonPath({ context, account });
  if (!file) return;
  const parsed = readClaudeJson(file);
  if (!parsed) return;
  let ancestor = dir;
  while (ancestor && ancestor !== "/" && ancestor !== context.config.home) {
    if (parsed.projects?.[ancestor]?.hasTrustDialogAccepted === true) return;
    ancestor = dirname(ancestor);
  }
  context.io.err(
    `sessions: no trusted folder above ${dir} — ${session} will wait at the trust prompt\n`
  );
  context.io.err(`          answer it once with: tmux attach -t ${session} (${hint})\n`);
}

// ── transcripts ─────────────────────────────────────────────────────────────

/**
 * The transcript a session is writing right now, or undefined. Every account's `projects/` is
 * searched: the id is a uuid, so it can only be in one.
 */
export function transcriptOf({
  accounts,
  sessionId,
}: {
  accounts: Accounts;
  sessionId: string;
}): string | undefined {
  if (!sessionId) return undefined;
  for (const { dir } of accounts.list) {
    const projects = join(dir, "projects");
    let entries: string[];
    try {
      entries = readdirSync(projects).sort();
    } catch {
      continue;
    }
    for (const project of entries) {
      const file = join(projects, project, `${sessionId}.jsonl`);
      if (isFile(file)) return file;
    }
  }
  return undefined;
}

/** Claude's `projects/` folder name for a cwd: every non-alphanumeric becomes `-`, long ones cut. */
const projectSlug = (dir: string) => dir.replace(/[^A-Za-z0-9]/g, "-");
const SLUG_MAX = 200;

/**
 * Whether `claude --continue` in `dir`, on the account whose config dir is `accountDir`, has a
 * conversation to pick up. Without one it prints `No conversation found to continue` and exits 1,
 * so the tmux session dies seconds after a launch reported as a success. Checked against the CLI
 * on 2026-12-15: a transcript only counts when it is not `"entrypoint":"sdk-cli"` — a `claude -p`
 * run leaves a transcript that `--continue` ignores — while `cli` and `claude-desktop` both count.
 *
 * Nor does a transcript nothing was said in: a session launched and never prompted leaves one of a
 * few KB, and counting it would bring that blank session back on every `resume --all`.
 */
export function hasConversation({ accountDir, dir }: { accountDir: string; dir: string }): boolean {
  const projects = join(accountDir, "projects");
  const spellings = new Set([dir]);
  try {
    spellings.add(realpathSync(dir));
  } catch {
    // A missing directory has no conversation either way; the launch reports that on its own.
  }
  let names: string[];
  try {
    names = readdirSync(projects);
  } catch {
    return false;
  }
  for (const cwd of spellings) {
    const slug = projectSlug(cwd);
    const hits =
      slug.length > SLUG_MAX
        ? names.filter((name) => name.startsWith(slug.slice(0, SLUG_MAX)))
        : names.filter((name) => name === slug);
    for (const hit of hits) {
      let files: string[];
      try {
        files = readdirSync(join(projects, hit)).filter((name) => name.endsWith(".jsonl"));
      } catch {
        continue;
      }
      for (const name of files) if (interactiveTranscript(join(projects, hit, name))) return true;
    }
  }
  return false;
}

/**
 * `want` (the caller's wish to continue) narrowed to what `--continue` can actually do in `dir` on
 * `account`. Every launch that would pass `--continue` goes through this: a checkout with no
 * conversation starts fresh instead of dying.
 */
export function canContinue({
  accounts,
  account,
  dir,
  want,
}: {
  accounts: Accounts;
  account: string;
  dir: string;
  want: boolean;
}) {
  const home = accountDir({ accounts, name: account });
  return want && home !== undefined && hasConversation({ accountDir: home, dir });
}

/**
 * A transcript whose first entrypoint is anything but `sdk-cli`, and that holds a prompt or a reply.
 * Both are nearly always in the head of the file, so the rest is read only when they are not.
 */
function interactiveTranscript(file: string): boolean {
  let head: string;
  let whole: boolean;
  try {
    const fileDescriptor = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(65536);
      const bytesRead = readSync(fileDescriptor, buffer, 0, buffer.length, 0);
      head = buffer.toString("utf8", 0, bytesRead);
      whole = bytesRead < buffer.length;
    } finally {
      closeSync(fileDescriptor);
    }
  } catch {
    return false;
  }
  const match = head.match(/"entrypoint":"([^"]*)"/);
  if (match === null || match[1] === "sdk-cli") return false;
  if (saidSomething(head)) return true;
  if (whole) return false;
  try {
    return saidSomething(readFileSync(file, "utf8"));
  } catch {
    return false;
  }
}

/** A reply counts too: a session driven only by a slash command holds no plain prompt. */
function saidSomething(text: string): boolean {
  for (const record of records(text))
    if (record.type === "assistant" || isPrompt(record)) return true;
  return false;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function* records(text: string): Generator<Record<string, unknown>> {
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === "object") yield record;
    } catch {
      // A line being written as we read, or not JSON at all — neither is a record.
    }
  }
}

/**
 * Whether a record is a real prompt: not a local command or its caveat and output, not a meta
 * record, not a tool result. A peer message is one, correctly: it starts a conversation.
 */
function isPrompt(record: Record<string, unknown>): boolean {
  if (record.type !== "user" || record.isMeta) return false;
  const content = (record.message as { content?: unknown } | undefined)?.content;
  if (typeof content === "string")
    return !/^\s*<(command-name|command-message|local-command)/.test(content);
  return (
    Array.isArray(content) &&
    content.some((block) => block && typeof block === "object" && block.type === "text")
  );
}

/**
 * Whether this session was /cleared and has had no prompt since.
 *
 * /clear rotates the transcript: the registry's sessionId moves to a new file whose first user
 * record is the /clear itself. So "cleared and untouched" is a file carrying that command and no
 * real prompt.
 */
export function sessionCleared({
  accounts,
  sessionId,
}: {
  accounts: Accounts;
  sessionId: string;
}): boolean {
  const file = transcriptOf({ accounts, sessionId });
  if (!file) return false;
  const text = readFileSync(file, "utf8");
  if (!text.includes("<command-name>/clear</command-name>")) return false;
  for (const record of records(text)) if (isPrompt(record)) return false;
  return true;
}

// ── turns ───────────────────────────────────────────────────────────────────

/**
 * The transcript offset just past the newest shell call whose command `matches`: the call that
 * launched the command asking. Not the file's size, because a background command takes seconds to
 * get here and a short turn is over by then, so its end would sit before the mark and never be seen
 * (two of three real trials, 2026-12-23). Undefined when no call matches, as when a person typed the
 * command with `!`.
 */
export function turnMark({
  accounts,
  sessionId,
  matches,
}: {
  accounts: Accounts;
  sessionId: string;
  matches: (command: string) => boolean;
}): number | undefined {
  const file = transcriptOf({ accounts, sessionId });
  if (!file) return undefined;
  const body = readFileSync(file);
  let mark: number | undefined;
  for (let at = 0; at < body.length;) {
    const newlineAt = body.indexOf(10, at);
    const end = newlineAt < 0 ? body.length : newlineAt + 1;
    const line = body.subarray(at, end).toString("utf8");
    if (line.includes('"tool_use"'))
      for (const record of records(line)) if (ran({ record, matches })) mark = end;
    at = end;
  }
  return mark;
}

/** Whether a record is the session's own tool call running a command that `matches`. */
function ran({
  record,
  matches,
}: {
  record: Record<string, unknown>;
  matches: (command: string) => boolean;
}): boolean {
  if (record.type !== "assistant" || record.isSidechain) return false;
  const content = (record.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return false;
  return content.some(
    (block) =>
      block?.type === "tool_use" &&
      typeof block.input?.command === "string" &&
      matches(block.input.command)
  );
}

/**
 * Whether the turn that was running at `mark` (from `turnMark`) is over, and whether
 * anything has started another.
 *
 * `claude agents --json` cannot say: a session with a background command running reads `busy` for as
 * long as it runs, long after the turn ended (2.1.357, 2026-12-23). The transcript can: a
 * `system`/`turn_duration` record closes a turn. The last reply's `end_turn` does not, since Stop
 * hooks run after it and may send the session back to work.
 *
 * A message, a finished background task or another session's message is a `queue-operation`
 * `enqueue` as it arrives, mid-turn or not, and a prompt is a `user` record that is no tool result.
 * One queued before the mark shows only as it is delivered: a `remove` or `dequeue`, or just the
 * `queued_command` attachment that hands it to the running turn.
 *
 * Every doubt reads as a new turn, because the caller is about to kill the session: a slash command
 * counts as one, and so does a transcript that has gone or shrunk.
 */
export function turnSince({
  accounts,
  sessionId,
  mark,
}: {
  accounts: Accounts;
  sessionId: string;
  mark: number;
}): TurnState {
  const file = transcriptOf({ accounts, sessionId });
  if (!file) return "new-turn";
  const body = readFileSync(file);
  if (body.length < mark) return "new-turn";
  let ended = false;
  for (const record of records(body.subarray(mark).toString("utf8"))) {
    if (record.isSidechain) continue;
    if (record.type === "queue-operation") return "new-turn";
    if (
      record.type === "attachment" &&
      (record.attachment as { type?: unknown } | undefined)?.type === "queued_command"
    )
      return "new-turn";
    if (record.type === "user" && startsTurn(record)) return "new-turn";
    if (record.type === "user" || record.type === "assistant") ended = false;
    if (record.type === "system" && record.subtype === "turn_duration") ended = true;
  }
  return ended ? "ended" : "running";
}

/** A `user` record that is neither a tool's result nor a note Claude added to the turn itself. */
function startsTurn(record: Record<string, unknown>): boolean {
  if (record.isMeta && !record.promptSource) return false;
  const content = (record.message as { content?: unknown } | undefined)?.content;
  return !(Array.isArray(content) && content.some((block) => block?.type === "tool_result"));
}

// ── Remote Control ──────────────────────────────────────────────────────────

export type RemoteControlEvent = "archived" | "archived?" | "auth" | "failed" | "active" | "";

const REMOTE_CONTROL_PREFILTER =
  /Remote Control disconnected|"subtype":"bridge_status"|"promptSource":"queued"|<command-name>\/(remote-control|login)<\/command-name>/;

/** Seconds since the epoch of a transcript timestamp, or 0 when it is not one. */
function timestampSeconds(timestamp: unknown): number {
  if (typeof timestamp !== "string") return 0;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z$/.exec(timestamp);
  return match ? Math.floor(Date.parse(`${match[1]}Z`) / 1000) : 0;
}

/**
 * The last Remote Control event this process has written, across every transcript it has written.
 *
 * `claude agents --json` carries no connectivity field, so a session archived from Desktop or
 * mobile goes on reporting a normal status while unreachable from both. What is left is the
 * transcript, which records both ends of the bridge: a connect appends a `system`/`bridge_status`
 * record ("/remote-control is active · …"); a terminal error appends a `system` record reading
 * "Remote Control disconnected — <reason>", and an archive's reason ends `(code 4090)`.
 *
 * Every transcript, because /clear rotates the file mid-process: the connect record lands in
 * whichever file was current at launch. What ties them together is the bridge session id
 * (`cse_…`), carried by `bridge-session` records in each file the process writes and unchanged
 * across clears — so: the current file, plus any sibling touched since launch naming that bridge.
 *
 * Only events since the process started count: a session brought back with `--continue` replays
 * its old transcript, banners included, onto a fresh bridge. A `/remote-control` or `/login` after
 * a banner clears it, since either can bring the bridge back and no record says whether it did.
 *
 * An archive followed by a prompt a person queued is `archived?`: Remote Control delivers prompts
 * through the queue, and a session can reconnect without writing a connect record, so someone may
 * still be using it. It is doubt, not a reconnect — text typed into a busy session may be queued
 * too. Nothing else after an archive is evidence: a cut-off session still answers peer messages and
 * task notifications, finishes its turn, and flushes `bridge-session` records whose
 * `lastSequenceNum` goes on rising.
 *
 * The text match is a prefilter only — tool output quoting a banner matches it too — so a record
 * must be `system` with content STARTING with the banner, the connect line or the command.
 */
export function transcriptEvent({
  accounts,
  sessionId,
  startedMs,
}: {
  accounts: Accounts;
  sessionId: string;
  startedMs: number;
}): RemoteControlEvent {
  const transcript = transcriptOf({ accounts, sessionId });
  if (!transcript) return "";
  const files = [transcript];
  const text = readFileSync(transcript, "utf8");
  const bridgeLine = text.split("\n").find((line) => line.includes('"type":"bridge-session"'));
  let bridge: string;
  try {
    bridge = bridgeLine ? (JSON.parse(bridgeLine).bridgeSessionId ?? "") : "";
  } catch {
    bridge = "";
  }
  if (bridge) {
    // Whole seconds, as `find -newermt` compared them: strictly newer than the start second.
    const since = Math.floor(startedMs / 1000) * 1000;
    const needle = `"bridgeSessionId":"${bridge}"`;
    const dir = dirname(transcript);
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".jsonl")) continue;
      const path = join(dir, name);
      if (path === transcript) continue;
      try {
        const stats = statSync(path);
        if (!stats.isFile() || stats.mtimeMs <= since) continue;
        if (readFileSync(path, "utf8").includes(needle)) files.push(path);
      } catch {
        // Gone between the listing and the read.
      }
    }
  }

  const start = Math.floor(startedMs / 1000);
  const hits: { timestamp: string; event: RemoteControlEvent | "cleared" }[] = [];
  let prompted = "";
  for (const file of files) {
    const body = file === transcript ? text : readFileSync(file, "utf8");
    for (const line of body.split("\n")) {
      if (!REMOTE_CONTROL_PREFILTER.test(line)) continue;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (timestampSeconds(record.timestamp) < start) continue;
      if (queuedByPerson(record) && String(record.timestamp) > prompted)
        prompted = String(record.timestamp);
      if (record.type !== "system" || typeof record.content !== "string") continue;
      const content = record.content;
      let event: RemoteControlEvent | "cleared" | undefined;
      if (record.subtype === "bridge_status") {
        if (content.startsWith("/remote-control is active")) event = "active";
      } else if (content.startsWith("Remote Control disconnected")) {
        event = content.includes("code 4090")
          ? "archived"
          : content.includes("OAuth")
            ? "auth"
            : "failed";
      } else if (content.startsWith("<command-name>/")) {
        event = "cleared";
      }
      if (event) hits.push({ timestamp: String(record.timestamp ?? ""), event });
    }
  }
  hits.sort((first, second) =>
    first.timestamp < second.timestamp ? -1 : first.timestamp > second.timestamp ? 1 : 0
  );
  const last = hits.at(-1);
  if (!last || last.event === "cleared") return "";
  return last.event === "archived" && prompted > last.timestamp ? "archived?" : last.event;
}

/** A prompt a person sent that came through the queue, as one from Remote Control does. */
function queuedByPerson(record: Record<string, unknown>): boolean {
  const origin = record.origin as { kind?: unknown } | undefined;
  return record.type === "user" && record.promptSource === "queued" && origin?.kind === "human";
}

/** The `/rc` pill, if it is on screen: anchored to end of line, where the pill sits. */
export function remoteControlPill(pane: string): string {
  let pill = "";
  for (const line of pane.split("\n")) {
    const match = /^.*(\/rc(?: [a-z]+)?)(?:…)?\s*$/.exec(line);
    if (match) pill = match[1]!;
  }
  return pill;
}

/**
 * The Remote Control state of a live pid. `-` for no pid at all, `?` for nothing recorded either
 * way since launch and no pill on screen.
 *
 * The last transcript event since launch wins; an archive or failure is final, and otherwise the
 * pill — readable only when the session is a tmux pane of ours — beats a connect record because
 * it is drawn live. `active` from the transcript means "connected at launch, no terminal failure
 * since", not a live probe. `reconnecting` has no trace outside the pill.
 *
 * Do NOT swap any of this for a socket check: measured either side of an archive, 16 established
 * TLS connections became 15, against a 3-17 spread across healthy sessions. The RC transport
 * shares its host with the ordinary API pool, so there is nothing to threshold on.
 */
export function remoteControlState({
  exec,
  accounts,
  registry,
  pid,
  tmuxSession,
}: {
  exec: Exec;
  accounts: Accounts;
  registry: Registry;
  pid: string | undefined;
  tmuxSession?: string;
}): RemoteState {
  if (!pid) return "-";
  const { sessionId, startedAt } = registry.sessionRecord(pid);
  const event = sessionId ? transcriptEvent({ accounts, sessionId, startedMs: startedAt }) : "";
  if (event === "archived" || event === "archived?" || event === "auth" || event === "failed")
    return event;
  const pill = tmuxSession ? remoteControlPill(capturePane({ exec, target: tmuxSession })) : "";
  switch (pill) {
    case "/rc failed":
      return "failed";
    case "/rc reconnecting":
      return "reconnecting";
    case "/rc connecting":
      return "connecting";
    case "/rc":
    case "/rc active":
      return "active";
    default:
      return event === "active" ? "active" : "?";
  }
}

// ── CLI build ───────────────────────────────────────────────────────────────

const VERSION = /^[0-9]+(\.[0-9]+)+$/;

/**
 * The CLI build a live session runs: null with no pid, "" when unreadable.
 *
 * A tmux pane's current command is claude's own process title, which it sets to its version. A
 * Desktop pane has no tmux, so fall back to the `version` its transcript records carry — the last
 * one is written by the running process.
 */
export function sessionVersion({
  exec,
  accounts,
  registry,
  pid,
  tmuxSession,
}: {
  exec: Exec;
  accounts: Accounts;
  registry: Registry;
  pid: string | undefined;
  tmuxSession?: string;
}): string | null {
  if (!pid) return null;
  const version = tmuxSession ? paneCommand({ exec, target: tmuxSession }) : "";
  if (VERSION.test(version)) return version;
  const file = transcriptOf({ accounts, sessionId: registry.sessionRecord(pid).sessionId });
  if (!file) return "";
  const size = statSync(file).size;
  const fileDescriptor = openSync(file, "r");
  try {
    const length = Math.min(size, 65536);
    const buffer = Buffer.alloc(length);
    readSync(fileDescriptor, buffer, 0, length, size - length);
    const all = [...buffer.toString("utf8").matchAll(/"version":"([^"]*)"/g)];
    return all.at(-1)?.[1] ?? "";
  } finally {
    closeSync(fileDescriptor);
  }
}

/**
 * The build a launch would run now, or "-". ~/.local/bin/claude is a symlink into
 * versions/<ver>, so readlink answers without spawning claude; `--version` covers a binary that
 * is not laid out that way.
 */
export function installedVersion({ exec, claudeBin }: { exec: Exec; claudeBin: string }): string {
  let version: string;
  try {
    version = basename(readlinkSync(claudeBin));
  } catch {
    version = "";
  }
  if (VERSION.test(version)) return version;
  version =
    (output({ exec, command: claudeBin, args: ["--version"] }) ?? "").trim().split(/\s+/)[0] ?? "";
  return version || "-";
}
