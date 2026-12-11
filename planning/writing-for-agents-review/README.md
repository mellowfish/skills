# Review the writing-for-agents migration

## Goal

Settle, one at a time, the wording calls in the `writing-for-agents` migration, so the skill says only what its author chose.

## Current state

The wording calls and the upstream material left out are settled and applied to the skill, and [`UPSTREAM.md`](../../skills/writing-for-agents/UPSTREAM.md) records the result.
What remains is the plan below: `MEMORY-FORMAT.md`, and the init skill that takes the layout.

## Plan

- **`writing-for-agents` gains `MEMORY-FORMAT.md`**, a disclosed reference linked from `SKILL.md` for writing a memory file or its index line.
  It gives one concrete default — frontmatter, then `Why:` and `How to apply:` for feedback and project memories, and the index-line shape — and says a repo's own documented format wins over it.
- **The layout goes in a separate init-style skill, in the same initial commit**: the `.ai/` spine and spokes, the memory tiers and how they are imported, and the per-repo review calibration file.
  - **Why:** choosing a layout is a one-time setup act, while writing a memory entry is ongoing, and only the ongoing part belongs in a writing reference.
- **The init skill is a reference plus setup steps, user-invoked, with no script.**
  It describes the layout, then walks the agent through laying it down in a repo: an import-only `CLAUDE.md` and `AGENTS.md`, the `.ai/` spine with an empty `MEMORY.md`, a gitignored `.ai/local/`, and an empty `planning/ROADMAP.md`.
  It stays separate from the planning skill, since `planning/` is scaffolding worked continually while `.ai/` is durable and set up once.
  - **Why no script:** a script would force the open question in `.ai/stack.md` of how skill scripts run once installed.

## Open questions

- **The init skill's name.**
- **Plugin grouping.** The init skill is the second skill, which is when `.ai/project.md` says to decide how skills are grouped into plugins.
