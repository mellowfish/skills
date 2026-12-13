# Migrate `planning`

- **Status:** Planning

## Summary

Bring the planning skill into this repo as `skills/planning/`, generic enough to work without an issue tracker while leaning on tracker IDs when there are any.

## What we know

- **Tracker IDs are optional, and preferred when present** — the folder is `<ID>-<slug>` with one and `<slug>` without; the README's ticket and parent lines appear only when there is something to link.
- **"Epic" generalizes to parent work with children** — a tracker epic, or a multi-part effort with no tracker at all.
- **Examples use placeholders**, never a real tracker, org or repo.
- **`reviews/` holds code-review findings files** with no link to a review skill until one lands here.
- **Trial before shipping**, per `.ai/workflow.md`: one scratch repo with a tracker-style ID, one without, each with existing content.

## Open questions

- Whether the work-items layout ships now, ships without its generator, or waits for the script-runtime decision; its generator is a script.
- How the skill finds a team's homes for cross-repo plans and tracker-owned fields; the lean is that the repo's agent context states them and the skill falls back to the repo that owns most of the work.
- Which plugin it joins, since it doesn't fit `agent-docs`.

## Decisions

- [0001 — One skill for both planning styles](decisions/0001-one-skill-for-both-planning-styles.md) — read when deciding what the skill covers or where its rules came from.
