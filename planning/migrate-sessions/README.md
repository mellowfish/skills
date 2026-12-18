# Migrate `sessions`

- **Status:** In flight; review findings all resolved and trials done, the marketplace `--link` check included; left is the switch-over

## Summary

Bring the `sessions` skill and its CLI into this repo as `skills/spawn/`, in a new `sessions` plugin (0002), rewritten generic.
The CLI keeps Claude Code sessions alive in tmux with Remote Control on from launch: one per primary checkout, or one per git worktree for a task split off to run on its own.
It covers starting, listing, resuming after a reboot, restarting onto a new CLI build, and reaping archived worktree sessions once their work has been judged.

## What we know

- **The source is sole-authored**, checked with `git log` on its folder before planning.
- **It has three parts**: `SKILL.md`, two reference files (a cleanup procedure and a list of verified environment facts), and a TypeScript CLI under `scripts/` of about 4,000 lines in `lib/` and 3,400 in tests, run by a bash launcher that a symlink on `PATH` points at.
- **The CLI moves to the skill-script rules in `.ai/stack.md`.**
  The source runs under `tsx` from its own `package.json`, but it has no runtime dependencies, so the port is mechanical: `.ts` on every relative import, and one parameter property in `lib/claude.ts` turned into a plain field.
  Its tests join the repo's Vitest suite, and the launcher runs `node` rather than a local `tsx`.
- **The source's own planning folder holds the design calls**, eleven decisions from when two bash scripts were merged into this CLI, plus a second plan for multi-account support.
  Their conclusions come over as a `MAINTAINING.md` beside the skill, as `branch-review` did; links from `SKILL.md` into the source's decisions are rewritten to point there.
- **Workplace and personal detail is threaded through the code, not only the docs**, and each has to become a placeholder, a setting or a cut:
  - examples and test fixtures name real repos and tickets;
  - the default wiki root is a path under the author's employer's name (gone, per 0003);
  - repo short names strip a hard-coded list of org prefixes;
  - a worktree bootstrap runs a hook from the author's own `~/.claude/hooks/`, and the include approval it pairs with is explained in terms of the author's `.ai/local/` symlinks;
  - the roster's path and format are pinned because the author's private tooling reads it (both change, per 0009);
  - the code-root default and the depth-3 repo walk were sized to the author's folder layout.
- **The environment facts are the skill's most valuable part and the most version-bound.**
  Each was verified against a named Claude Code build; they come over with those versions kept, and are re-checked against the current build during the trials.
- **Trial before shipping**, per `.ai/workflow.md`: a stranger's run against a scratch repo, then the author's own machine, where the private copy is installed today.
- **The private copy is retired once this lands**, in person at the machine where it is installed.
  The author's private tooling that reads the roster has to keep working through the switch.

## Open questions

No open questions remain.

## Phases

Ordered so each phase is checked against the one before it (0009).

1. [Port at parity](phases/port-at-parity.md) — done on the branch; the CLI and its tests on the skill-script rules, every workplace detail replaced, behaviour unchanged.
2. [Harness seam](phases/harness-seam.md) — done on the branch; Claude Code-specific code behind `lib/harness/`, neutral names outside it.
3. [Folders, roots and names](phases/folders-roots-and-names.md) — done on the branch; `--dir`, roots, name resolution and clashes, `rename`, display names, `list`, and the roster in its new home and format.
4. [Config and setup](phases/config-and-setup.md) — done on the branch; the account map in its new home, `setup`, the `worktree-created` hook.
5. [Skill text](phases/skill-text.md) — done on the branch; `SKILL.md`, references, `MAINTAINING.md`, the README and the plugin entry.
6. [Trials](phases/trials.md) — done on the branch; two rounds, the facts and the allow rule rechecked, and `setup --link` checked through a marketplace install and update.
7. [Switch-over](phases/switch-over.md) — land, move the author's machine over, retire the private copy.

## Decisions

- [0001 — A linked `sessions` command, with the launcher by path until it is linked](decisions/0001-node-for-the-agent-a-linked-launcher-for-people.md) — read when changing how the CLI is invoked or installed, what the launcher does, or what the skill says about allow rules.
- [0002 — A `sessions` plugin, with the skill named `spawn`](decisions/0002-sessions-plugin-spawn-skill.md) — read when renaming the skill or plugin, editing the description's triggers, or adding another skill to the plugin.
- [0003 — A primary session is any folder, found under named roots](decisions/0003-a-primary-session-is-any-folder-under-named-roots.md) — read when changing how a folder is named, found or listed, or what needs git.
- [0004 — Roots live in a file, kept by `roots` verbs](decisions/0004-roots-in-a-file-kept-by-verbs.md) — read when changing where roots are stored, how they are edited, or what happens with none.
- [0005 — `sessions setup` is a non-interactive verb that the skill walks with the person](decisions/0005-setup-is-a-non-interactive-verb-the-skill-walks.md) — read when changing first-run setup, what `setup` checks, or how a missing piece is reported.
- [0006 — Naming folders and their sessions](decisions/0006-naming-folders-and-sessions.md) — read when changing how a name resolves, how roots are searched, how sessions are named or renamed, or what Remote Control shows.
- [0007 — `list` shows the roster and what runs; `--available` adds the rest](decisions/0007-list-shows-the-roster-and-what-runs.md) — read when changing what `list` shows by default or its flags.
- [0008 — Multi-account support stays, its map in `~/.config/sessions/accounts`](decisions/0008-accounts-stay-in-sessions-config.md) — read when changing accounts, the map's place or format, or how an account is chosen.
- [0009 — One harness seam, Claude Code its only implementation](decisions/0009-one-harness-seam-neutral-names.md) — read before adding Claude-specific code outside the harness module, naming anything after a harness, changing the roster's format, or ordering the build.
- [0010 — A `worktree-created` hook of the user's own](decisions/0010-a-worktree-created-hook.md) — read when changing what runs before a worktree's session launches, or adding per-repo configuration for it.
- [0011 — macOS only, for now](decisions/0011-macos-only-for-now.md) — read when changing what platforms the skill claims.
- [0012 — Stop and restart never derive a session](decisions/0012-stop-and-restart-never-derive-a-session.md) — read when changing how `stop` or `restart` finds the session it acts on, or what either does for a folder with no session.

## Local Branch Reviews

- **Phases 1–6 review** — branch `migrate-sessions`
  - Ran against base `bc06b06` at 2026-12-18 14:57 (head was `90e14f0`), findings in `migrate-sessions-phases-1-6-code-review.md`.
  - 0 High · 8 Medium · 14 Low — mostly guards on the verbs that kill sessions and remove worktrees or branches, plus behaviour and steering the port kept from the source's own setup.
  - Findings 1–18 resolved at 2026-12-21 14:36; 19–23, from comparing the port with the source tool, resolved the same day.
  - Resolution notes:
    - Q1: the calibration now rates a branch deleted while no ref holds its commits, or a worktree removed from under a running session, High, and an idle session killed or a roster entry dropped Medium; this raised finding 3 to High.
    - Q2 and Q3: let-it-throw holds for multi-target passes, and ignored files never count as work for `reap`.
    - Q4: the real repo name in the `--pr` fixtures was replaced with `web-app`.
    - Stop and restart no longer derive a session for a never-started folder, and an ambiguous name is refused on every verb, per decision 0012 (findings 1 and 7).
    - `reap` checks for another session in the worktree on both paths, and no longer uses `git branch -d`, which consulted a stale upstream (findings 2 and 3).
    - Session and pane paths are normalised where the registry and pane table are read (finding 4).
    - The org-prefix strip became the `sessions.stripPrefix` git setting, and `--install` takes the repo's own command (findings 5 and 6).
    - Text flags refuse an empty value, and the missing-value refusal names `--flag=value` (findings 8 and 10).
    - The entry point sets `process.exitCode` rather than exiting over pending pipe writes (finding 9), and ignores `EPIPE`, which that change had exposed (trials).
    - A failing hook or `--install` shows the tail of both output streams (finding 11).
    - Config writes go through the symlink's target, so linked files stay linked (finding 12).
    - The help's `STATE` legend gained `held` (finding 13).
    - `setup` and `roots add|remove` take `-n`/`--dry-run`, and `setup --link` repoints a dangling link with `unlinkSync` (finding 14).
    - The agent runs the launcher by path before linking, so the Node floor check always runs; decision 0001 records it (finding 15).
    - Rejected the README's Windows line as a contradiction of decision 0011; the decision itself was then revised to say macOS only, Linux and Windows unsupported, across 0011, `SKILL.md`, `MAINTAINING.md` and the README (findings 16 and 18).
    - The markdown tools name their ignores instead of asking git, with a committed-ignored `tmp/` for local and private material (finding 17).
