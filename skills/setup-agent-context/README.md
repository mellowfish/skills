# setup-agent-context

A skill that lays down a home for a repo's agent context: the manifests agents read on startup, an `.ai/` folder of short, focused docs they import, and a gitignored corner for what is true of one developer alone.
It works in a new repo or one that already has an `AGENTS.md` or `CLAUDE.md`, moving what is there into the new shape item by item.

This page is also the plain-language guide to that layout, for anyone reading or maintaining a repo that uses it.

## What it does

You run it yourself — `/agent-docs:setup-agent-context` from the plugin, or `/setup-agent-context` from a copied folder — since setting up a repo is a one-time act, not something an agent should start on its own.

1. **It reads the repo**: any existing agent files, the stack, the scripts that format, lint and test, any formatter that rewrites Markdown, and who commits here.
2. **It asks everything at once**, each question with a proposed answer: the project's name and a paragraph on what it is and why it exists, whether one developer or a team works here, whether any context is shared with other repos, and where each item of existing content should move.
3. **It copies the [template](template/)**, filling in the answers, merging into files that already exist, and appending its lines to `.gitignore`.
4. **It wires up shared context**, if you have any.
5. **It checks its work**: every import resolves, both manifests import the same files, the local folder is ignored, and no placeholder or machine-specific path is left behind.

It writes files only.
It never commits, pushes or creates a repository, so you review the result before anything lands.

The agent follows [`SKILL.md`](SKILL.md), and reads [`LAYOUT.md`](LAYOUT.md) for what each part is for.

## The layout

```text
AGENTS.md               # the manifest most agents read
CLAUDE.md               # Claude Code's manifest; the same imports
.ai/
  project.md            # what this is, why it exists, who works on it
  MEMORY.md             # index of cross-session memories
  memory/               # one file per memory
  stack.md              # tools and the reasons they were chosen
  conventions.md        # code rules specific to this project
  workflow.md           # checks, commands, how work lands
  review-calibration.md # added when the repo is first reviewed
  local/                # gitignored, except its README
    personal.md         # one developer's imports
  shared/<tier>/        # optional: context true of several repos
```

### Two manifests, one import list

[`AGENTS.md`](template/AGENTS.md) is the file most coding agents read on startup, and [`CLAUDE.md`](template/CLAUDE.md) is [Claude Code](https://claude.com/product/claude-code)'s.
Both hold a short preamble and the same list of `@` imports, kept in step by hand; neither holds facts about the project.
Keeping facts out of the manifests means there is one place for each, whichever agent is reading.

### Spine and spokes

The files the manifests import are the **spine**, loaded into every session:

- [`project.md`](template/.ai/project.md) — what the project is, why it exists, and who it is for.
- [`MEMORY.md`](template/.ai/MEMORY.md) — the memory index, below.
- [`stack.md`](template/.ai/stack.md) — the languages, frameworks and tools, and why the less obvious ones were chosen, so they are not argued over again.
- [`conventions.md`](template/.ai/conventions.md) — code rules specific to this project; an empty section is honest, an invented one is not.
- [`workflow.md`](template/.ai/workflow.md) — how to run the checks and how work lands.

Everything else is a **spoke**: a doc about one subject, such as a subsystem's quirks or a list of rejected choices, linked from the spine file nearest its subject and opened only when the work touches it.
The link says when to read it, not what it contains — "read when writing photo metadata", not "photo metadata patterns" — because the line is there to trigger the read.

Every spine file is paid for in every session, so the spine stays small and detail moves out to spokes.
Setup creates the spine and nothing else; spokes arrive when the project grows into them.

When three or more spokes share a theme, they can get their own small catalog, an `INDEX.md` the manifests import, so their triggers are always in view while the spokes themselves stay unread until needed.

### Memory

`MEMORY.md` is an inbox for facts worth carrying from one session to the next that have no better home yet.
Each memory is a short file under `memory/`, with one line in the index saying when it applies.

A memory is staging, not a destination.
Once a fact proves durable it moves into the spine file or spoke where it belongs, and leaves the index.
So setup creates no memories: anything it moves from existing files is already durable, and goes straight to its home.

### Local context

`.ai/local/` is for what is true of one developer or one machine, and is gitignored except for [its README](template/.ai/local/README.md).
Its entry point, [`personal.md`](template/.ai/local/personal.md), holds only imports and links, so it stays small however much local context grows; both manifests import it, and setup creates it, so that import never points at nothing.

Whether a preference such as how someone likes commits made belongs here depends on who works in the repo.
In a one-developer repo it is simply repo context, and is committed; in a shared repo it is one person's, and stays local.

A developer who keeps context in another repo, such as rules they follow across all their projects, can link that directory into `.ai/local/` and import its index from `personal.md`.
An import that leaves the repo may silently fail to load, while one that stays inside `.ai/local/` and crosses a symlink loads reliably.

### Shared context

Context true of several repos, such as a team's rules, can live in `.ai/shared/<tier>/`, a committed copy of a canonical folder kept elsewhere, with an `INDEX.md` the manifests import.
The copy is refreshed from its source and never edited in place; a repo that needs to differ says so in its own `.ai/` docs, naming the shared rule it overrides.

A fact moves as its scope becomes clear: a local fact that turns out to be true of the project is promoted into `.ai/`, and a repo fact true of every repo is promoted into its shared tier.

### Review calibration

`.ai/review-calibration.md` tells a reviewing agent what a failure costs in this repo, so it can judge which findings matter and how much.
It answers five questions:

- **Blast radius** — who or what is hurt when something here goes wrong.
- **Failure mode** — whether a failure is loud and retryable, silent, visible to users, or permanent.
- **Irreversible surfaces** — what cannot be taken back once it happens, such as a shipped build, a destroyed resource or a published secret.
- **Out of scope** — what a review should leave alone here.
- **Severity guidance** — anything specific to this repo about what earns a High, a Medium or a Low.

It is a spoke read by the reviewer, not the agent writing the code, so standards that judge finished code go here rather than in the always-loaded spine.
Setup does not create it; it arrives the first time the repo is reviewed, and [`branch-review`](../branch-review/) drafts one for you to confirm when it is missing.

**It stays per repo, and never moves into shared context.**
One product can span a private backend service, where a failed request is retried, and a shipped mobile build that cannot be recalled, and the two need opposite answers.
Repos do not group by stack either: two services on the same framework can differ in who can reach them, and one of them can be the boundary that decides who is allowed to do what.
What carries across repos is the five questions, not the answers.

### Writing in the layout

- **Files that carry `@` imports are formatted by hand.**
  A Markdown formatter can rewrite an import path, so keep `AGENTS.md`, `CLAUDE.md`, every `MEMORY.md` and `INDEX.md`, `.ai/local/` and `.ai/shared/` out of it; setup offers to add them to the formatter's ignore file.
- **One sentence per line**, so a diff shows the sentence that changed.
- **Docs for people state their own facts.**
  A `README.md` or runbook never sends its reader into `.ai/` for a rule: those files are written for agents, and get reworded and moved as that context is tidied, stranding any human doc that pointed at them.

## Installing

In Claude Code, it comes with the `agent-docs` plugin from this repo's [marketplace](../../.claude-plugin/marketplace.json), beside [`writing-for-agents`](../writing-for-agents/), which covers how to write the documents inside the layout:

```text
/plugin marketplace add mellowfish/skills
/plugin install agent-docs@mellowfish
```

Or copy this folder, `template/` included, into your own skills directory, such as `~/.claude/skills/setup-agent-context/`.
It is in the cross-agent [`SKILL.md` format](https://agentskills.io), so another agent that reads that format can use the folder as is.

## What it needs

- A git repository to set up; the skill reads its history to see who works there, and checks the ignore rules it adds.
- Nothing else: there are no scripts.
