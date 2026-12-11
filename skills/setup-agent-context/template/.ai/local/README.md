# `.ai/local/`

Per-developer context the agent loads but the repo doesn't carry.
This directory is gitignored except for this README, which stays committed so the convention is visible.

## What lives here

- **`personal.md`** — the entry point, `@`-imported from `AGENTS.md` and `CLAUDE.md`.
  On a fresh clone it is absent, the import loads nothing, and that is fine.
- Anything else the agent should see on this machine but nobody else should — the developer's own preferences, paths outside the repo, local quirks — goes in here and is imported from `personal.md`.

## Context kept outside the repo

When the context lives elsewhere, such as a private repo of notes shared across projects, import it through a symlink in this directory, never through an absolute or `../` path.
An `@` path that leaves the repo may not load, and fails silently when it doesn't, while one that stays inside `.ai/local/` and crosses a symlink does.

- **Link the directory, not the file**, so the relative links inside it still resolve.
- **Edit the target at its real path**, not through the symlink, so the change lands where it can be committed.

## Promoting out of here

A fact that turns out to be true of the *project*, rather than of one developer or machine, belongs in `.ai/` proper.
