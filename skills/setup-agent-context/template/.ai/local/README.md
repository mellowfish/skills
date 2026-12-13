# `.ai/local/`

Per-developer context the agent loads but the repo doesn't carry.
This directory is gitignored except for this README, which stays committed so the convention is visible.

## What lives here

- **`personal.md`** — the entry point, `@`-imported from `AGENTS.md` and `CLAUDE.md`.
  It holds imports and links only, each with at most a label line; on a fresh clone it is absent, the import loads nothing, and that is fine.
- **`MEMORY.md` and `memory/`** — optional local memory, the same shape as `.ai/MEMORY.md` plus a `## User` section, for facts about the developer rather than the project.
  `personal.md` `@`-imports the index, so its hooks load in every session.
- **Spokes** — any other local context as its own file, linked from `personal.md` with a load trigger, such as `preferences.md` for one developer's preferences in a shared repo.
- **Symlinks** to context kept outside the repo, described below.

## Context kept outside the repo

When the context lives elsewhere, such as a private repo of notes shared across projects, import it through a symlink in this directory, never through an absolute or `../` path.
An `@` path that leaves the repo may not load, and fails silently when it doesn't, while one that stays inside `.ai/local/` and crosses a symlink does.

- **Link the directory, not the file**, so the relative links inside it still resolve.
- **Edit the target at its real path**, not through the symlink, so the change lands where it can be committed.

## Promoting out of here

A fact that turns out to be true of the *project*, rather than of one developer or machine, belongs in `.ai/` proper.
