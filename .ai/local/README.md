# `.ai/local/`

Per-developer context the agent loads but the repo doesn't carry.
This directory is gitignored except for this README, which stays committed so the convention is visible.

## What lives here

- **`personal.md`** — the entry point, `@`-imported from [`AGENTS.md`](../../AGENTS.md).
  If absent, the import fails gracefully and nothing loads, so the committed import line is safe on a fresh clone.
- **`MEMORY.md`** — optional per-developer memory, same shape as the committed [`.ai/MEMORY.md`](../MEMORY.md), imported from `personal.md`.
- **Anything else the agent should see on this machine** — your own preferences, workplace context, paths outside the repo — imported from `personal.md`.

Because this repo is public, this is also where anything about you or your workplace goes.

## Example `personal.md`

```markdown
# Developer-local context

## Imports

@MEMORY.md
@my-memory/MEMORY.md
```

## Importing files from outside the repo

**Import them through a symlink in `.ai/local/`, never an absolute or `../` path.**
An `@`-path that leaves the repo does not auto-import — it fails silently and nothing loads — while one that stays inside `.ai/local/` and happens to cross a symlink does.

- `ln -s <path to your memory folder> .ai/local/my-memory`, then import `@my-memory/MEMORY.md` from `personal.md`.
  The path is relative to `personal.md`, not the repo root.
- **Link the directory, not the file**, so an index's relative links to its neighbours still resolve.
- **Edit the target at its real path**: the Write and Edit tools refuse to write through a symlink.
- [Claude Code](https://claude.com/product/claude-code) asks to approve external includes the first time; approve it, then start a fresh session.

## Promoting out of here

A fact that turns out to be true of the project rather than of you belongs in [`.ai/`](..) proper — once it is scrubbed of anything personal.
