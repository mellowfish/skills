# Migrate `branch-review`

- **Status:** Phase 1 in progress

## Summary

Bring the two-phase branch review into this repo as `skills/branch-review/`, with the subagents it fans out to, rewritten generic.
Generation reviews a branch's committed work into a numbered findings file in its plan's `reviews/` folder; burn-down works those findings in later sessions, the person deciding fix or defer on each.
It is the repo's flagship: sharing it is why the repo exists, so it gets the most care, and the repo's README leads with it once it lands.

## What we know

- **The source has four parts**: the skill itself (`SKILL.md`, four reference files and maintainer notes), a TypeScript CLI that prepares a run, assembles each reviewer's prompt and fetches facts from sibling repos, a write-fence hook script, and four subagents — a context agent, a per-area reviewer, a merger and a sweeper.
- **The CLI is rewritten to the skill-script rules in `.ai/stack.md`**: the original runs under `tsx` with its own `package.json`, so here it moves to erasable TypeScript with no dependencies, and its tests join the repo's Vitest suite.
- **Test fixtures and examples are rewritten with placeholders**; the originals are drawn from real repos and tickets.
- **Audit data from past reviews stays behind.** It is evidence the doctrine was tuned against, not part of the skill; only the conclusions already written into the doctrine come over.
- **A plugin's agents ignore `hooks` frontmatter**, so the write fence can't ride on agent frontmatter if the agents ship in a plugin.
  Checked on Claude Code 2.1.346 with `--plugin-dir`: the same fenced agent was blocked from a project's `.claude/agents/` and wrote freely from a plugin, with the hook command spelled as an absolute path and as `${CLAUDE_PLUGIN_ROOT}`.
  A project's agent hooks are also skipped in a folder that was never trusted, while a user-scope agent's still fire there.
- **A plugin-wide hook does fence a plugin's agents.**
  Checked the same way: a `PreToolUse` hook in the plugin's `hooks/hooks.json`, matching `Write|Edit`, fired for the main session with no `agent_type` and for the plugin's agent with `agent_type` set to its namespaced name (`<plugin>:<agent>`), and blocked the agent's write on exit 2.
  It fired in a trusted folder and in one never trusted, and `${CLAUDE_PLUGIN_ROOT}` resolved in its command.
- **The stamp section and the calibration file keep their names**: `## Local Branch Reviews`, where "Local" sets a review run with the agents apart from a pull-request review, and `.ai/review-calibration.md`, the path `setup-agent-context` already names.
  The stamp's example entry is rewritten with placeholders.
- **The maintainer notes stay beside the skill**, as its `README.md`, with a one-line pointer from `.ai/skill-design-calls.md`, so they travel with every copy; they gain a note on the plugin-wide fence and its marker check, and their per-repo calibration example is rewritten generic.
- **It ships in a new `review` plugin**, so it reads as `review:branch-review`: its own plugin because the fence hook runs on every write wherever the plugin is enabled, which `workflow` users shouldn't get unasked, and a theme with room for other kinds of review later, such as quality audits or security reviews.
- **The planning skill gets its link**: its `reviews/` folder names no review skill until one lands here, and once this does, it points to it.
- **Trial before shipping**, per `.ai/workflow.md`: one scratch repo with a plan folder and a branch of commits to review, and one with no `planning/` at all.
  Teammate pull-request mode also needs a scratch GitHub repo with a pull request to review; see 0004.
  Then a run in the author's own working repos, to confirm the skill amends and pushes where their context says to; see 0003.

## Phases

1. **Scripts and fence** — the CLI on erasable TypeScript with no dependencies and `.ts` imports, its tests in the repo's Vitest with placeholder fixtures, the run directory at `.branch-review/` (0002), and the fence as one plugin-wide hook keyed on `agent_type` that leaves the marker the skill checks for (0001).
   The fence moves to Node (0007).
   Built: the marker check is a `fence` stage after `prepare` — the main session writes `fence-probe.md` into the run directory, the hook writes `fence-armed` beside it, and `check-fence` logs the stage, which `assemble` requires; and a branch with no ticket now finds a plan folder named exactly as the branch, as the planning skill names them.
   Phase 3's skill text has to walk both.
2. **Agents and plugin** — the four agents rewritten generic, without `hooks` frontmatter and spawned by their namespaced names, and a `review` plugin entry listing the skill, the agents and the hook, with `lint:marketplace` checking the new paths.
3. **Skill text** — `SKILL.md`, its reference files and the maintainer `README.md`, rewritten generic: committing per 0003, teammate mode marked GitHub-only (0004), the teammate-PR triggers kept in the description (0005), placeholder examples throughout; plus the planning skill's link to it and the pointer from `.ai/skill-design-calls.md`.
4. **Scratch trials** — a stranger's run in two scratch repos, one with a plan folder and one without `planning/`, and teammate mode against a pull request in a scratch GitHub repo, created only once the person agrees; fix and rerun until what's left is edge cases.
5. **Working-repo trial** — the skill run from this checkout in the author's own working repos, confirming it amends and pushes where their context says to (0003); needs the person at the machine where the original is installed.
6. **Land and switch over** — the repo's README leads with it, the branch lands on `main`, the first marketplace install confirms the hook still fires (0001), the original is retired (0006), and the plan closes out.

## Decisions

- [0001 — Plugin agents, fenced by one plugin-wide hook](decisions/0001-plugin-agents-fenced-by-a-plugin-hook.md) — read when changing how the subagents ship, how they are fenced, or what the hook allows each one to write.
- [0002 — The run directory is `.branch-review/` at the repo root](decisions/0002-run-directory-at-repo-root.md) — read when changing where a review's working files go or how they stay out of git.
- [0003 — Commit by default, push only when told](decisions/0003-commit-by-default-push-when-told.md) — read when changing what the skill commits, amends or pushes, or before calling the migration done.
- [0004 — Teammate pull-request mode ships with the first version](decisions/0004-teammate-pr-mode-ships-now.md) — read when scoping what the first version covers, or planning its trials.
- [0005 — One skill, still named `branch-review`](decisions/0005-one-skill-named-branch-review.md) — read when renaming the skill, splitting it, or editing its description's triggers.
- [0006 — Retire the original once the working-repo trial passes](decisions/0006-retire-the-original-after-the-trial.md) — read when the trials are done, or when deciding what happens to the original.
- [0007 — The write fence runs on Node, not bash and `jq`](decisions/0007-fence-in-node.md) — read when changing the fence script or what it costs on every write.
