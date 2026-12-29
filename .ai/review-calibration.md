# Review calibration

What a failure costs in this repo, for anyone reviewing a change to it.
Severities are High, Medium and Low.

## Blast radius

This is a public repo of agent skills, plugins and small scripts, installed by strangers into their own Claude Code or other agents.
Its code is mostly steering text — `SKILL.md`, reference files, agent definitions — plus small TypeScript scripts the skills run.
An installed skill acts in the installer's repository with the installer's permissions: it commits, amends, pushes, and in teammate mode drafts and posts review comments on someone else's pull request.
A plugin hook runs for every `Write` and `Edit` in every session where its plugin is enabled, the main session included, not only for the skill's own agents.

Two audiences are hurt by a defect: the people who install a skill, and this repo's own author, through what gets published here.

## Failure mode

- **Steering text fails silently.** An agent follows whichever of two contradicting instructions it read last, or fills a gap with a guess, and nothing errors.
  A contract shared between skill text, agent definitions and scripts — a file name, a manifest field, a stage name, a return line — breaks the same way: a stage is skipped or misread, not stopped.
- **Scripts fail loudly and locally.** A script that throws leaves its scratch run directory behind and is rerun; that is the intended handling for missing tools and filesystem errors.
  Bad input is refused with a message saying what to fix; a stack trace there is a defect.
- **A hook fails in either direction.** Failing open lets an agent write where it was fenced off; failing closed, or throwing for a caller it should pass through, blocks the person's own edits in every session with the plugin enabled.
- **Installed copies are not recalled.** A fix reaches users only when they update the plugin, and a copied skill folder never gets it.

## Irreversible surfaces

- **Publishing from this repo.** Anything committed here and pushed is world-readable and stays in forks and caches after a force-push.
  Personal or workplace detail in a committed file — a name, employer, internal hostname, repo or project name, ticket key, or a path from a developer's machine — is High wherever it appears, including example output, test fixtures and copied snippets.
- **What a skill does to the installer's remote.** A push, a force-push onto a branch that is not the one being worked on, a review comment posted or a review submitted on someone else's pull request are visible to other people and cannot be taken back.
  Any path that reaches one of those without the installer's context or explicit word allowing it is High.
- **State a person has to repair by hand.** A rebase or amend that drops or folds in work that was not the branch's, a lost stash, or a findings file deleted while it still holds deferrals with nowhere else to live, is High.
- **What the session manager destroys.** `spawn` kills tmux sessions, rewrites its roster, and its `reap` removes worktrees and branches.
  A branch deleted while no ref still holds its commits, or a worktree removed from under a session still running in it, is High: getting either back is a hand repair.
  The one exception is an unmerged branch deleted because the person was told it was unmerged and said yes to deleting that branch; commits lost any other way, as a side effect or through a yes about something else, stay High.
  Killing an idle session or dropping a roster entry is Medium, since a `start` restores both.

## Out of scope

- Error handling inside scripts for infrastructure failures — a missing binary, a failed `git` call, an unreadable file.
  Let it throw; the run is rerun.
  This holds for a pass over several targets too, such as `spawn`'s `resume --all` or `restart --all`: a throw midway stops the pass, and rerunning `resume --all` brings back whatever is still down.
- Anything under `planning/` for work in flight, including its decisions and earlier findings files: it is deleted when that work closes out.
- Markdown layout, line breaks and import order: the formatters own them.
- Claims in the skill text that a Claude Code behaviour was verified on a given version; a review cannot re-run those checks, and a wrong one surfaces at the next trial.
- Wording preferences in steering text that change nothing an agent would do.

## Severity guidance

- **High:**
  - a leak of personal or workplace detail into a committed file;
  - a path to an irreversible action above without the installer's permission;
  - a hook that fails open for an agent it fences, or blocks a caller it should pass;
  - a script under `skills/` that only works inside this checkout — a runtime dependency, TypeScript that Node cannot strip, or a relative import without its `.ts` extension — since it breaks on every install while the repo's own tests stay green;
  - a contract mismatch between skill text, agents and scripts that makes a stage fail or be skipped.
- **Medium:**
  - two steering instructions that contradict each other where either reading produces a recoverable but wrong result;
  - a script producing a wrong but noticed result, such as a misnamed or misplaced output file;
  - text that names a team, tool or setup the reader will not have, where the skill is meant to be generic.
- **Low:** duplicated guidance that has not drifted yet, unclear examples, and steering text longer than it needs to be.
- **The write fence's path and agent checks are a boundary**, not a method doing what its name says: a missing test on what the fence allows or refuses is a legitimate finding here, usually Medium, since a refactor that widens a path match is an ordinary edit whose effect nothing else catches.
- **The marketplace entry and the skill folders must agree**: an agent or hook the entry does not list, or that the fence does not name, ships unfenced or not at all, and is High.
