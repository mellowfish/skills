---
name: writing-for-agents
description: Reference for writing anything an agent reads — a skill, an agent definition, an `AGENTS.md` or `CLAUDE.md`, a memory file or its index line, or a context doc an agent loads. Use before creating, editing, trimming, or pruning one.
---

# Writing for agents

Reference for writing any document an agent consumes.
The packaging differs — a skill, an `AGENTS.md`, a memory file, a doc reached by a link — but the writing does not: the same levers make each one predictable, because the agent takes the same *process* every run rather than producing the same output.

When the document is a skill or an agent definition, also read [`SKILL-MECHANICS.md`](SKILL-MECHANICS.md) for frontmatter and the invocation choice.

## Where text loads

Every document sits at one of three distances from the agent's window, and the distance decides how hard it must be pruned:

- **Always loaded** — `AGENTS.md` or `CLAUDE.md` and everything it imports, any memory index loaded at startup, and every skill and agent `description`.
  Each word is paid on every turn of every session.
- **Reached by a pointer** — a doc named by a link, a memory file behind its index line, a skill's body and its reference files.
  Paid only when the pointer fires.
- **Read during review** — a reviewer's rubric or calibration file, read by an agent working from a diff, which carries far less context pressure than the one implementing.

Standards that judge finished code belong in the review tier, not the always-loaded one: the implementer is the agent with the least room to hold them.
A mechanical standard belongs in neither — a lint rule or CI check enforces it without anyone reading anything.

## Context pointers

A **context pointer** is text held in context that names some out-of-context material and encodes the condition for reaching it.
A skill description is one; a memory index line is one; a line in `AGENTS.md` naming a doc is one.
The pointer's *wording*, not its target, decides when and how reliably the agent reaches the material.
A must-have target behind a weakly worded pointer is a variance bug: sharpen the wording first, and inline the material only if sharpening fails.

A pointer does two jobs: say what the material is, and list the **branches** that should trigger reaching it — a branch being a distinct case the material handles, so different runs take different paths through it.
Because a pointer is always loaded, it earns harder pruning than the body:

- **Front-load the leading word** — the start of the pointer does the triggering.
- **One trigger per branch.** Synonyms renaming one branch are that branch written twice; keep only genuinely distinct ones.
- **Cut identity the body already carries.**
- **A pointer is not a compressed copy of its rule.**
  An index line that restates the whole rule in miniature pays the rule's cost on every turn and again when the target is opened, gets pattern-matched instead of followed, and drifts from the target.
  Say what the material is about and when to open it, and stop.

## The two loads

Every document and pointer spends one of two budgets:

- **Context load** is the cost of always-loaded material on the agent's window — tokens and attention spent every turn whether or not it fires.
- **Cognitive load** is the cost on the human: knowing which documents exist and when to reach for each.
  The human is the index.
  It is the price of human agency, not something to minimise — spend it where the human's judgement matters, remove it where it does not.

Material behind a pointer escapes context load at the price of the pointer's own line; material with no pointer at all rides entirely on cognitive load.

## Information hierarchy

A document is built from **steps** (the ordered actions the agent performs) and **reference** (definitions, rules, facts consulted on demand), mixed freely.
The core decision is where each piece sits on a ladder ranked by how immediately the agent needs it:

- **In-file step** — what the agent does, in order.
- **In-file reference** — consulted on demand; often a legitimately flat peer set, which is fine.
- **Disclosed reference** — pushed to a separate file behind a pointer: a sibling file in the same folder, or a doc anywhere else that any document can point at.

Push too little down and the top bloats; push too much and you hide material the agent needs.
That tension is the whole decision.

**Progressive disclosure** is the move down the ladder, and its test is branching: inline what every branch needs, push behind a pointer what only some branches reach.
In-file reference that should have been disclosed buries the steps around it and turns attending to them into a coin flip.

**Co-location** decides what sits beside a piece once it is placed: keep a concept's definition, rules, and caveats under one heading, so reading one part brings its neighbours.
The test is that the document reads like documentation written for the agent.
Scattering fragments one meaning across many places; duplication repeats one meaning in two — different failures.

**Sprawl** is a document simply too long, even when every line is live.
Attention thins across the excess; the cure is the ladder — disclose, and split by branch or sequence so each path carries only what it needs.

## Steps and completion criteria

Every step ends on a **completion criterion**, the condition that tells the agent the step is done.
Two properties make it a lever:

- **Clarity** — can the agent tell done from not-done?
  A vague bound invites **premature completion**: attention slips to *being done*, pulled forward by the **post-completion steps** still visible ahead.
  Sharpen the bound first.
  Only if it is irreducibly fuzzy *and* the rush is observed, hide the later steps by splitting the sequence — which only works across a real context boundary, a subagent or a fresh session; an inline call leaves them in view.
- **Demand** — how much it requires.
  "Every modified model accounted for" forces thorough work where "produce a change list" does not.
  Demand drives **legwork**, the digging latent in the wording rather than written as its own step, and it binds flat reference as well as steps: "every rule applied".

The strongest criteria are both checkable and exhaustive.

## When to split

Splitting one document into two spends one of the two loads, so split only when the cut earns it:

- **By sequence** — where later steps tempt the agent to rush the one in front of it.
  Merging sequences has the reverse effect.
- **By invocation** — see [`SKILL-MECHANICS.md`](SKILL-MECHANICS.md).

## Leading words

A **leading word** is a compact concept the model already holds from pretraining, which the agent thinks with while running the document — *lesson*, *fog of war*, *tracer bullet*.
Repeated as a token, never as a sentence, it anchors a whole region of behaviour in the fewest tokens.
A coined word recruits no priors, so it pays in definition what a pretrained word gives free; reach for an existing word first, and once a set of documents runs on a word, reuse it rather than paraphrase it.

It anchors twice: in the body, the agent reaches for the same behaviour every time the word appears; in a pointer, a word shared across prompts, docs and code links them and makes the material easier to reach.

Hunt for restatements a leading word would retire — a triad spelled out at three sites, a pointer spending a sentence to gesture at one idea.
Assume every document carries some:

- "fast, deterministic, low-overhead" → *tight* (a *tight* loop).
- "a loop you believe in" → *red*, a binary observable: the loop goes red on the bug, or it doesn't.

## Negation

Steering by prohibition drags the forbidden behaviour into context and can make it *more* available: the negation is a weak modifier the strongly activated concept overruns, so the ban half-reads as an instruction.
Prompt the **positive** wherever the rule allows it: state the target behaviour so the banned one never needs saying.

That advice stops at guardrails.
A "never" rule backed by a permission deny rule or a hook, or written after a real incident, is a hard line, and it stays worded as a prohibition.
Pair it with its positive target so attention lands on what to do, but never soften or delete the "never" itself to satisfy this section.
An automated permission check judges danger, not house rules, so a convention that matters is enforced by a deny rule while the prose says why — the two work as a pair, and losing the prose half leaves the agent planning around the block.

## Pruning

- **Single source of truth.**
  Each meaning lives in one authoritative place, so changing the behaviour is a one-place edit.
  Duplication costs tokens and maintenance, and inflates a meaning's prominence past its real rank — across files as much as within one.
- **The environment is a source of truth too** — `package.json` scripts, config, directory layout, `--help` output.
  A document restating it is a cache, worth its load only when the lookup is expensive.
  Write down what the agent cannot find by looking: the unwritten convention, the reason behind a choice, the gotcha no config confesses.
- **Relevance.**
  A line that never bears on the task, or has gone stale, is load with no return.
  Without a pruning habit the default fate is **sediment**: stale layers that settle because adding feels safe and removing feels risky.
- **No-ops.**
  An instruction the model already obeys by default pays load to say nothing.
  The test is model-relative, whether it changes behaviour versus the default, so settle a disagreement by running the document, not by debate.
  When a sentence fails, delete the whole sentence rather than trim words from it.
  A generic booster (*be thorough*) is a no-op too: delete it, or replace it with a demanding completion criterion (*every modified model accounted for*).
  A louder word is not the fix, because current models over-apply a rule that is shouted at them.

Sediment and scar tissue look alike and are not the same.
A `Why:` paragraph, or a clause that names the incident that produced a rule, is the reason behind a choice — exactly what the environment cannot supply — and it is what stops a rule being re-litigated or compressed into something wrong.
A shortened rule that drops its incident tends to drop the very case it was written for.
Before cutting a clause, check whether an incident stands behind it; if one does, the clause stays.
