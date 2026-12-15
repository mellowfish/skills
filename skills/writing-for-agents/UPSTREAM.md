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
  An index line that restates its rule in miniature is paid every turn, and again when its target is opened, and drifts from that target.
- **Guardrails stay prohibitions.**
  Upstream allows a prohibition only when it cannot be phrased positively.
  This version keeps every hard-line "never" — one backed by a permission deny rule or hook, or written after an incident — and pairs it with its positive target rather than softening it.
- **Scar tissue is not sediment.**
  A `Why:` paragraph or a clause naming the incident behind a rule survives pruning, because it is the reason behind the rule and the environment cannot supply it.
- **Wiring a skill or agent in.**
  [`SKILL-MECHANICS.md`](SKILL-MECHANICS.md) notes that a skill or agent loaded through a link fails silently when the link goes stale, so a rename re-points it in the same change.
- **Memory files and agent definitions are in scope.**
  A memory index line is treated as a context pointer, and an agent definition's `description` follows the model-invoked skill rules.
  [`MEMORY-FORMAT.md`](MEMORY-FORMAT.md) gives a default shape for a memory file and its `MEMORY.md` line, which a repo's own documented format overrides.

## Changed

- **The fix for a weak word runs the other way.**
  Upstream answers a no-op booster with a stronger word (*be thorough* → *relentless*).
  This version deletes the booster or replaces it with a demanding completion criterion, because current models over-apply a rule that is shouted at them.
- **Pointer-writing is aimed at more pointers.**
  The description triggers on memory files and context docs as well as skills and `AGENTS.md`.
- **Style.**
  One sentence per line, so a diff shows the sentence that changed, and tighter prose throughout.
- **Leading-word examples.**
  Upstream's *lesson*, *fog of war* and *tracer bullet* are gone from the definition, since a bare word does not show what it anchors; *tight* and *red* remain as the worked examples, and *spoke* illustrates reusing a word.

## Left out

Upstream material this version does not carry:

- **The co-location test**, that a document should read like documentation written for the agent; it is too subjective to check.
- **The "don't think of an elephant" illustration**; the mechanism is kept, framed as a content-word matcher dropping the negation rather than as human psychology.
- **"Assume every document carries restatements. Go find them."**, which adds emphasis to "hunt for restatements" without adding a criterion.
- Condensed router-skill and invocation sections.
- **`agents/openai.yaml`**, upstream's display metadata for another agent's skill browser.

The core vocabulary is upstream's — context pointer, the two loads, leading word, premature completion, post-completion steps, legwork, sediment — and is kept as is, so the two versions can be read side by side.
