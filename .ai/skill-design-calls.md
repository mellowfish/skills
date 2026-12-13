# Skill design calls

Calls behind the shape of the `agent-docs` skills that the skills themselves don't explain.
Read before changing what `writing-for-agents` or `setup-agent-context` covers, or how their files are split.

- **The `.ai/` layout is its own skill, `setup-agent-context`, not part of `writing-for-agents`.**
  Choosing a layout is a one-time setup act, while writing a memory entry or a skill is ongoing; only the ongoing part belongs in a writing reference, which is why `writing-for-agents` keeps `MEMORY-FORMAT.md` and nothing about where files live.
- **`setup-agent-context` is steps over a template folder, not a script.**
  It was chosen while the script runtime was still open; with that settled in `stack.md`, a script is possible, but the steps have not needed one.
- **Both manifests carry the full import list.**
  A one-line `CLAUDE.md` holding `@AGENTS.md` was proposed as a single source of truth and rejected by the author; the two lists are kept in step instead.
- **`planning/` is not part of `setup-agent-context` yet.**
  It belongs to the planning skill; once that is in this repo, setup offers it rather than laying it down unasked.
