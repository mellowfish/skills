# Skill design calls

Calls behind the shape of this repo's skills that the skills themselves don't explain.
Read before changing what a skill covers, or how its files are split.

## `agent-docs`

- **The `.ai/` layout is its own skill, `setup-agent-context`, not part of `writing-for-agents`.**
  Choosing a layout is a one-time setup act, while writing a memory entry or a skill is ongoing; only the ongoing part belongs in a writing reference, which is why `writing-for-agents` keeps `MEMORY-FORMAT.md` and nothing about where files live.
- **`setup-agent-context` is steps over a template folder, not a script.**
  It was chosen while the script runtime was still open; with that settled in `stack.md`, a script is possible, but the steps have not needed one.
- **Both manifests carry the full import list.**
  A one-line `CLAUDE.md` holding `@AGENTS.md` was proposed as a single source of truth and rejected by the author; the two lists are kept in step instead.
- **`planning/` is not part of `setup-agent-context` yet.**
  It belongs to the planning skill; once that is in this repo, setup offers it rather than laying it down unasked.

## `planning`

- **Phases get one named file each under `phases/`**, not the current phase's detail inline in the README.
- **Close-out is the full sequence** — harvest, place, repoint, stamp, delete — since deleting the folder is where durable knowledge is lost for good.
- **A roadmap is offered, never required.**
- **It names no team's homes.**
  Where cross-repo plans live and which tracker owns what come from the repo's own context, or from a thin team skill layered over this one; a config file was rejected, since a paragraph of context says the same with nothing to parse.
- **Decisions are a possible source of agent context, not its default destination.**
  Code is the first source of truth, and many decisions end as plain constraints in the code, so close-out promotes only what the code doesn't readily reveal.
- **The nudge to commit planning changes is aimed at the person as much as the agent**, and kept gentle: leaving plans uncommitted for days is a common habit, and a reminder that nags gets tuned out.
- **Work items ship with their generator**, so the graph and ready lists are never kept by hand; that made `planning` the first skill to ship a script, and the runtime in `stack.md` was settled for it.

## `review`

- **`branch-review`'s design calls are in its own [`MAINTAINING.md`](../skills/branch-review/MAINTAINING.md)**, so they travel with every copy of the folder; read it before changing the skill, its agents, its scripts or its fence.

## `sessions`

- **`spawn`'s design calls are in its own [`MAINTAINING.md`](../skills/spawn/MAINTAINING.md)**, so they travel with every copy of the folder; read it before changing the skill, its CLI, or the harness seam.
