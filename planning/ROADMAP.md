# Roadmap

The parking lot.
The one durable planning doc — everything else under `planning/` is scaffolding that gets deleted when its work ships.

Entries are bullets, never numbered.
A shipped entry moves to Done with a `(shipped YYYY-MM-DD)` stamp and gets trimmed once its durable knowledge has a home in `.ai/`.

## In progress

- **Migrate `sessions`**: the skill for running durable agent sessions under tmux, one per checkout or worktree, rewritten generic.
  See [migrate-sessions](migrate-sessions/README.md).

## Up next

Nothing yet.

## Later

- **Offer `planning/` from `setup-agent-context`**: now that the planning skill is here, step 2 asks whether to set up `planning/`, proposing yes, and `LAYOUT.md` points to the planning skill.
- **Document the repo's skill philosophy**: what makes a skill here worth shipping and how it is shaped, written for a person to read and for an agent to point to.
- **Linux support for `sessions:spawn`**: trial the CLI on a Linux machine with tmux and Claude Code, check that liveness and the `ver` column read correctly from the process title there, and widen the skill's macOS-only claim once they do.
- **A permission-rules skill, lowest priority**: model-invoked when editing permission rules or when auto mode blocks something, covering when to deny versus allow, why a wide allow list is a hole, how a prefix-matched deny gets bypassed, and how to word auto-mode exceptions.
  Every example has to be generic, and its claims checked against current Claude Code behaviour first.
  Once it lands, link it from the Negation section of `writing-for-agents`.

## Done

- **Migrate `branch-review` (shipped 2026-12-15)**: the two-phase review skill, its four agents and a write-fence hook, in a new `review` plugin; trialled on blind replays of past reviews, a stranger's scratch repo, teammate pull requests and the author's own working repos, then confirmed fencing from a marketplace install; the calls behind it are in the skill's `MAINTAINING.md`.
- **Migrate `planning` (shipped 2026-12-12)**: the skill, its work-items generator and a new `workflow` plugin, trialled two rounds in scratch repos; the calls behind it are in `.ai/skill-design-calls.md`.
- **Decide how skill scripts run once installed (shipped 2026-12-12)**: Node's built-in type stripping, dependency-free; recorded in `.ai/stack.md`.
- **Review the writing-for-agents migration, and add `setup-agent-context` (shipped 2026-12-12)**: the migration's wording calls and the upstream material left out settled one at a time, `MEMORY-FORMAT.md` added, and the `.ai/` layout split into its own setup skill, trialled three rounds on scratch repos; the calls the skills don't explain are in `.ai/skill-design-calls.md`.
- **Migrate `writing-for-agents` (shipped 2026-12-10)**: the first skill, adapted from Matt Pocock's, with `CREDITS.md` and `UPSTREAM.md`, its plugin entry, and a marketplace check.
- **Decide the skill layout and packaging (shipped 2026-12-10)**: a flat `skills/` folder plus a marketplace whose plugins point into it, recorded in `.ai/project.md`.
