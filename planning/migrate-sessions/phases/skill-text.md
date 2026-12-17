# Skill text

Write the skill a stranger installs: `skills/spawn/` and the `sessions` plugin (0002).

## What gets built

- `SKILL.md`, named `spawn`, whose description covers listing, resuming, restarting and reaping as well as starting; with a first-run section walking `setup` with the person (0005), the optional allow rule (0001) and the macOS claim (0011).
- The cleanup reference and the environment facts, rewritten with placeholders and kept with the Claude Code versions they were verified on.
- `MAINTAINING.md` beside the skill, carrying the source's decisions and this plan's that the code does not reveal; `.ai/skill-design-calls.md` points to it.
- A `README.md` for people browsing the repo, per `.ai/human-docs.md`.
- The `sessions` plugin entry in the marketplace, checked by `lint:marketplace`.

## Done when

- `npm run validate` passes, `lint:doc-links` included.
- Nothing in the skill links into a planning folder, here or in the source.
