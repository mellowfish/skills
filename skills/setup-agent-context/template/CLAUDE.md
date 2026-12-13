# {{name}}

This file is Claude Code's entry point; `AGENTS.md` is the same manifest for other agents.
Keep the two import lists in step: the preambles may differ, the imported files may not.

## Loading rules

- Every `@` import below is the context spine, loaded at the start of a session.
- If an imported file contains more `@` imports, read those recursively.
- Markdown links inside the spine are lazy spokes.
  Open one only when its trigger text matches the work at hand.
- Files under `.ai/local/` are gitignored and may be absent; a missing local file is not an error.

## Maintenance rules

- Keep this file to loading behaviour and the import list; durable facts go in the `.ai/` files it imports.
- When asked to "update memory" or "update CLAUDE.md", put a rule about this repo in the `.ai/` file that owns its subject.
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
