# Log

## Port at parity

Choices made while porting, open to revisiting at review.

- **The repo's `noUncheckedIndexedAccess` was met with `!`, not with new checks**, so behaviour stays the source's.
  In `lib/` each assertion sits where the code already guarantees the value: a loop index, a length checked just above, a regex group that always matches, a verb validated against the verb list.
  In the tests they were placed at the spans the compiler flagged.
- **Placeholders**: `acme` for the org and its repos, `globex-` and `initech-` for the other two prefixes the short-name rule strips, `PROJ-<n>` for ticket keys, `work` for the second account, `data-metrics` and `personal/me/dotfiles` for the remaining fixture paths.
  The prefix list stays three entries long so its tests keep their meaning.
- **The default wiki root became `~/Documents/wikis`**, a placeholder until roots replace it.
  The parity run passed the old path through `SESSIONS_WIKI_ROOT`.
- **The worktree bootstrap hook was renamed to `~/.claude/hooks/worktree-bootstrap.sh`**, so the code names no private script; the `worktree-created` hook replaces it.
- **Comments citing the source's decision numbers lost the citation**, since those numbers clash with this plan's and point at a planning folder outside this repo; `MAINTAINING.md` carries what they held.
- **Two lint fixes**: an unused parameter in `reap.ts` prefixed with `_`, and an unused import in `worktree.ts` dropped.
- **A placeholder `SKILL.md` and the `sessions` plugin entry** went in now, since `lint:marketplace` requires both for any folder under `skills/`; the skill text replaces the placeholder.
- **Parity run**: `help`, every `list` form, and `-n` runs of `start` (primary and worktree), `resume`, `restart`, `stop` and `reap`, against this machine's live state.
  Output matched apart from placeholder text in `help`, and a busy/idle flip of a live session between the two runs, which matched on a rerun.

## Harness seam

- **The harness is carried on `Config`** (`cfg.harness`), built from the environment like everything else there, so call sites that read `cfg.claudeBin` swapped one field for another and tests redirect it the same way.
  `lib/harness/index.ts` holds the interface and `loadHarness`; `lib/harness/claude-code.ts` is the only implementation, and nothing else imports it.
- **The registry, `occupantAt`, `statusDetail` and `versionCol` moved to a neutral `lib/registry.ts`**: looking a session up is the tool's, reading the registry is the harness's (`Registry.load` asks it).
- **Behind the seam besides what the phase listed**: the worktree root, brief path and lock reason; the harness's own branch prefix (`claude/`, stripped from labels and tried for pushed names); the record lookup behind display names; the author's bootstrap hook, as part of `prepareWorktree` until the `worktree-created` hook replaces it; and the restart note about Desktop.
- **Every launch now puts `--` before its prompt**, primary as well as worktree, so a forwarded variadic flag (`--add-dir`) cannot take the prompt as one more value.
  The source guarded only worktree launches; the one deliberate behaviour change of the phase, with a primary test beside the worktree one.
- **Renamed outside the seam**: the `RC` column is `REMOTE` and the JSON key `remote`; the per-worktree account file is `sessions-account` (switch-over renames the author's); `claudePaneAt` is `agentPaneAt`; the auth note reads "remote access gave up on its login".
  Output that names the process (`claude is running in it`, `claude exited within`) takes the harness's `name`, so it reads as before.
- **The help text moved to `lib/usage.ts`**, the one file outside the harness allowed to name Claude, since it describes the shipped harness; the skill-text phase revisits it.
- **`test/seam.test.ts` is the grep**: no module outside `harness/` and `usage.ts` names Claude in code (comments blanked first), and none imports the Claude Code module.
  Its one pending exception is the account map's `CLAUDE_ACCOUNTS_FILE` default, which config and setup replaces.
  Comments outside the seam were reworded neutral too, where they described Claude rather than the tool.
- **Parity run**: `help`, every `list` form, and `-n` runs of `start`, `resume`, `restart`, `stop` and `reap` for both kinds, against the source on this machine.
  Output matched apart from the `REMOTE` rename, help placeholders from the port, and a busy/idle flip of a live session that matched on a rerun.

## Folders, roots and names

- **The roster is JSON Lines at `~/.local/state/sessions/roster.jsonl`**, keyed by folder path, each line `dir`, `session`, `name` and `account` (the last two only when known).
  A line that does not parse stops the run instead of being dropped by the next write, and a key the tool does not know survives a rewrite.
  The display-name history moved beside it as `names.jsonl`, keyed the same way.
- **The roots file is `name<TAB>path`, with optional `depth=N` and `label=Text` fields after**, so it stays the account map's shape while carrying 0006's per-root options; an unknown field is ignored.
  `roots add` on a name already registered replaces it and says so, rather than refusing.
- **Discovery under a root skips dotted folders and does not look inside a folder it found**, so a worktree under `.claude/` or a monorepo package with its own marker never shows up as a folder of its own.
  A dotted repo such as an org's `.github` is started by path, and is found by name from the roster after.
- **Path versus name**: anything starting `~`, `.` or `/` is a path; anything else is a name, and `<root>:<name>` takes a name or a path under that root (`code:acme/web`).
  A bare name matches a roster entry by folder name or session name (`mine` or `ps-mine`), and a root's folder by name or by path under the root.
- **`start --session <name>` is how a first start takes a scoped name**, the flag both ways out of a clash point at; it is refused on a worktree start, on more than one `--dir`, and for a folder the roster already names differently (pointing at `rename`).
  The scope is the root's name, or for a folder under no root its parent folder's name.
- **`rename` takes positional names**, with or without the `ps-` prefix, and renames a stopped session on the roster alone; `roots` takes positional words too, and every other verb now refuses a stray positional instead of ignoring it.
- **The roster sync follows a session renamed with tmux by hand**: a live `ps-` session not on the roster takes over the entry for the folder it runs in when that entry's own session is not running.
- **`list` by default** shows the roster, live `ps-` sessions, and any folder a session this tool did not start is running in, found from the registry; a folder's row is only `up` when the live session is that folder's, so a folder never started does not borrow the state of another's session of the same name.
  `--kind` now narrows the full table's rows, so a repo found only through its worktrees keeps its primary row under `--kind primary`.
  The column is `FOLDER` and the JSON key `folder`: what `--dir` takes to name it, shortest first.
- **The untrusted-folder warning now runs on every primary start**, not only a wiki's; it prints only when no folder above is trusted, which hangs any folder's session alike.
- **Gone without a replacement**: `SESSIONS_CODE_ROOT`, `SESSIONS_WIKI_ROOT`, the `--code-root` refusal that pointed at the first, and `--nested`.
- **Smoke run**: the launcher's `roots add`, `roots list` and `help` from a scratch home; nothing was run against this machine's live sessions, since every verb but `roots` writes the new roster from them.

## Config and setup

- **The account map is `~/.config/sessions/accounts`, with no environment override**, like the roots file; `CLAUDE_ACCOUNTS_FILE` is gone, and with it the seam test's last pending exception.
- **`setup` checks seven things, each `ok`, `missing` or `optional`**: Node, tmux, the harness binary and the `sessions` command on `PATH` are needed; roots, the account map and the hook are optional, and an optional piece is only `missing` when it is there but broken (a map that does not parse, a hook that is not executable).
  It exits 1 while anything is missing, so it doubles as the health check.
- **`--root` takes `<name>=<path>` and repeats**; depth and label stay with `roots add`.
  Each root is reported as it is added, so one refused after another leaves nothing unsaid.
- **`--link` links the harness's stable copy of the launcher, not the one it runs from.**
  A plugin runs from a cache folder per installed version, which an update leaves behind, so a link into it goes stale; the marketplace's clone is updated in place and holds the same file, since every plugin here is the whole repo.
  The mapping is the harness's (`stablePath`), and a run from a checkout links the checkout.
  The linked command can run a newer commit than the installed skill text for as long as an update is pending; trials confirm it from a marketplace install.
- **`--link` repoints its own link or a dangling one, and refuses anything else** at that path, naming it; the report names a different `sessions` first on `PATH` and suggests linking beside it, so the fix replaces it.
  A link folder not on `PATH` is linked anyway, with a note.
- **The Node floor is checked by the launcher**, since an older Node fails on the TypeScript before `setup` could run; `setup` reports the version too, for a run through `node` directly.
- **The hook runs on a new worktree only, never on resume** (since revised to once per worktree, decision 0010), after the brief is copied and before `--install`, since what it lays down (an `.npmrc`, an `.env`) can be what install needs.
  It runs in the worktree, in the account's environment, with stdin empty; `SESSIONS_ACCOUNT` is set only with a map and `SESSIONS_ROOT` (the root's name) only under one.
  A hook that exists but is not executable is skipped with a warning; a dry run names it without running it.
  The source's bootstrap ran on resume as well; files it lays down persist in the worktree, so creation is enough.
- **There is no timeout on the hook**: a hook that hangs holds the start, the way `--install` does.
- **Missing setup points at `setup`** from the tmux and harness-binary refusals, and from an unknown name when no roots are registered.
- **Smoke run**: the launcher's `setup` from a scratch home, before and after `setup --root … --link …`, and `sessions setup` through the link; nothing was run against this machine's live sessions.

## Skill text

- **`SKILL.md` carries only what `sessions help` cannot**: when to use each verb, the guard, the handoff discipline, the naming choices that are the person's, and how to read `list`.
  Flags, columns and output lines stay in the help, which is the source of truth for them.
- **The first-run section is steps with completion criteria**: `setup` through `node`, one message asking about roots and the link folder, one `setup` with the answers, then the allow rule and the optional extras mentioned once, never applied.
- **The guard covers `rename` as well**, since it is a session-state change the source's skill predated.
- **The references came over with placeholders**: session and ticket names in the facts became generic, the machine-specific tmux claim in fact 7 became "without a save-and-restore plugin", and the pointer at a private memory in the cleanup flow was cut, its point kept inline.
  Facts 9, 11 and 12 keep the dates and build the source recorded; the header now says the rest were checked on unrecorded late-2026 builds, rather than claiming a version for each.
- **`MAINTAINING.md` carries the source's eleven decisions and this plan's**, as far as the code does not reveal them, grouped by area rather than by decision number.
- **The source's `.ai/local/` bootstrap is gone from the text** along with the code; the worktree handoff now credits the include approval and the person's own `worktree-created` hook.
- **The root README gained a table row and the install line**, and `.ai/skill-design-calls.md` points at `MAINTAINING.md`, as it does for `branch-review`.
