# Differences from upstream

This skill is adapted from Matt Pocock's [`writing-for-agents`](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents) (see [`CREDITS.md`](CREDITS.md)).
If you know his version, this page is what changes.

Compared against upstream [`de544d8`](https://github.com/mattpocock/skills/tree/de544d8daf3a6da0c6e55fee8b0c136bef0b1b8e/skills/productivity/writing-for-agents); the skill's files last changed upstream in `3216582`.
When upstream moves, diff it against that commit and fold in what still fits.

## Added

- **Where text loads.**
  Documents are sorted by distance from the agent's window — always loaded, reached by a pointer, read during review — and that distance sets how hard each is pruned.
  It adds a placement rule upstream does not have: standards that judge finished code go in the review tier, not the always-loaded one, and mechanical standards go to lint or CI.
- **A pointer is not a compressed copy of its rule.**
  An index line that restates its rule in miniature is paid every turn, matched as a pattern instead of followed, and drifts from its target.
- **Guardrails stay prohibitions.**
  Upstream allows a prohibition only when it cannot be phrased positively.
  This version keeps every hard-line "never" — one backed by a permission deny rule or hook, or written after an incident — and pairs it with its positive target rather than softening it.
- **Scar tissue is not sediment.**
  A `Why:` paragraph or a clause naming the incident behind a rule survives pruning, because a shortened rule tends to drop the case it was written for.
- **Memory files and agent definitions are in scope.**
  A memory index line is treated as a context pointer, and an agent definition's `description` follows the model-invoked skill rules.

## Changed

- **The fix for a weak word runs the other way.**
  Upstream answers a no-op booster with a stronger word (*be thorough* → *relentless*).
  This version deletes the booster or replaces it with a demanding completion criterion, because current models over-apply a rule that is shouted at them.
- **Pointer-writing is aimed at more pointers.**
  The description triggers on memory files and context docs as well as skills and `AGENTS.md`.
- **Style.**
  One sentence per line, so a diff shows the sentence that changed, and tighter prose throughout.

## Left out

- **`agents/openai.yaml`**, upstream's display metadata for another agent's skill browser.
- Some of upstream's explanation, where the shorter form carries the same rule — the router-skill and invocation sections in particular are condensed.

The vocabulary is upstream's — context pointer, the two loads, leading word, legwork, premature completion, sediment — and is kept as is, so the two versions can be read side by side.
