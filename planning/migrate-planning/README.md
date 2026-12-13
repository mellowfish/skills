# Migrate `planning`

- **Status:** Planning

## Summary

Bring the planning skill into this repo as `skills/planning/`, generic enough to work without an issue tracker while leaning on tracker IDs when there are any.

## What we know

- **Tracker IDs are optional, and preferred when present** — the folder is `<ID>-<slug>` with one and `<slug>` without; the README's ticket and parent lines appear only when there is something to link.
- **"Epic" generalizes to parent work with children** — a tracker epic, or a multi-part effort with no tracker at all.
- **Examples use placeholders**, never a real tracker, org or repo.
- **`reviews/` holds code-review findings files** with no link to a review skill until one lands here.
- **Work items ship with their generator, after the script-runtime decision lands** — see 0002.
- **The generator runs as `node <skill-dir>/scripts/<script>.ts`**, per `.ai/stack.md`: no dependencies, erasable TypeScript only, `.ts` on relative imports.
  Check it runs from a bare copy of the skill folder, outside this repo, where no `package.json` says `"type": "module"`.
- **Trial before shipping**, per `.ai/workflow.md`: one scratch repo with a tracker-style ID, one without, each with existing content.

## Open questions

- How the skill finds a team's homes for cross-repo plans and tracker-owned fields; the lean is that the repo's agent context states them and the skill falls back to the repo that owns most of the work.
- Which plugin it joins, since it doesn't fit `agent-docs`.

## Decisions

- [0001 — One skill for both planning styles](decisions/0001-one-skill-for-both-planning-styles.md) — read when deciding what the skill covers or where its rules came from.
- [0002 — Settle the script runtime first, then ship work items whole](decisions/0002-script-runtime-first.md) — read when touching the work-items layout or its generator.
