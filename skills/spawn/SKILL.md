---
name: spawn
description: Run durable Claude Code sessions in tmux, reachable by Remote Control, with the `sessions` CLI — one per project folder (`ps-<name>`), or one per git worktree (`wts-<label>`) for a task split off to run on its own. Use when the user wants to spin off a task ("kick off X in a worktree", "split that off as its own session I can pick up from my phone"); to start, stop, rename or list sessions for project folders ("start a session in api-gateway", "what sessions are running"); to bring sessions back after a reboot or move a cleared Desktop pane into tmux; to roll sessions onto a new CLI build ("restart everything after this update"); to clean up archived sessions and their worktrees, judging each one's work first ("what's safe to reap?"), or have a finished worktree session remove itself ("we're done, reap yourself", "the PR merged"); or to set the tool up for the first time.
---

# spawn

`sessions` keeps Claude Code sessions alive in tmux, detached, with Remote Control on from launch.
There are two kinds, and every verb works on both:

- **Primary** — one session per project folder, tmux `ps-<name>`.
  Any folder holding a `CLAUDE.md` or a `.git`; it never touches git.
- **Worktree** — one session per task, in its own git worktree and branch, tmux `wts-<label>`.

A call is about a worktree when it carries `--label` or `--path` (or, on `start`, any worktree-only flag); `--dir` alone is the folder's primary session.
`sessions help` documents every verb, flag, column and output line, and is the source of truth for them; this skill covers when to use what, and what the help cannot say.

**Change session state only when the user asked for that change.** "Restart all sessions" in chat *is* the permission, so the person may allow every verb with one `Bash(sessions:*)` rule, and nothing then stands between a decision and a killed session but this rule.
Never start, stop, restart, rename or reap a session on your own judgement — not to tidy up, not because one looks stale.
Suggesting a worktree session for a side quest is fine; launching it waits for the yes.
`list`, `setup` with no flags, and any `-n` dry run are always fine.

## First run

Run this when `sessions` is not on `PATH`, or a verb's refusal names `sessions setup`.
Until the command is linked, run the launcher from this skill's folder by path: `bash <this folder>/scripts/sessions <verb>`.
It checks the Node version before anything else, so a too-old Node is reported by name.

1. Run `setup` with no flags.
   It never prompts and changes nothing; it reports each piece as `ok`, `missing` with its fix, or `optional`.
   **Done when** you know which needed pieces are missing: Node 22.18 or later, tmux, `claude`, and the `sessions` command on `PATH`.
   tmux, Node and `claude` are the person's to install; say what is missing and stop there until they have.
2. Ask the person two things, in one message:
   - **Roots**: do they keep projects under common folders (`~/code`, a notes vault) worth naming, so a folder can be started by its name?
     Roots are optional; a folder given as a path always works, and once started is known by name until it is stopped.
   - **The link**: which folder on their `PATH` should hold the `sessions` command, so they can type `sessions resume --all` after a reboot, before any agent is running.
     Offer the folder the report's fix line names, the first suitable one on their `PATH`; any other folder on `PATH` works as well.
3. Run one `setup` with their answers, such as `setup --root code=~/code --root notes=~/notes --link ~/bin`.
   A root that needs `--depth` (projects inside org folders) or `--label` (a prefix on the name Remote Control shows, like `Notes: Recipes`) is added after with `sessions roots add`.
   **Done when** a final `sessions setup`, now through the link, reports nothing missing.
4. Mention, once, that the person may add `Bash(sessions:*)` to their allow rules so a request in chat needs no second approval, and that this skill is then the guard.
   The rule is theirs to add; never edit their settings for it.
5. Mention the optional extras only if they bear on what the person said: an account map for a second Claude subscription, and a `worktree-created` hook for files git leaves out of a new worktree (`.env`, local config).
   Both are described in `sessions help`.

Only macOS is supported; Linux and Windows are not.
If the person is on either, say so before setup rather than after something fails.

## Splitting off a task into a worktree

Write the brief to a file, then hand `start` the repo and a short label:

```bash
sessions start --dir api-gateway --label PROJ-210-prune-stale-tokens --brief /tmp/PROJ-210-brief.md
```

Keep the brief file out of the repo's tracked tree — a scratch file is right, since `start` copies it into the worktree; a relative `--brief` path is read from the current directory.

That is the whole handoff.
**Never pass a brief as `--prompt`** — `--prompt` is for a one-line ask; a brief file is copied to `<worktree>/.claude/session-brief.md`, so an overnight session that compacts can re-read it.

**The label drives everything, so nothing needs overriding.** It becomes the branch, the worktree directory, the tmux session, the Remote Control name and the name Claude reports; case is preserved.
Reaching for `--branch`, `--path` or `--name` is a sign the label is wrong.
Keep it ticket- or topic-scoped and free of phase language ("phase 2", "slice 3"): it ends up in a branch name and in the app's session list, and the tool warns but does not refuse.
A fresh worktree has none of what git ignores, dependencies included.
When the repo documents an install step — in its README, contributing guide or agent context — pass that command as `--install "<command>"`; it runs in the worktree before launch, and a failure only warns.
An install that writes a lockfile the repo does not commit leaves it untracked, and `reap` later counts it as work.

**Brief it like a peer that shares your context.** The worktree's session loads the same `CLAUDE.md` and imports as the main checkout — `start` approves its external includes before launch, and the person's `worktree-created` hook, if they have one, lays down what git leaves out.

- **Link a planning doc by absolute path; never summarise it into the brief.** A restated summary is a second copy that goes stale and that the session may trust over the original.
- **Leave out working conventions** the repo's own instructions already carry.
- **Point it at `origin/<default-branch>` for "what main looks like".** The main checkout sits directly above the worktree and usually carries half-finished work, so a session reading `../../..` gets the person's working tree.

Defaults worth knowing:

- **The branch is the label**, so it pushes under the name it has locally — push it as-is, never renamed.
  It is cut `--no-track` off a freshly fetched `origin/<default>`, never the current HEAD, which is often someone's half-finished branch.
  A label whose branch already exists locally or on origin is refused with a pointer to `--checkout`.
- **The worktree lives in the main checkout's `.claude/worktrees/`**, so a repo that does not ignore `.claude/` shows it as untracked there.
  Suggest the person ignore it; never commit it.
- **The worktree is created locked**, with the reason `worktree-session: live tmux session wts-<label>`.
  Claude Code deletes unlocked worktrees under `.claude/worktrees/` out from under live sessions, and spares a locked one only when the reason is one it would not have written, so the string must never be "tidied" into anything starting `claude agent` or `claude session` ([fact 11](references/environment-facts.md)).
  Deleting a worktree by hand needs `git worktree unlock` first; `reap` does that itself.
- **A repo never opened in Claude leaves its first session stuck at "Do you trust this folder?"**, unregistered and unreachable from the phone.
  `start`, `resume` and `restart` warn when nothing above the folder is trusted, and never set the flag: trusting a folder is the person's call.
  Give them `tmux attach -t <session>` to answer it once; trusting the main checkout covers its later worktrees.

### Taking over a branch that already exists — `--checkout`

```bash
sessions start --dir api-gateway --checkout PROJ-514-audit-names --brief /tmp/PROJ-514-brief.md
```

The way to put a worktree session on a branch that is already there — an earlier session's, or a teammate's to finish — instead of making a worktree by hand and resuming it.
A local branch is never moved: a gap with origin is reported on a `note` line, and the session pulls if it should.

### Reviewing a teammate's PR — `--pr`

```bash
sessions start --dir api-gateway --pr 499
```

The whole setup for the `review` plugin's teammate-PR mode: a `<head>-review` branch at the PR head that can never be pushed, a worktree, and — without `--brief` or `--prompt` — a session started on the review.
The label carries the repo, because one ticket's PRs often share a head branch across repos while tmux and Remote Control names are machine-wide.
An existing review branch means a follow-up round: `resume` that worktree instead.

## Primary sessions

```bash
sessions start --dir api-gateway --dir notes:recipes   # idempotent
sessions stop --dir api-gateway                        # also leaves the roster
```

`start` reports an existing session rather than starting a second, so re-running over a list is safe.
The **roster** is the set of folders meant to have a primary session: a folder joins when started or resumed, leaves only on `stop`, and is what `resume --all` brings back.
A repo whose worktrees have had sessions is kept on it too, with no primary, so its worktrees come back after a reboot; it leaves with its last worktree.
So when proposing a `stop`, say that it also takes the folder off the roster.

Name a folder by its path, or by what `list`'s `FOLDER` column shows for it.
A name that matches more than one folder is refused with the candidates; put them to the person rather than picking one.
`stop` and `restart` act only on a session the folder has, so a folder never started has nothing to stop.

**Naming is the person's call whenever the CLI refuses a name.**

- A bare name found in more than one place is refused with the qualified forms (`<root>:<name>`, or a path); ask which they meant, never pick.
  A name found nowhere is refused with a suggestion to give the path.
- When a folder's bare `ps-<name>` is already another folder's, `start` is refused with two ways out: scope both (rename the existing one to its scoped name, start this one scoped), or scope only the new one, when the existing one really is the more primary of the two.
  A scoped name is `ps-<root>-<path under it>`, such as `ps-code-acme-web`.
  The refusal prints the command for each; put both to the person and run the one they choose.
- A scoped first start shows its scope where Remote Control lists it (`Code Acme: Web`), but `rename` changes only the tmux name, so a session renamed to its scoped name keeps the name it showed before.
  Say so when the person scopes both, and that the name shown is set in the app, where it survives every later launch.

## After a reboot, a cleared pane, or a CLI update

```bash
sessions list                              # what is up, what is down, what is waiting
sessions resume --all                      # after a reboot: every roster folder and every worktree
sessions restart --all                     # after a Claude Code update
```

**`resume --all` is the whole reboot recovery.** A reboot kills every session and leaves every worktree ([fact 7](references/environment-facts.md)); `resume` brings each back on its last conversation, and says why it skipped each one it skipped, with the command that clears it.
It skips a worktree nothing was ever said in, such as one another session made for its own use; name it with `--path` if the person wants a session there.

When `list` shows a worktree as `(detached …)`, or `resume` skips one for it, read [`references/reattach.md`](references/reattach.md) before touching it: a cleared Desktop pane leaves one that way, and `--reattach` brings it back.

**`restart --all` and `resume --all` take four to nine minutes, so run either as a background command.**
After the launches they watch for sessions archived by nobody, which can happen minutes after a relaunch, and relaunch each one once ([fact 15](references/environment-facts.md)).
The last lines say how many are connected and name any that are not: report those, and offer `restart` for one still `archived`.
Tell the person not to archive a session while it runs, since the watch would bring it back.
A session running the command is `busy`, so it is skipped itself; say so, since it stays on its old build.

**`restart` is how a CLI update reaches a session** — a running one keeps the build it launched with, and `list` marks it with `*` in `VER`.
`--continue` resumes the *newest* transcript, so after an accidental fresh start it lands on the empty one; pass `-- --resume <id>` to name the real conversation (the largest recent `.jsonl` under `~/.claude/projects/<slugified-cwd>`).
A worktree session whose directory is gone is refused even with `--force`: recreate the worktree on its branch, locked, then `restart` — transcripts are keyed by the path, so the conversation comes back; whatever was uncommitted does not.

`busy` and not-yet-registered sessions are skipped by `stop`, `restart` and `reap` unless `--force`: killing one before it registers strands its entry in the app's session list ([fact 6](references/environment-facts.md)).
Pass `--force` only when the person has said to kill that session anyway.

## Reading `list`

**`REMOTE` is the only column that reveals an archived session — read it rather than `STATUS`.** Archiving from Desktop or mobile closes the Remote Control transport and nothing else: the process runs on, unreachable, still reporting `idle` ([fact 9](references/environment-facts.md)).

- `archived` — ended from Desktop or mobile.
  The cleanup queue, though a session can reconnect without recording it: confirm with the person before stopping one.
- `archived?` — archived, but a prompt has come in since, so it may be in use.
  Not in the cleanup queue; never propose stopping it as a leak.
- `auth` — Remote Control gave up on its login.
  Re-auth anywhere, then `restart`; a running process never picks up a new token, and a token expiry overnight takes out every session started before it at once.
- `failed` — any other disconnect.
  Worth a look, not automatically garbage.
- `active` — connected at launch, no terminal failure since; not a live probe.
- `?` — nothing recorded since launch, usually a session too new to be registered.
  Unverified, not healthy.

`(cleared)` on `STATUS` means the session was `/clear`ed and has had no prompt since: stopping it costs nothing but the process.
`STATE` `held` is one of this tool's own sessions that moved into another checkout, usually a primary that entered a worktree; that worktree is that one session, not a second.
`resume` leaves a held worktree alone and `reap` refuses it until the session leaves — never kill the primary to free it.
`waiting(dialog open)` on an idle session is usually the auto-mode offer, which mobile Remote Control does not render; it blocks nothing, and declining it once anywhere stops later sessions asking.

## Stopping and reaping

- **`stop`** kills the session and leaves everything else: a worktree, its branch and its lock stay; a primary leaves the roster.
- **`reap`** removes a worktree and deletes its branch, killing its session first, each only as far as its guard allows; what a guard keeps is reported as `KEPT` with the reason.
  Uncommitted or untracked work keeps the worktree, apart from the brief `start` copied in.
  It takes one worktree per call and never `--all`, because each worktree's work needs judging first.
  A detached worktree whose commit no branch or tag holds is kept too, with the `git branch` command that saves it.
  An unmerged branch is kept unless `--delete-branch` is passed, which needs the person's yes: tell them it is unmerged and where it exists, which `-n` prints, and ask once.
  Run it with `-n` first.

### A worktree session reaping itself

Asked to clean itself up ("we're done here, reap yourself"), a `wts-` session does it alone, with no archiving and no second session.
When a worktree session learns that its pull request merged, it offers this, once, and goes ahead only on a yes.

1. Run `sessions reap --self -n`.
   Uncommitted work is refused by path: settle it with the person, then start again.
   So is a detached commit that no branch or tag holds: tell the person, run the `git branch` command it prints with a name they pick, then start again.
   An unmerged branch is refused too: tell the person it is not merged and where it exists, both from the output, and ask once whether to delete the local branch.
   Their answer is a flag on the next step: `--delete-branch` or `--keep-branch`; a "no" to the whole thing ends it here.
2. Finish or stop any other background work, since one ending cancels the reap and one still running dies with the session.
3. Run `sessions reap --self`, with the flag if there is one, **as a background command**, as the last tool call of the turn.
   In the foreground it holds its own turn open, and the reap waits for the turn to end.
4. End the turn at once, saying that the session is about to go: its entry leaves the app's list by itself, and an open pane shows it as archived.
   **Done when** the turn is over; there is nothing to check afterwards.

If the command exits, the reap was refused or did not happen, and its output says why: `SKIP` or `NOT REAPED`.
Tell the person, and run it again only if they ask again.
Any message from them before the session goes cancels it.

### Cleaning up other sessions

Asked to clean up archived sessions, or what is safe to reap, read [`references/cleanup.md`](references/cleanup.md) first — the survey, the disposition per worktree, and the blind spots to name.

When the tool's output disagrees with what the person sees on screen, read [`references/environment-facts.md`](references/environment-facts.md) before trusting either.

## Why tmux, not a Desktop pane

A Desktop auto-update kills every pane's session process (ten died at once on the machine this was built on), and Desktop's panes do not exist until the machine is unlocked, so after a restart overnight none ran until morning.
A tmux session is a plain process with a network connection to Remote Control, immune to both, so it is the container for anything meant to run while the person is away.

## Caveats

- **Permission posture is inherited** from the person's Claude settings.
  Everything after `--` is forwarded verbatim to `claude`, so a different posture goes there (`-- --permission-mode plan`).
- **The standalone CLI and Desktop's bundled one can drift apart in version**; the tool uses `~/.local/bin/claude`, or `SESSIONS_CLAUDE`.
- **Accounts**: with no account map, nothing about accounts appears anywhere.
  With one, `sessions help` gives the resolution order, and an unknown account name is an error rather than a fallback, so a typo never launches on the wrong subscription.
