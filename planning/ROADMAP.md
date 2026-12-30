# Roadmap

The parking lot.
The one durable planning doc — everything else under `planning/` is scaffolding that gets deleted when its work ships.

Entries are bullets, never numbered.
A shipped entry moves to Done with a `(shipped YYYY-MM-DD)` stamp and gets trimmed once its durable knowledge has a home in `.ai/`.

## In progress

- **[Code cleanup](code-cleanup/README.md)**: full-word names, one-parameter signatures, a neverthrow-shaped `Result`, data checked once where it comes in, and one library for the code skills share, checked in CI.

## Up next

- **`sessions reap --self` can't find its own call when the transcript records it late**, seen on Claude Code 2.1.358.
  It fails safely, with nothing killed or removed, but the session can't reap itself.

  - **Cause:** `turnMark`, in `spawn`'s `harness/turns.ts`, looks for the `assistant` record holding the call, which can be written seconds after the command starts, behind records with later timestamps.
    A first try is refused with "its transcript shows no call of its own that ran this".
    A second probably matches the first try's record instead, so the person's prompt in between reads as a new turn and the reap is cancelled.
  - **Likely fix:** use the `call-started` record, which came before the late one both times and holds the command, a `toolUseId` and a `promptUuid`; or wait briefly for the late record.
    Either way, accept only a call from the current turn, so an earlier try can't match.
  - **Check first** whether older builds write `call-started`, and whether the late write is new in 2.1.358: fact 14 in `spawn`'s `references/environment-facts.md` was checked on 2.1.357.
  - **Tests to add:** a late record, and a late record with an earlier try in the transcript.

## Later

- **Offer `planning/` from `setup-agent-context`**: now that the planning skill is here, step 2 asks whether to set up `planning/`, proposing yes, and `LAYOUT.md` points to the planning skill.
- **Document the repo's skill philosophy**: what makes a skill here worth shipping and how it is shaped, written for a person to read and for an agent to point to.
- **Linux support for `sessions:spawn`**: trial the CLI on a Linux machine with tmux and Claude Code, check that liveness and the `ver` column read correctly from the process title there, and widen the skill's macOS-only claim once they do.
- **Claude Desktop beside `sessions:spawn`, a possible enhancement**: the author works from the CLI alone, so how the two interact is known only from older builds.
  Trial them on a scratch repo with the current Desktop build:

  - a Desktop session open in a folder while each verb runs on that folder;
  - a Desktop session in its own worktree: how `list` shows it, whether `resume` and `reap` leave it alone, and whether it is locked;
  - that session archived, then cleared: whether its worktree still ends up detached, and whether `--reattach` brings it back; `references/reattach.md` says to archive before resuming, on an inference this would check;
  - `ps-` and `wts-` sessions opened, renamed, restarted and archived from Desktop, and what `list` and the app say after each.

  If they don't mix well, the answer can be that the skill is for people who work from the CLI, said plainly in its README.
- **A permission-rules skill, lowest priority**: model-invoked when editing permission rules or when auto mode blocks something, covering when to deny versus allow, why a wide allow list is a hole, how a prefix-matched deny gets bypassed, and how to word auto-mode exceptions.
  Every example has to be generic, and its claims checked against current Claude Code behaviour first.
  Once it lands, link it from the Negation section of `writing-for-agents`.

## Done

- **Let a worktree session reap itself (shipped 2026-12-23)**: `sessions reap --self`, so a finished session removes its own worktree, branch and session; plain `reap` now takes one worktree per call, asks before deleting an unmerged branch and keeps commits that no ref holds; the calls behind it are in the skill's `MAINTAINING.md`.
- **Migrate `sessions` (shipped 2026-12-22)**: the skill and CLI for running durable agent sessions under tmux, one per project folder or worktree, as `spawn` in a new `sessions` plugin; trialled by strangers in scratch homes and through a marketplace install and update, then confirmed on the author's own machine across a full tmux restart; the calls behind it are in the skill's `MAINTAINING.md`.
- **Migrate `branch-review` (shipped 2026-12-15)**: the two-phase review skill, its four agents and a write-fence hook, in a new `review` plugin; trialled on blind replays of past reviews, a stranger's scratch repo, teammate pull requests and the author's own working repos, then confirmed fencing from a marketplace install; the calls behind it are in the skill's `MAINTAINING.md`.
- **Migrate `planning` (shipped 2026-12-12)**: the skill, its work-items generator and a new `workflow` plugin, trialled two rounds in scratch repos; the calls behind it are in `.ai/skill-design-calls.md`.
- **Decide how skill scripts run once installed (shipped 2026-12-12)**: Node's built-in type stripping, dependency-free; recorded in `.ai/stack.md`.
- **Review the writing-for-agents migration, and add `setup-agent-context` (shipped 2026-12-12)**: the migration's wording calls and the upstream material left out settled one at a time, `MEMORY-FORMAT.md` added, and the `.ai/` layout split into its own setup skill, trialled three rounds on scratch repos; the calls the skills don't explain are in `.ai/skill-design-calls.md`.
- **Migrate `writing-for-agents` (shipped 2026-12-10)**: the first skill, adapted from Matt Pocock's, with `CREDITS.md` and `UPSTREAM.md`, its plugin entry, and a marketplace check.
- **Decide the skill layout and packaging (shipped 2026-12-10)**: a flat `skills/` folder plus a marketplace whose plugins point into it, recorded in `.ai/project.md`.
