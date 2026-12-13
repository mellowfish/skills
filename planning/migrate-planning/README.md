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
  It brings the `skills/`-scoped `tsconfig.json` that enforces those rules, wired into `npm run typecheck`.
  Check it runs from a bare copy of the skill folder, outside this repo, where no `package.json` says `"type": "module"`.
- **Homes for cross-repo plans and tracker-owned fields come from local context** — see 0003.
- **It starts a `workflow` plugin**, read as `workflow:planning`, which `branch-review` and `sessions` join when they land.
- **Trial before shipping**, per `.ai/workflow.md`: one scratch repo with a tracker-style ID, one without, each with existing content.

## Open questions

No open questions remain.

## Decisions

- [0001 — One skill for both planning styles](decisions/0001-one-skill-for-both-planning-styles.md) — read when deciding what the skill covers or where its rules came from.
- [0002 — Settle the script runtime first, then ship work items whole](decisions/0002-script-runtime-first.md) — read when touching the work-items layout or its generator.
- [0003 — Local context names the homes; the skill has a fallback](decisions/0003-local-context-names-the-homes.md) — read when writing where a plan lives, or how a team layers its own details on the skill.
