# Skill mechanics

The skill-specific branch of [`writing-for-agents`](SKILL.md): frontmatter, the invocation choice, router skills, and wiring one in.
Everything else about writing one is in `SKILL.md`.

## Invocation

Two choices, trading the two loads:

- A **model-invoked** skill keeps a `description`, so the agent can fire it on its own and other skills can reach it; the user can still type its name.
  The description is the skill's top-level pointer and is always loaded — permanent context load in exchange for discoverability, so every pointer rule in `SKILL.md` applies in full.
  A model-invoked skill that is all reference is also a home for reference several skills share.
  Mechanics: omit `disable-model-invocation`.
- A **user-invoked** skill is reachable only by the user typing its name, and no other skill can fire it.
  Zero context load, but it spends cognitive load — the user is the index that must remember it exists.
  Mechanics: set `disable-model-invocation: true`, and write the `description` as a one-line human summary with the trigger lists stripped.

Pick model invocation only when the agent must reach the skill on its own, or another skill must.
If it only ever fires by hand, make it user-invoked and pay nothing.

Reference two user-invoked skills both need can live in neither, since neither can fire the other; put it in a plain file both point at.

Agent definitions (`.claude/agents/<name>.md`) follow the model-invoked rules: their `description` is always loaded wherever the agent type is listed, so it carries when to spawn the agent and nothing the body already says.

## Splitting by invocation

Split off a separate model-invoked skill only when it has a distinct leading word that should trigger it on its own — a word the user actually types — or another skill must reach it.
The new description is permanent context load, so that independent reach has to be worth it.

## Router skills

When user-invoked skills multiply past what the user can remember, one user-invoked **router skill** that names the others and when to reach for each turns many things to remember into one.
It can only hint, never fire them.

## Wiring one in

A skill or agent is live only where the agent loads from — a skills folder, a plugin, or a symlink into one — and a missing or stale link fails silently.
Renaming or moving one re-points its link, or its plugin entry, in the same change.
