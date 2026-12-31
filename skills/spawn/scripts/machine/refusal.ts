import { type ErrorIn, describerFor } from "../shared/errorTable.ts";
import { type Err, err } from "../shared/result.ts";
import { PRIMARY_PREFIX, WORKTREE_PREFIX } from "./names.ts";

const USABLE_NAME = `letters, digits, - and _ after ${PRIMARY_PREFIX}-`;
const ROLLED_BACK = "rolled back what this start created";
const NAME_IT = ({ path }: { path: string }) => `\`sessions resume --path ${path} --label <name>\``;

interface Clash {
  session: string;
  holder?: string;
  mine: string;
  theirs: string;
  flag: string;
}

const COMMAND_LINE = {
  UNKNOWN_VERB: ({ verb, verbs }: { verb: string; verbs: readonly string[] }) =>
    `unknown verb '${verb}' — it takes: ${verbs.join(", ")}`,
  CONTINUE_NOT_NEEDED: ({ verb }: { verb: string }) =>
    `${verb}: --continue is not needed — ${verb} always resumes the conversation; drop it`,
  UNEXPECTED_WORD: ({ verb, word }: { verb: string; word: string }) =>
    `${verb}: unexpected '${word}' — every argument is a flag (see \`sessions help\`)`,
  NOTHING_AFTER_DASHES: ({ verb }: { verb: string }) =>
    `${verb}: takes nothing after -- — that is for the harness's args on a launch`,
  UNKNOWN_OPTION: ({ verb, option, known }: { verb: string; option: string; known: string[] }) =>
    `${verb}: unknown option ${option} — it takes: ${known.map((name) => `--${name}`).join(", ") || "none"}`,
  FLAG_TAKES_NO_VALUE: ({ verb, flag }: { verb: string; flag: string }) =>
    `${verb}: --${flag} takes no value — pass it bare`,
  FLAG_NEEDS_VALUE: ({ verb, flag }: { verb: string; flag: string }) =>
    `${verb}: --${flag} needs a value — --${flag} <value>, or --${flag}=<value> for one that starts with -`,
  FLAG_EMPTY: ({ verb, flag }: { verb: string; flag: string }) =>
    `${verb}: --${flag} is empty — give it a value, or leave it out`,
  FLAG_TWICE: ({ verb, flag }: { verb: string; flag: string }) =>
    `${verb}: --${flag} given twice — pass it once`,
  CWD_GONE: ({ verb, path }: { verb: string; path: string }) =>
    `${verb}: '${path}' is relative to the current folder, which no longer exists — cd to one that does, or give the full path`,
  PROMPT_TO_MANY: ({ verb }: { verb: string }) =>
    `${verb}: --prompt needs exactly one session — name one --dir (or one --label/--path), not a set`,
  UNKNOWN_KIND: ({ verb, kind }: { verb: string; kind: string }) =>
    `${verb}: --kind takes primary or worktree, not '${kind}'`,
  ALL_AND_NAMED: ({ verb }: { verb: string }) =>
    `${verb}: --all and --dir/--label/--path together — pass one or the other`,
  KIND_WITHOUT_ALL: ({ verb }: { verb: string }) =>
    `${verb}: --kind narrows --all${verb === "resume" ? " (or one --dir's worktrees)" : ""} — add it, or drop --kind`,
  PRIMARY_KIND_OF_WORKTREE: ({ verb }: { verb: string }) =>
    `${verb}: --label/--path name worktrees, which --kind primary excludes`,
  NOTHING_NAMED: ({ verb }: { verb: string }) =>
    verb === "resume"
      ? "resume: name --dir, --label with --dir, --path, or pass --all"
      : `${verb}: name at least one --dir or --label, or pass --all`,

  START_NAMES_NOTHING: () =>
    "start: name at least one --dir — or `sessions resume --all` to bring back the roster",
  SESSION_FLAG_ON_WORKTREE: () =>
    "start: --session names a primary session — a worktree's is named by its --label",
  CONTINUE_ON_WORKTREE: () =>
    "start: --continue is refused for a worktree — a fresh worktree has no conversation; `sessions resume` continues an existing one",
  WORKTREE_NEEDS_ONE_DIR: ({ given }: { given: number }) =>
    `start: a worktree start takes exactly one --dir${given ? ` (got ${given})` : ""}`,
  SESSION_NEEDS_ONE_DIR: () => "start: --session names one folder's session — give one --dir",

  REATTACH_ON_PRIMARY: () =>
    "resume: --reattach is for worktrees — add --kind worktree, --label or --path",
  LABEL_NEEDS_ONE_DIR: () =>
    "resume: --label needs exactly one --dir to find the worktree in — or use --path",
  PATH_AND_LABEL_NAME_ONE: () =>
    "resume: --path with --label names one worktree's session — one --path, one --label",
  RESUME_PROMPT_NEEDS_ONE: () => "resume: --prompt needs exactly one worktree",
  RESUME_LABEL_NEEDS_ONE: () => "resume: --label with --path needs exactly one worktree",
  RESTART_PROMPT_NEEDS_ONE: () => "restart: --prompt needs exactly one target",

  REAP_ALL: () =>
    "reap: takes one --label or --path, not --all — judge each worktree first (`sessions list`); `sessions stop --all` stops every session and keeps the worktrees",
  REAP_BRANCH_BOTH_WAYS: () => "reap: --delete-branch and --keep-branch together — pass one",
  REAP_SELF_NAMES_MORE: () =>
    "reap: --self is the session running the command, so it takes no --label, --dir, --path or --force",
  REAP_NAMES_NOTHING: () =>
    "reap: name one --label (a session or worktree, without the wts- prefix) or --path (see `sessions list`), or pass --self from inside one",
  REAP_LABEL_AND_PATH: () => "reap: --label and --path together — name the worktree one way",
  REAP_NAMES_MANY: () =>
    "reap: takes one worktree at a time — judge each, then reap it in its own command",
};

const MACHINE = {
  HARNESS_NOT_RUNNABLE: ({ why }: { why: string }) =>
    `${why} (\`sessions setup\` checks everything it needs)`,
  NO_TMUX: () =>
    "tmux is not installed — brew install tmux (`sessions setup` checks everything it needs)",
  KILL_FAILED: ({ session, detail }: { session: string; detail: string }) =>
    `tmux kill-session failed for '${session}': ${detail}`,
  RENAME_FAILED: ({ session, detail }: { session: string; detail: string }) =>
    `tmux rename-session failed for '${session}': ${detail}`,
  BUSY: ({ then = "" }: { then?: string }) => `status busy (mid-task); pass --force${then}`,
  NOT_REGISTERED: () => "not registered yet; wait a few seconds and retry (--force to override)",

  ACCOUNT_LINE_MALFORMED: ({ at }: { at: string }) => `${at}: expected name<TAB>config-folder`,
  ACCOUNT_NAME_INVALID: ({ at, name }: { at: string; name: string }) =>
    `${at}: bad account name '${name}'`,
  ACCOUNT_DIR_NOT_ABSOLUTE: ({ at, name }: { at: string; name: string }) =>
    `${at}: folder for '${name}' must be absolute or ~/…`,
  ACCOUNT_LISTED_TWICE: ({ at, name }: { at: string; name: string }) =>
    `${at}: account '${name}' is listed twice`,
  NO_ACCOUNTS: ({ file }: { file: string }) =>
    `${file} lists no accounts — add one, or delete the file`,
  ACCOUNT_UNKNOWN: ({
    account,
    from,
    file,
    known,
    folder,
  }: {
    account: string;
    from: string;
    file: string;
    /** Absent when there is no map. */
    known?: string[];
    folder?: string;
  }) =>
    `${folder === undefined ? "" : `${folder}: `}unknown account '${account}' (from ${from}) — ${
      known
        ? `${file} has: ${known.join(" ")}`
        : `there is no ${file}, so the only account is 'default'`
    }`,
};

const FOLDERS = {
  ROOT_LINE_MALFORMED: ({ at }: { at: string }) =>
    `${at}: expected name<TAB>path — fix it with \`sessions roots remove\` and \`roots add\``,
  ROSTER_LINE_MALFORMED: ({ at }: { at: string }) =>
    `${at} is not a roster line — fix or delete that line`,
  ROOTS_UNKNOWN_ACTION: ({ action }: { action: string }) =>
    `roots: takes add, remove or list, not '${action}'`,
  ROOTS_FLAGS_WITHOUT_ADD: () => "roots: --depth and --label go with `roots add`",
  ROOTS_LIST_TAKES_NOTHING: () => "roots list: takes nothing more",
  ROOTS_LIST_DRY: () => "roots list: writes nothing, so it takes no --dry-run",
  ROOTS_ADD_USAGE: () => "roots add: takes a name and a path — sessions roots add <name> <path>",
  ROOTS_REMOVE_USAGE: () => "roots remove: takes one name — sessions roots remove <name>",
  ROOT_NAME_INVALID: ({ name }: { name: string }) =>
    `roots add: '${name}' is not a usable root name — letters, digits, - and _ only, since it is typed as <root>:<name>`,
  ROOT_NOT_A_DIRECTORY: ({ dir }: { dir: string }) => `roots add: ${dir} is not a directory`,
  ROOT_DEPTH_INVALID: ({ depth }: { depth: string }) =>
    `roots add: --depth takes a whole number from 1, not '${depth}'`,
  ROOT_LABEL_INVALID: () => "roots add: --label needs some text, and no tabs or newlines",
  ROOT_NOT_REGISTERED: ({ name, known }: { name: string; known: string[] }) =>
    `roots remove: no root named '${name}' — ${known.length ? `it has: ${known.join(", ")}` : "none are registered"}`,

  DIR_EMPTY: () => "--dir needs a folder's name or path",
  FOLDER_NOT_THERE: ({ dir }: { dir: string }) => `no folder at ${dir}`,
  NOT_A_SESSION_FOLDER: ({ dir, marker }: { dir: string; marker: string }) =>
    `${dir} holds neither a .git nor a ${marker}, so no session runs there`,
  ROOT_UNKNOWN: ({ name, known }: { name: string; known: string[] }) =>
    `no root named '${name}' — ${known.length ? `the roots are ${known.join(", ")}` : "none are registered (`sessions roots add <name> <path>`)"}`,
  FOLDER_NOT_UNDER_ROOT: ({
    name,
    root,
    path,
    depth,
    marker,
  }: {
    name: string;
    root: string;
    path: string;
    depth: number;
    marker: string;
  }) =>
    `no folder '${name}' under ${root} (${path}, ${depth === 1 ? "its direct children" : `${depth} levels down`}) holding a .git or a ${marker}`,
  FOLDER_AMBIGUOUS: ({ typed, forms }: { typed: string; forms: string[] }) =>
    `'${typed}' names ${forms.length} folders — pick one: ${forms.join(", ")}`,
  FOLDER_UNKNOWN: ({ typed, roots }: { typed: string; roots: string[] }) =>
    `no folder named '${typed}' on the roster or under ${roots.length ? `the roots (${roots.join(", ")})` : "a root (none are registered — `sessions setup --root <name>=<path>` adds one)"} — give its path (--dir ./${typed} or --dir ~/…/${typed}), and once started it is found by name until it is stopped`,

  SETUP_ROOT_MALFORMED: ({ spec }: { spec: string }) =>
    `setup --root: takes <name>=<path>, not '${spec}' — such as --root code=~/code`,
  LINK_TAKEN: ({ path }: { path: string }) =>
    `setup --link: ${path} is already there and is not this skill's launcher — remove it, or link into another folder`,
};

const PRIMARIES = {
  FOLDER_GONE: ({ dir, typed, marker }: { dir: string; typed: string; marker: string }) =>
    `${dir} is gone or holds neither a .git nor a ${marker} — \`sessions stop --dir ${typed}\` takes it off the roster`,
  STALE_ENTRY: ({ dir }: { dir: string }) => `${dir} is gone (stale roster entry)`,
  RESTART_FOLDER_GONE: ({ dir }: { dir: string }) => `its folder is gone (${dir || "unknown"})`,
  SESSION_NAME_INVALID: ({ verb, typed }: { verb: string; typed: string }) =>
    `${verb}: '${typed}' is not a usable session name — ${USABLE_NAME}`,
  ALREADY_NAMED: ({ dir, current, wanted }: { dir: string; current: string; wanted: string }) =>
    `start: ${dir} is already ${current} — \`sessions rename ${current} ${wanted}\` renames it`,
  SESSION_NAME_TAKEN: ({ session, holder }: { session: string; holder?: string }) =>
    `start: ${session} is already taken${holder ? ` by ${holder}` : ""} — pick another --session`,
  SESSION_NAME_CLASH: ({ session, holder, mine, theirs, flag }: Clash) =>
    [
      `start: ${session} is already the session for ${holder ?? "a folder whose path tmux would not give"} — tell the two apart one of two ways:`,
      `  scope both:     sessions rename ${session} ${theirs}, then sessions start ${flag} --session ${mine}`,
      `  scope this one: sessions start ${flag} --session ${mine}`,
    ].join("\n"),
  ROSTER_EMPTY: ({ file }: { file: string }) =>
    `the roster is empty (${file}) — start folders with \`sessions start --dir <name>\` once and they are remembered`,
  NOT_A_PRIMARY_SESSION: ({ session }: { session: string }) =>
    `refusing '${session}' — not a ${PRIMARY_PREFIX}-* session`,

  RENAME_USAGE: () => "rename: takes two names — sessions rename <session> <new name>",
  RENAME_WORKTREE: ({ session }: { session: string }) =>
    `rename: ${session} is a worktree session, named by its label — rename renames ${PRIMARY_PREFIX}- sessions`,
  RENAME_TO_ITSELF: ({ session }: { session: string }) =>
    `rename: ${session} is already called that`,
  RENAME_UNKNOWN: ({ session }: { session: string }) =>
    `rename: no session ${session}, running or on the roster — \`sessions list\` shows them`,
  RENAME_TAKEN: ({ session }: { session: string }) =>
    `rename: ${session} is already taken — pick another name`,
};

const WORKTREE_START = {
  BRIEF_AND_PROMPT: () => "--brief and --prompt are mutually exclusive",
  NO_BRIEF_FILE: ({ file }: { file: string }) => `no such brief file: ${file}`,
  CHECKOUT_WITH_BRANCH: () =>
    "--checkout takes over an existing branch as it stands; drop --branch, --base and --pr",
  CHECKOUT_EMPTY: () => "--checkout needs a branch name",
  PR_NOT_A_NUMBER: ({ value }: { value: string }) => `--pr needs a PR number, not '${value}'`,
  PR_WITH_BRANCH: () => "--pr sets the branch and base itself; drop --branch/--base",
  PR_UNREADABLE: ({ pr, repo }: { pr: string; repo: string }) =>
    `gh could not read PR #${pr} in ${repo} — is gh installed and logged in, and is the number right?`,
  PR_NOT_OPEN: ({ pr, state }: { pr: string; state: string }) =>
    `PR #${pr} is ${state} — a teammate review needs an open PR`,
  REVIEW_BRANCH_EXISTS: ({ branch, typed }: { branch: string; typed: string }) =>
    `review branch ${branch} already exists — a follow-up round resumes its worktree: \`sessions resume --dir ${typed} --label <its label>\``,
  PR_FETCH_FAILED: ({ pr }: { pr: string }) => `could not fetch pull/${pr}/head from origin`,
  PR_HEAD_MISSING: ({ oid, repo }: { oid: string; repo: string }) =>
    `PR head ${oid} is not in ${repo} after the fetch`,
  LABEL_EMPTY: ({ label }: { label: string }) =>
    `label '${label}' sanitizes to nothing — use one with letters or digits`,
  WORKTREE_SESSION_EXISTS: ({
    session,
    at,
    label,
  }: {
    session: string;
    at?: string;
    label: string;
  }) =>
    `tmux session '${session}' already exists${at ? ` (in ${at})` : ""} — pick another --label, or \`sessions stop --label ${label}\` first`,
  BRANCH_NAME_INVALID: ({ branch }: { branch: string }) => `invalid branch name: ${branch}`,
  BRANCH_UNKNOWN: ({ branch, repo }: { branch: string; repo: string }) =>
    `no branch ${branch} in ${repo}, locally or on origin — \`--branch ${branch}\` creates one`,
  BRANCH_IN_MAIN_CHECKOUT: ({ branch, repo }: { branch: string; repo: string }) =>
    `${branch} is checked out in the main checkout ${repo} — switch it to another branch there first, then retry`,
  BRANCH_IN_WORKTREE: ({ branch, path }: { branch: string; path: string }) =>
    `${branch} is already checked out in ${path} — \`sessions resume --path ${path}\` puts a session there`,
  WORKTREE_PATH_EXISTS: ({ path }: { path: string }) =>
    `worktree path already exists: ${path} — \`sessions resume --path ${path}\` puts a session in it, or pick another --label`,
  BRANCH_EXISTS: ({ branch, onOrigin }: { branch: string; onOrigin: boolean }) =>
    `branch ${branch} already exists${onOrigin ? " on origin" : ""} — \`--checkout ${branch}\` takes it over, or pick another --branch/--label`,
  WORKTREE_ADD_FAILED: ({ detail }: { detail: string }) =>
    `git worktree add failed: ${detail} — ${ROLLED_BACK}`,
  PUSH_REMOTE_FAILED: ({ branch }: { branch: string }) =>
    `could not set branch.${branch}.pushRemote — ${ROLLED_BACK}`,
  BRIEF_COPY_FAILED: ({ path }: { path: string }) =>
    `could not copy the brief to ${path} — ${ROLLED_BACK}`,
  WORKTREE_LAUNCH_FAILED: ({ session }: { session: string }) =>
    `tmux new-session failed for '${session}' — ${ROLLED_BACK}`,
  WORKTREE_SESSION_DIED: ({ session, path }: { session: string; path: string }) =>
    `${session} did not stay up — its worktree is kept at ${path} (\`sessions reap --path ${path}\` removes it)`,
};

const WORKTREES = {
  NOT_A_REPO: ({ dir, typed }: { dir: string; typed: string }) =>
    `${dir} is not a git repo, so it has no worktrees — \`sessions start --dir ${typed}\` runs its primary session, which needs none`,
  WORKTREE_UNKNOWN: ({ typed, repo }: { typed: string; repo: string }) =>
    `no worktree '${typed}' in ${repo} — \`sessions list\` shows what is on disk`,
  NO_WORKTREES: ({ repo }: { repo: string }) => `${repo} has no linked worktrees`,
  PATH_NOT_A_WORKTREE: ({ path, dir }: { path: string; dir: string }) =>
    `${path} is not a git worktree (no .git at ${dir})`,
  PATH_NOT_IN_A_REPO: ({ path }: { path: string }) => `${path} is not inside a git repo`,
  PATH_IN_ANOTHER_REPO: ({ path, repo }: { path: string; repo: string }) =>
    `${path} belongs to ${repo}, not to the --dir named`,
  PATH_IS_MAIN_CHECKOUT: ({ path, repo, flag }: { path: string; repo: string; flag: string }) =>
    `${path} is the main checkout of ${repo}, not a linked worktree — \`sessions resume ${flag}\` is the primary session`,
  LABEL_HAS_PREFIX: ({ label }: { label: string }) =>
    `--label takes the label without its prefix — '${label.slice(WORKTREE_PREFIX.length + 1)}', not '${label}'`,
  SESSION_IN_ANOTHER_REPO: ({
    session,
    repos,
    at,
  }: {
    session: string;
    repos: string[];
    at?: string;
  }) =>
    `${session} is not a worktree of ${repos.join(", ")}${at ? ` (it runs in ${at})` : ""} — drop --dir to name it by label alone`,

  RESIDUE: () => "residue, no .git link — inspect and remove it by hand, then `git worktree prune`",
  NO_CONVERSATION: ({ path }: { path: string }) =>
    `no conversation to resume — \`sessions resume --path ${path}\` starts a fresh one`,
  DETACHED_ON_NO_BRANCH: ({ sha }: { sha: string }) =>
    `detached at ${sha}, on no branch — \`git branch <name> ${sha}\` first`,
  DETACHED_ON_BRANCH: ({ sha, branch }: { sha: string; branch: string }) =>
    `detached at ${sha} — \`git checkout ${branch}\` reattaches it, or pass --reattach`,
  REATTACH_FAILED: ({ branch }: { branch: string }) =>
    `could not check out ${branch} — is it checked out elsewhere?`,
  NO_USABLE_SESSION_NAME: ({ path }: { path: string }) =>
    `derives no usable session name — name it with ${NAME_IT({ path })}`,
  WORKTREE_SESSION_TAKEN: ({ session, path }: { session: string; path: string }) =>
    `tmux session ${session} is taken — name this one differently with ${NAME_IT({ path })}`,
  WORKTREE_SESSION_CLAIMED: ({ session, path }: { session: string; path: string }) =>
    `another worktree claimed ${session} this run — name this one with ${NAME_IT({ path })}`,

  NO_SUCH_SESSION: () => "no such session",
  WORKTREE_GONE: ({ path }: { path?: string }) => `worktree gone (${path ?? "unknown"})`,
  WORKTREE_IS_RESIDUE: ({ path }: { path: string }) =>
    `${path} has no .git link (residue, not a worktree)`,
};

const REAP = {
  LABEL_AMBIGUOUS: ({ label, paths }: { label: string; paths: string[] }) =>
    `--label ${label} names ${paths.length} worktrees (${paths.join(", ")}) — add --dir, or name one with --path`,
  NOTHING_BY_LABEL: ({
    session,
    label,
    repos,
  }: {
    session: string;
    label: string;
    repos: string[];
  }) =>
    `no session ${session} and no worktree '${label}' in ${repos.join(", ")} — \`sessions list\` shows what is on disk`,

  BRANCH_NOT_FOUND: () => "branch not found",
  UNMERGED_WITHOUT_GH: () => "unmerged commits; gh unavailable to check for a merged PR",
  UNMERGED_GH_FAILED: () => "unmerged commits; gh pr list failed",
  UNMERGED: () => "unmerged commits, no merged PR",
  MERGED_WITHOUT_BASE: ({ target }: { target: string }) =>
    `PR merged, but no merge base with ${target}`,
  MERGED_PATHS_UNREADABLE: () => "PR merged, but git cannot list the files it changed",
  CHANGED_SINCE_MERGE: ({ target }: { target: string }) =>
    `PR merged, but commits after the merge differ from ${target}`,
  HEAD_UNREADABLE: () => "git cannot say what it has checked out",
  HEAD_ON_NO_REF: ({ worktree, sha }: { worktree: string; sha: string }) =>
    `detached at ${sha}, on no branch — \`git -C ${worktree} branch <name> ${sha}\` first, or its commits are lost`,
  WORK_IN_WORKTREE: ({ paths }: { paths: string[] }) =>
    `uncommitted or untracked work: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, ${paths.length - 3} more` : ""}`,

  NOT_IN_A_SESSION: () =>
    "reap: --self is for a session this tool started, and this is not running in one — name the worktree with --label or --path",
  SELF_IS_PRIMARY: ({ session }: { session: string }) =>
    `reap: --self is for a worktree session, and this is ${session}, a folder's primary — \`sessions stop\` ends one`,
  SELF_NOT_REGISTERED: () => "not registered yet; wait a few seconds and retry",
  SELF_NOT_IN_WORKTREE: ({ path }: { path?: string }) => `${path ?? "?"} is no worktree`,
  SELF_NOT_LINKED: ({ path }: { path: string }) => `${path} is not a linked worktree`,
  SELF_SHARES_WORKTREE: () => "another session is in its worktree",
  STATUS_UNREADABLE: ({ path }: { path: string }) => `git status is unreadable in ${path}`,
  BRANCH_NEEDS_CHOICE: ({
    branch,
    why,
    whereabouts,
  }: {
    branch: string;
    why: string;
    whereabouts: string;
  }) =>
    `branch ${branch} is not merged (${why}); ${whereabouts} — ask, then pass --delete-branch to delete the local one too, or --keep-branch`,
  NO_TURN_TO_WAIT_FOR: () =>
    "its transcript shows no call of its own that ran this, so nothing can tell which turn to wait for — ask the session to reap itself rather than typing the command",
  REAPER_ALREADY_WAITING: ({ reaper }: { reaper: string }) =>
    `${reaper} is already waiting to reap it`,
  REAPER_DID_NOT_START: ({ detail }: { detail: string }) => `the reaper did not start: ${detail}`,

  JOB_NOT_A_JOB: () => "its job file is not a job",
  JOB_TOO_NEW: ({ version, known }: { version: number; known: number }) =>
    `its job file is version ${version}, newer than this copy of the tool reads (${known})`,
  JOB_MALFORMED: ({ version }: { version: string }) =>
    `its job file is not a version ${version} job`,
};

const MESSAGES = {
  ...COMMAND_LINE,
  ...MACHINE,
  ...FOLDERS,
  ...PRIMARIES,
  ...WORKTREE_START,
  ...WORKTREES,
  ...REAP,
};

export type Refusal = ErrorIn<typeof MESSAGES>;
export type RefusalOf<Reason extends Refusal["reason"]> = Extract<Refusal, { reason: Reason }>;

export const describeRefusal = describerFor(MESSAGES);

export function refuse<const T extends Refusal>(refusal: T): Err<never, T> {
  return err(refusal);
}
