# spawn — maintainer notes

For whoever is changing this skill or its CLI, not for a session running it; what the skill does and how to adopt it are in the [README](README.md).
Only [`SKILL.md`](SKILL.md) loads when the skill fires; [`references/`](references/) is read on demand, and this file by hand.

## What ships where

The skill is this folder: `SKILL.md`, the reference files, and the CLI under [`scripts/`](scripts/).
It ships as the `sessions` plugin in the repo's [marketplace](../../.claude-plugin/marketplace.json), so [Claude Code](https://claude.com/product/claude-code) names it `sessions:spawn`.
The plugin is the theme — running, tracking and recapping agent sessions — with room for more skills of that kind; `spawn` was chosen over `run`, `start`, `launch` and `dispatch` because it pairs with the CLI's `reap` the way processes are talked about.
The name leans towards starting, so the description has to keep covering listing, restarting and reaping.

Unlike `branch-review`, nothing here needs the plugin: the folder copied into a skills directory works as is.

### The CLI and its launcher

- [`scripts/sessions`](scripts/sessions) is a bash launcher that follows its own symlink, checks the Node floor (an older Node fails on the TypeScript before the CLI could say why), and runs [`scripts/sessions.ts`](scripts/sessions.ts) on Node's type stripping.
  The scripts follow the repo's skill-script rules: no runtime dependencies, erasable TypeScript only, `.ts` on relative imports.
- **People get a `sessions` command on their own `PATH`** because after a reboot `sessions resume --all` is typed by hand, before any agent is running.
  The agent uses the same command once it is linked, and the launcher by path (`bash <skill-dir>/scripts/sessions`) only before then, so a first run on too old a Node gets the floor message rather than a loader error.
  It prefers the command because an allow rule matches the start of a command, and the skill's folder sits in a plugin cache path that changes with every update.
- **A plugin `bin/` folder was rejected.** Claude Code puts it on the Bash tool's `PATH` only, never the person's shell or tmux, and since every plugin here has the repo root as its source, a `bin/` would reach every plugin's users.
- **`setup --link` links the marketplace clone's launcher, not the cache copy it runs from**, since an update leaves the old cache folder behind and a link into it goes stale.
  An update clones the marketplace afresh beside the old clone and swaps it in, so that path stays, and one that fails leaves the old clone (checked through a real install and update on 2.1.354 on 2026-12-21).
  The mapping is the harness's `stablePath`; it is the one path in the tool that depends on how Claude Code lays out plugins, so check it when an install stops linking.
  The linked command can run a newer commit than the installed skill text while an update is pending.
- **It works from a folder that no longer exists**, since a terminal is often left in a worktree that has just been reaped.
  The launcher moves to the home folder and says so in `SESSIONS_CWD_GONE`, and the CLI refuses a relative path, which would otherwise be read from home.
  Bash prints one `shell-init` line of its own before the launcher's first line runs, which nothing here can stop.
- Renaming or moving the launcher breaks every link to it silently.

## The harness seam

Everything specific to Claude Code sits in [`scripts/harness/`](scripts/harness/), behind the interface in its [`index.ts`](scripts/harness/index.ts), with a module for each concern: launch arguments, continue and resume, liveness and version from the process, the session registry, Remote Control state, transcripts and the cleared state, include approval and the trust warning, where worktrees go and how they are locked, an account's environment, and the folder marker.
Only that harness ships, and there is no `--harness` flag or setting.

- **Why a seam with one implementation:** a second harness is a plausible future, and drawing the line while the code was being reworked was cheap; a general abstraction built now would be a guess at its shape.
- **Names outside the seam are neutral** — the `REMOTE` column, `agentPaneAt`, the `sessions-account` file — and output that names the process takes the harness's `name`.
- [`scripts/commands/usage.ts`](scripts/commands/usage.ts) is the one file outside the seam allowed to name Claude, since the help describes the harness that ships.
- [`scripts/test/seam.test.ts`](scripts/test/seam.test.ts) is the check: no module outside `harness/` and `usage.ts` names Claude in code, and none imports anything from it but the index.

## How the scripts are laid out

- **A folder per part of the tool**: `commands/` for the command line and each verb, `primary/` and `worktree/` for the two kinds of session, `reap/`, `watch/`, `harness/`, and `machine/` for what the tool reads and keeps about the machine.
  `lib/` holds only general-purpose code.
- **[`scripts/commands/cli.ts`](scripts/commands/cli.ts) picks the verb and is the only place that prints a refusal**, with exit code 1.
  Each verb's flags are in [`flags.ts`](scripts/commands/flags.ts), and what it does with them in a module of its own.
- **A refusal is an `Err` holding a reason and its details**, never a thrown error, and every reason's message sits in one table, [`refusal.ts`](scripts/machine/refusal.ts).
  The type is derived from the table, so a reason without a message does not compile.
  A session a pass skips, and a branch or worktree `reap` keeps, take their reasons from the same table.
- **What nobody can act on still throws**, such as an unreadable disk or a worktree session's name that breaks the prefix guard.
  The watcher and the reaper catch everything, since nobody is there to see them fail.
- **The machine is read once per run**, in [`context.ts`](scripts/machine/context.ts): the account map, the roots, the roster and the registry, each checked as it is read.
  A roster write starts from the file again, and decides from it too, so what another run wrote meanwhile is kept.
- **A verb plans every session before it acts on one**, so whatever can refuse the whole pass does so with nothing killed.
  [`worktree/plan.ts`](scripts/worktree/plan.ts) holds everything that can refuse a worktree start, and [`worktree/start.ts`](scripts/worktree/start.ts) what happens once the worktree exists: any refusal from there rolls it back, until the session is up.

## Design calls the code does not explain

### One tool, one verb set

- **Primary and worktree sessions are one tool with one set of verbs**, not a noun per kind, because the common calls are the bulk ones — `restart --all` after an update, `resume --all` after a reboot — and a noun split would make each of them two commands.
  The flags say which kind a single-target call means; `--kind` narrows a bulk call and is never needed for the common case.

- **Arguments are named flags**, not positions, so a call documents itself and a refusal can name the missing flag; `rename` and `roots`, whose targets are unambiguous, are the positional exceptions.

- **`resume` absorbed the old `adopt`**: it puts a session into any linked worktree of the repo, hand-made ones included, and writes no git state unless `--reattach` is given.
  That flag is rarely needed now that few sessions start in desktop panes; it stays because working the case out from scratch costs more than keeping it, with its steps in [reattach.md](references/reattach.md) rather than in `SKILL.md`.
  Hand-made worktrees (made for staging files and the like) still deserve a properly attached session.

- **A bulk verb is one pass, reported in one shape**, in `list` order, every check made before anything is killed.
  The two kinds were once separate scripts with three output dialects, and their failure paths had already drifted; one loop is what keeps them from drifting again.
  A failed launch never throws out of the loop, since that once left a primary killed and every target after it untouched.

- **A bulk `restart` or `resume` has what it launched watched**, because a batch is sometimes archived minutes after it reconnects ([fact 15](references/environment-facts.md)), and the person finds out only when a session is missing from their phone.
  Staggering the launches was considered and left out, since launching many at once does not explain it.
  - **The watch is a process of its own**, like the reaper: it first ran in the command, which left the person at a silent prompt for minutes after every session was up, and nothing seen earlier can end it sooner.
  - Each session is relaunched once, so an archive that keeps coming back is reported rather than fought, and never while it is busy.
  - Nothing tells such an archive from one a person makes during the watch, so that one is undone too.
  - A second bulk pass takes over the first one's watch through the watch file, never by killing its watcher, which could be between a kill and a relaunch.
  - A restart of named sessions has no watch, since it was never seen to need one.

### The guard is the skill, not the permission prompt

Every verb is meant to be allowable with one `Bash(sessions:*)` rule, because "restart all sessions" said in chat is the permission, and a prompt after it is a second approval.
That moves the guard into `SKILL.md`: change session state only when the person asked.
The tool keeps its own guards underneath: the `ps-` and `wts-` prefixes as the authorization boundary (a worktree verb never acts on a `ps-` session, nor the reverse), `--force` for busy and unregistered sessions, `reap`'s merged-PR verdict, and `-n` on everything that writes.

### Folders, roots and names

- **A primary session is any folder with a `CLAUDE.md` or a `.git`.**
  Its ancestor treated note wikis as a second kind with their own flag, root, roster key and prefix; side by side, only the branch column and the worktree verbs needed git, so one model covers both and named roots replace the two hard-coded ones.
- **Roots live in `~/.config/sessions/roots`, kept by `roots` verbs**, so neither person nor agent edits a config file, and a file reaches every shell and tmux server where an environment variable goes missing after a reboot.
  There is no default root, and none is required: plenty of people have no common folder for one to name.
- **A root is searched one level down unless `--depth` says otherwise**; the ancestor walked three levels everywhere for one deep repo's sake.
  Discovery skips dotted folders and does not look inside a folder it found, so a worktree under `.claude/` or a monorepo package never shows up as a folder of its own.
- **An ambiguous name is refused, never guessed**, since a wrong guess starts or stops the wrong session.
- **`stop` and `restart` act only on a session the folder has**, never on the name a folder would be given if it were started, since that name may be another folder's session.
  Both guesses were made once, and each killed the wrong session: `stop` fell back to a session name after an ambiguity refusal, and both verbs computed a never-started folder's name and hit the session already holding it.
  The callers are nearly always an agent holding the exact path, so guessing buys nothing.
- **The roster records each folder's session name** rather than deriving it, so a name can change without losing the session; a clash is refused with both ways out, and the person chooses, because scoping both names is usually clearer but not always.
- **The display name defaults to the folder in title case**, behind its root's label when it has one: a prefix on every session is noise for the root most sessions live under, and right for a few, such as a notes vault.
  A name set in the app wins, and is remembered in `names.jsonl` beside the roster, since Claude deletes a session's record when its process exits and `stop` takes the folder off the roster.
- **The roster is JSON Lines at `~/.local/state/sessions/roster.jsonl`**, so a field (a harness, say) can be added later without breaking a reader; a line that does not parse stops the run rather than being dropped by the next write, and a key the tool does not know survives a rewrite.
- **`list` shows the roster and what runs**, archived and down sessions included, since archived processes are the cleanup queue and a down worktree is still there to resume or reap; `--available` adds everything else under the roots, which grows with every root.
- **`archived?` is a doubt, never shown as `active`**, because no record proves a reconnect ([fact 9](references/environment-facts.md)).
  It stays out of `--disconnected`, since a dead session left running costs less than a live one proposed for stopping.

### Worktrees

- **The branch is the label, with no tool prefix.** A prefix split local names from pushed ones, since agents push without it, and later sessions found two names for one piece of work.
  `start` refuses a label whose branch is already on origin as last fetched, which is what keeps session branches apart now.
  A repo can still set `git config sessions.branchPrefix`.
  `resume` and `reap` still strip a leading `claude/` from branches made under the old rule; that stripping can go once no such branch is likely to remain.
- **The lock reason keeps its historical text**, `worktree-session: live tmux session <name>`, so every lock on disk reads the same whichever version took it.
  It only has to be a string Claude Code would not have written ([fact 11](references/environment-facts.md)).
- **A `resume` sweep skips a worktree with no conversation on any account**, since sessions make worktrees for their own use and a blank session in each is noise.
  A transcript with no prompt and no reply is not a conversation, or one blank launch would bring the worktree back at every reboot.
  The cost is that a session started and never prompted does not come back by itself; naming it starts it.
- **A label is cut at 80 characters**, only to keep a free-typed one from becoming a sentence; git and tmux take far longer names.
  A PR's head branch is never cut: the cap was once 48, and one lost a word to it.
- **The brief is copied into the worktree and named by a relative path.**
  Pointed at the original, the first real session stalled at once on a permission to read outside its folder; the copy also survives a compaction, so a long session can read its brief again.
- **`reap`'s guards, in the order they bite:**
  1. A `busy` or unregistered session is left alone; `--force` overrides this guard and no other.
  2. A worktree somebody else's session is in is left alone, whatever `--force` says.
  3. The worktree is removed without git's `--force`, so git refuses one with uncommitted or untracked work.
     Git is told to look for untracked files, since `status.showUntrackedFiles=no` in the person's config would have it delete them unseen.
     Its lock is taken off first, since beating a lock takes `--force` twice, which would override that refusal too; a worktree that stays is locked again.
  4. A detached worktree goes only when some ref holds its commit, since git removes a clean one without a word.
  5. The branch goes only once its work is merged, or the person has said it may; a pushed copy is not proof, since it may since have been deleted or rewritten.
- **`reap` takes one worktree per call, and never `--all`**: a sweep would remove every clean worktree, an open PR's included, and each worktree's work wants judging first.
  `--delete-branch` is also a person's answer about one branch, which a list of names would stretch over the rest.
  It never touches residue whose `.git` link is gone, since git run there answers for the main checkout and would read the removal as done.
- **The brief `start` copies in is the only untracked file `reap` ignores.** Counting it kept every worktree started the way the skill says to.
  A lockfile left by `--install` still counts as work, so a repo that commits none needs it deleted first; [cleanup.md](references/cleanup.md) says how to tell.
- **`reap --self` is two processes**, because `reap` kills before it judges, so a session running it on itself would die with nobody told what was kept.
  The command half, [`selfReap.ts`](scripts/reap/selfReap.ts), checks and hands over through a job file.
  The reaper, [`selfReaper.ts`](scripts/reap/selfReaper.ts), waits in a tmux session of its own for the turn to end, checks everything again and runs the ordinary `reap`; it deletes the job once the session is gone, or writes in it why not.
  The reaper never waits for the command, so reporting back cannot hold up a reap.
  The command half checks first and stays as a background command, because its exit is the only way to say something in a session without typing into its pane, which could answer an open dialog.
- **It reads the end of the turn from the transcript, not from `idle`**: that waiting command keeps the session `busy` ([fact 14](references/environment-facts.md)).
  It counts from the first record of its own call, and matches a call's two records by id: the later one may not be there yet, and an earlier try's must not pass for this one's.
- **Any new turn cancels a self-reap**, rather than reaping at the next idle, since whoever sent the message is still using the session; a slash command counts.
- **The wait gives up after five minutes, with no setting for it**; `LIMIT_MS` is the one place to tune it.
  A reap that does not happen is always said in the session, because the person has just been told that it is about to go.
- **The reaper gets `PATH`, the `SESSIONS_*` variables and the account, not `gh`'s.** Where `gh` works only through a variable such as `GH_TOKEN` that the tmux server lacks, a squash-merged branch passes the first check and is refused at the last one.
  That was left alone as unlikely and harmless, and the token must not go on the reaper's command line, which the process list shows.
- **An unmerged branch is a question, not a refusal.** Most such requests mean "abandon this", so sending someone to their own terminal for a git command is silly, and keeping the branch without a word is a quiet failure; the flag carries the answer.
- **Only an unusual self-reap is logged**, since reaping merged work is routine; a deleted unmerged branch's line holds its last commit.
- **The `worktree-created` hook is the person's own script**, run once per worktree, before the first launch there, with no timeout; a failure only warns.
  `resume` and `restart` run it too in a worktree that has not had it, such as a hand-made one; a mark in the worktree's git dir keeps it to once, so it never overwrites an `.env` a session has edited.
  A fresh worktree lacks everything git ignores, and what fills it is each person's own.
  Running the repo's own Claude `SessionStart` hooks was rejected: they expect Claude's input and would tie a general need to one harness.
  If per-repo behaviour is ever needed, the extension is a local `git config sessions.worktreeCreated`, never a hook file committed in a repo, which would run code from any clone.
- `--install` stays its own flag, since installing dependencies is common enough to want one, but it takes the repo's own command rather than running one package manager: what a repo calls its install step is the repo's to say, and the agent reads it from the repo's docs.

### Files that two versions share

An update can land while a watcher or a reaper is still running the old code, so `watch.json` and a self-reap job can be written by one version and read by another.

- **Each has a module that alone knows its shapes**, [`watchFile.ts`](scripts/watch/watchFile.ts) and [`selfReapJob.ts`](scripts/reap/selfReapJob.ts): it checks what it reads, turns an older shape into the current one, and writes only the current one.
  A file with no `version` is version 1.
- **A newer version is never guessed at.**
  A watch then counts as absent, and a job is refused with the reason.
- **`watcher` and `notReaped` keep their names in every version**, since an old process looks for them to learn that it was replaced, or that its reap was refused.
  The reaper adds `notReaped` to the file as it stands, and the waiting command looks at nothing else in it.
- **If the roster ever needs a version, it goes on each line, never on a header line**: every released copy stops at a line with no `dir`.

### Setup and accounts

- **`setup` never prompts.** The agent runs the CLI and cannot answer a prompt, so the asking happens in the conversation, `SKILL.md`'s first-run section walks it, and the CLI stays scriptable; one verb that both reports and fixes gives any refusal a single place to point.
- **Multi-account support stays, its map at `~/.config/sessions/accounts`**, one `name<TAB>config-folder` line each, the first line the fallback.
  A personal and a work subscription on one machine is common, and the refusal of an unknown account name has caught real launches headed for the wrong one; with no map, nothing about accounts appears.
  The default folder's account is launched with `CLAUDE_CONFIG_DIR` *removed*, not set: set to `~/.claude`, Claude reads a different, logged-out global config.

### Platforms

The skill supports macOS, where it has run; Linux and Windows are unsupported until support is deliberately taken on.
The CLI's only calls outside Node are tmux, git, `gh` and two `ps` forms Linux shares; the likeliest gap is `VER`, which reads the version Claude writes into its process title on the same path that judges liveness.
Taking Linux on needs a trial there with liveness and the version reading correctly.

## The `Result` module

[`scripts/shared/result.ts`](scripts/shared/result.ts) is the synchronous part of [neverthrow](https://github.com/supermacro/neverthrow) 8.2.0's interface: the same names, signatures and behaviour, so anyone who knows the package can already use it.

- **It is a copy because an installed skill has no `node_modules`**, and most of the package is for async code these scripts don't have.
- **Left out:** everything async, `andTee`, `orTee`, `andThrough`, `combineWithAllErrors`, `safeUnwrap`, the `_unsafeUnwrap` pair, and `Result.fromThrowable`, which is exported on its own.
- **A method neverthrow has is added under its name when it is needed; one it doesn't have is never added.**
- **Never edit it here.** Everything in [`scripts/shared/`](scripts/shared) is a copy, since a skill folder can be copied on its own.
  The original is in [`lib/skill-safe/`](../../lib/skill-safe), [`shared.json`](shared.json) lists what this skill takes, and `npm run sync` in the repo writes the copies.
  The tests beside the original fail when a signature stops matching neverthrow's.

Its types are adapted from neverthrow's, so that package's notice travels with it:

```text
MIT License

Copyright (c) 2019 Giorgio Delgado

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## The environment facts

[`references/environment-facts.md`](references/environment-facts.md) is the most valuable part of the skill and the most version-bound: each fact is an observed behaviour of Claude Code, tmux or git that the code relies on.
When a fact changes, change the code that relies on it and the fact together, and record the build it was checked on.

## Testing

The tests under [`scripts/test/`](scripts/test/) run in the repo's Vitest suite on a fake machine ([`scripts/test/machine.ts`](scripts/test/machine.ts)): tmux, `claude agents`, and a small git with worktrees, branches, locks and config.
`reap` has the most tests, since it is the destructive verb; loosening its no-force removal, its merged-PR tip check or its residue guard fails them.
Anything touching a live machine — a real start, restart or reap — is checked by hand on a throwaway worktree, since the fake cannot show what Claude Code or Remote Control does.

To trial the skill text and the CLI together without touching live sessions, give a fresh agent an installed copy of this folder in a scratch `HOME`, with its own tmux server and a stand-in `claude` that registers itself, writes a transcript with a Remote Control connect record, and idles.
Run it once with no roots and once with roots and a `worktree-created` hook, through setup, a task split off with a brief, a reboot, and a cleanup; the two shapes turned up different gaps.
