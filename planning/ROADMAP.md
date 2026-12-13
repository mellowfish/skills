# Roadmap

The parking lot.
The one durable planning doc — everything else under `planning/` is scaffolding that gets deleted when its work ships.

Entries are bullets, never numbered.
A shipped entry moves to Done with a `(shipped YYYY-MM-DD)` stamp and gets trimmed once its durable knowledge has a home in `.ai/`.

## In progress

- **Decide how skill scripts run once installed**: the open item in `.ai/stack.md`, settled and moved into its Locked table before `planning`, the first skill to ship a script.
- **Migrate `planning`**: in [migrate-planning/](migrate-planning/README.md), blocked on the script-runtime decision; it unblocks offering `planning/` from `setup-agent-context` under Later.

## Up next

- **Migrate `branch-review`**: the two-phase review skill, with the reviewer agents it fans out to, rewritten generic.
- **Migrate `sessions`**: the skill for running durable agent sessions under tmux, one per checkout or worktree, rewritten generic.

## Later

- **Offer `planning/` from `setup-agent-context`**: once the planning skill is in this repo, step 2 asks whether to set up `planning/`, proposing yes, and `LAYOUT.md` points to the planning skill.
- **A permission-rules skill, lowest priority**: model-invoked when editing permission rules or when auto mode blocks something, covering when to deny versus allow, why a wide allow list is a hole, how a prefix-matched deny gets bypassed, and how to word auto-mode exceptions.
  Every example has to be generic, and its claims checked against current Claude Code behaviour first.
  Once it lands, link it from the Negation section of `writing-for-agents`.

## Done

- **Review the writing-for-agents migration, and add `setup-agent-context` (shipped 2026-12-12)**: the migration's wording calls and the upstream material left out settled one at a time, `MEMORY-FORMAT.md` added, and the `.ai/` layout split into its own setup skill, trialled three rounds on scratch repos; the calls the skills don't explain are in `.ai/skill-design-calls.md`.
- **Migrate `writing-for-agents` (shipped 2026-12-10)**: the first skill, adapted from Matt Pocock's, with `CREDITS.md` and `UPSTREAM.md`, its plugin entry, and a marketplace check.
- **Decide the skill layout and packaging (shipped 2026-12-10)**: a flat `skills/` folder plus a marketplace whose plugins point into it, recorded in `.ai/project.md`.
