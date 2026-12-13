# {{name}} — agent context

This file is the agent entry point for this repository.
It stays small, but it is not a passive manifest: follow the loading rules below before changing anything.

## Loading rules

- Read every `@path` import in this file eagerly at the start of a session; together they are the context spine.
- If an imported file contains more `@path` imports, read those recursively.
- Markdown links inside the spine are lazy spokes.
  Open one only when its trigger text matches the work at hand.
- Files under `.ai/local/` are gitignored and may be absent; a missing local file is not an error.

## Maintenance rules

- Keep this file to loading behaviour and the import list; durable facts go in the `.ai/` files it imports.
- Keep the import list in step with `CLAUDE.md`: the preambles may differ, the imported files may not.
- When asked to update memory, put a rule about this repo in the `.ai/` file that owns its subject.
  Only what has no such home becomes a memory, in `.ai/MEMORY.md` plus a file under `.ai/memory/`.
- In a shared repo, one developer's preference goes in `.ai/local/`, not in a committed file.
- Adding or removing `@` imports when files are created or deleted is expected housekeeping.
- Keep markdown one sentence per line.

## Eager spine

@.ai/project.md
@.ai/MEMORY.md
@.ai/stack.md
@.ai/conventions.md
@.ai/workflow.md

<!-- Gitignored per-developer context. Absent on a fresh clone, which is fine. -->

@.ai/local/personal.md
