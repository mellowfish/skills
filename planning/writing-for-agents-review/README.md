# Review the writing-for-agents migration

## Goal

Settle, one at a time, the wording calls in the `writing-for-agents` migration, so the skill says only what its author chose.

## Current state

The wording calls and the upstream material left out are settled and applied to the skill, and [`UPSTREAM.md`](../../skills/writing-for-agents/UPSTREAM.md) records the result.
`setup-agent-context`, planned below, is written too.
It has had three rounds of trial runs, in an empty scratch repo and in one with an existing `CLAUDE.md`, each by an agent given only the skill's files, with the gaps they found fixed.
What remains is closing out this folder, after a third round if one is wanted.

## Plan

- **The layout goes in a separate init-style skill, in the same initial commit**: the `.ai/` spine and spokes, the memory tiers and how they are imported, and the per-repo review calibration file.
  - **Why:** choosing a layout is a one-time setup act, while writing a memory entry is ongoing, and only the ongoing part belongs in a writing reference.
- **The init skill is `setup-agent-context`: a reference plus setup steps, user-invoked, with no script.**
  It describes the layout, then walks the agent through laying it down in a repo: an import-only `CLAUDE.md` and `AGENTS.md`, the `.ai/` spine with an empty `MEMORY.md`, and a gitignored `.ai/local/`; `planning/` is left to the planning skill.
  It joins the `agent-docs` plugin, listed in the marketplace in the same change that adds its folder.
  It stays separate from the planning skill, since `planning/` is scaffolding worked continually while `.ai/` is durable and set up once.
  - **`CLAUDE.md` and `AGENTS.md` both carry the full import list**, kept in step, rather than one importing the other.
  - **Local context is gitignored and shared context is committed; nothing else about the tiers is required.**
    The steps always create `.ai/local/`, never `.ai/shared/`, and ask what context the repo shares, offering a symlink in `.ai/local/` or a synced copy in `.ai/shared/` as options.
  - **Setup keeps Markdown formatters off the import-carrying files**: when the repo runs one that reserializes Markdown, the manifests, `MEMORY.md` and every `INDEX.md` go into its ignore file.
  - **Migrated content goes to its durable home, never to a new repo memory.**
    A project fact goes to the spine file that owns its subject, or to a new spoke linked from the nearest one; personal content goes to a local memory or a local spoke, either one linked from `personal.md`.
    `personal.md` holds imports and links only, and setup never writes into a linked or shared target.
  - **The repo's audience decides where a preference goes.**
    Step 2 asks who works in the repo, proposing an answer from its authors and licence files, and `project.md` records it.
    In a solo repo a preference is repo context, committed in the spine file that owns its subject; in a team or public repo it stays local, verbatim, in a spoke linked from `personal.md`.
  - **Setup makes a synced tier's first copy and authors nothing inside it**; when the canonical copy is unreachable, the tier is skipped and reported as still to do.
  - **A preference kept local is `@`-imported from `personal.md`**, so it loads in every session as it did from the old manifest; occasional local context is linked as a spoke instead.
  - **Why no script:** a script would force the open question in `.ai/stack.md` of how skill scripts run once installed.

## Open questions

No open questions remain here.
