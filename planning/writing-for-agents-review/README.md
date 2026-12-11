# Review the writing-for-agents migration

## Goal

Settle, one at a time, the wording calls made while migrating `writing-for-agents`, so the public skill says only what its author chose.

## Current state

The skill is migrated.
Some of its lines were written generic during the migration, and some upstream material was left out; those are the open questions below.
[`UPSTREAM.md`](../../skills/writing-for-agents/UPSTREAM.md) follows whatever each one settles on.

## Open questions

Lines written generic during the migration:

- **The guardrail reason.** Why a deny rule and its prose rule work as a pair is one sentence: "Under an automated permission mode, the deny rule and the prose rule work as a pair".
  Is that enough without the reasoning behind it?
- **The scar-tissue example.** The paragraph on a shortened rule losing its case has no example.
  Does it need a generic one?
- **The leading-word reuse rule.** "Once a set of documents runs on a word, reuse it rather than paraphrase it".
  Keep, or cut?
- **The description's triggers.** "Update memory" and "remember this" are the only extra triggers.
- **Disclosed-reference examples.** "A skill's reference files, a memory file, a linked doc".
- **The "Where text loads" tiers.** Written with generic examples; check they say what is meant, especially the review tier.
- **`SKILL-MECHANICS.md`.** It has no wiring section, and agent definitions are described generically.

Upstream material left out for now, each one a candidate to restore:

- **Legwork** and **post-completion steps** as named terms.
- **"The human is the index"**, in cognitive load.
- **The co-location test**: the document reads like documentation written for the agent.
- **Why negation backfires**: the negation is a weak modifier the activated concept overruns.
- **"Assume every document carries restatements. Go find them."**
- **Settling a no-op dispute by running the document**, and "rather than trim words from it".
- **"So different runs take different paths"** in the definition of a branch.
- **Upstream's leading-word examples**: *lesson*, *fog of war*, *tracer bullet*.
