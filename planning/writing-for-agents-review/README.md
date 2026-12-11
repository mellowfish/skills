# Review the writing-for-agents migration

## Goal

Settle, one at a time, the wording calls in the `writing-for-agents` migration, so the skill says only what its author chose.

## Current state

The wording calls and the upstream material left out are settled and applied to the skill, and [`UPSTREAM.md`](../../skills/writing-for-agents/UPSTREAM.md) records the result.
What remains is the plan below: `setup-agent-context`, which takes the layout.

## Plan

- **The layout goes in a separate init-style skill, in the same initial commit**: the `.ai/` spine and spokes, the memory tiers and how they are imported, and the per-repo review calibration file.
  - **Why:** choosing a layout is a one-time setup act, while writing a memory entry is ongoing, and only the ongoing part belongs in a writing reference.
- **The init skill is `setup-agent-context`: a reference plus setup steps, user-invoked, with no script.**
  It describes the layout, then walks the agent through laying it down in a repo: an import-only `CLAUDE.md` and `AGENTS.md`, the `.ai/` spine with an empty `MEMORY.md`, a gitignored `.ai/local/`, and an empty `planning/ROADMAP.md`.
  It joins the `agent-docs` plugin, listed in the marketplace in the same change that adds its folder.
  It stays separate from the planning skill, since `planning/` is scaffolding worked continually while `.ai/` is durable and set up once.
  - **Why no script:** a script would force the open question in `.ai/stack.md` of how skill scripts run once installed.

## Open questions

No open questions remain here.
