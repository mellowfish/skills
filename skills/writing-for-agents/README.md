# writing-for-agents

A reference skill for writing anything an agent reads: a skill, an agent definition, an `AGENTS.md` or `CLAUDE.md`, a memory file and its index line, or a context doc.
Your agent reaches for it before creating, editing or pruning one of those, including when you ask it to "remember this".

## What it does

It holds the levers that make an agent take the same process every run, whatever the packaging of the document:

- **Where text loads.** A document is always loaded, reached by a pointer, or read only during review, and that distance decides how hard it has to be pruned.
  Standards that judge finished code belong with the reviewer, not in the always-loaded files the implementing agent carries; a mechanical standard belongs in a lint rule or a CI check, where nobody has to read it.
- **Context pointers.** A skill's description, a memory index line, a line naming a doc: the pointer's wording, not its target, decides when the agent reaches the material, so it names the cases that should trigger it, front-loads its leading word, and never restates the rule it points to.
- **The two loads.** Always-loaded text costs the agent's window every turn; text with no pointer at all costs you, who have to remember it exists and when to reach for it.
- **Information hierarchy**: what stays in the file as steps or reference, and what moves behind a pointer, judged by whether every path through the document needs it.
- **Steps and completion criteria**: each step ends on a condition the agent can check, and a demanding one drives the digging a vague one skips.
- **Leading words**: a word the model already knows, such as *tight* for "fast, deterministic, low-overhead", anchors a whole behaviour in one token, and is reused rather than paraphrased.
- **Negation**: state the behaviour you want rather than the one you forbid, except for a guardrail backed by a permission rule or written after a real incident, which stays a "never".
- **Pruning**: one source of truth for each meaning, the environment counted as one, and stale or no-op lines cut whole.

Two branches load only when they apply:

- [`SKILL-MECHANICS.md`](SKILL-MECHANICS.md) — frontmatter, the choice between a skill the model invokes and one you invoke, and wiring a skill or agent in.
- [`MEMORY-FORMAT.md`](MEMORY-FORMAT.md) — a default shape for a memory file and its line in a `MEMORY.md` index, which a repo's own documented format overrides.

The agent reads [`SKILL.md`](SKILL.md) when the skill fires.

## Installing

In [Claude Code](https://claude.com/product/claude-code), it comes with the `agent-docs` plugin from this repo's [marketplace](../../.claude-plugin/marketplace.json), beside [`setup-agent-context`](../setup-agent-context/):

```text
/plugin marketplace add mellowfish/skills
/plugin install agent-docs@mellowfish
```

Or copy this folder into your own skills directory, such as `~/.claude/skills/writing-for-agents/`.
It is in the cross-agent [`SKILL.md` format](https://agentskills.io), so another agent that reads that format can use the folder as is.

## What it needs

Nothing beyond the agent: it is reference text, with no scripts.

## Credits

Adapted from [Matt Pocock's skill of the same name](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents), which is MIT-licensed; that notice travels with this folder in [`CREDITS.md`](CREDITS.md).
If you know his version, [`UPSTREAM.md`](UPSTREAM.md) lists what this one adds and changes.
