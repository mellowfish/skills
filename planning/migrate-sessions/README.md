# Migrate `sessions`

- **Status:** In flight; trials ran two rounds, and `setup --link` from a marketplace install waits on the build being pushed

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
6. [Trials](phases/trials.md) — two rounds done on the branch, the facts and the allow rule rechecked; the marketplace `--link` check is left.
7. [Switch-over](phases/switch-over.md) — land, move the author's machine over, retire the private copy.

## Decisions

- [0001 — A linked `sessions` command, with `node` until it is linked](decisions/0001-node-for-the-agent-a-linked-launcher-for-people.md) — read when changing how the CLI is invoked or installed, what the launcher does, or what the skill says about allow rules.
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

## Local Branch Reviews

- **Phases 1–6 review** — branch `migrate-sessions`
  - Ran against base `bc06b06` at 2026-12-18 14:57 (head was `90e14f0`), findings in `migrate-sessions-phases-1-6-code-review.md`.
  - 0 High · 6 Medium · 11 Low — mostly guards on the verbs that kill sessions and remove worktrees or branches, plus behaviour and steering the port kept from the source's own setup.
