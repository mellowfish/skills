# The agent-context layout

The reference half of [`setup-agent-context`](SKILL.md): what each part of the layout is for, and the rules that keep it working after setup.
How to write the documents inside it — pointers, pruning, memory entries — is [`writing-for-agents`](../writing-for-agents/SKILL.md).

## Entry points

`AGENTS.md` is the manifest most agents read, and `CLAUDE.md` is Claude Code's.
Both carry the loading rules and the full `@` import list, kept in step: the preambles may differ, the imported files may not.
Neither holds facts about the project; those live in the files they import.

## Spine and spokes

The files the manifests `@`-import are the **spine**, loaded in every session: `project.md`, `MEMORY.md`, `stack.md`, `conventions.md` and `workflow.md` under `.ai/`.
Everything else is a **spoke**, reached by a plain Markdown link from the spine and opened only when its trigger matches the work.

Setup lays down the spine and `.ai/local/`, nothing more.
Spokes such as a `style/` folder, `rejected-choices.md` or `review-calibration.md` arrive when the project grows into them; an empty file for a doc nobody has needed yet is ceremony.

A link to a spoke is a load trigger, not a contents summary:

- ✅ `exif-usage.md — Read when reading or writing photo or video metadata.`
- ❌ `exif-usage.md — EXIF read/write patterns.`

## Index hubs

An **index hub** is a small catalog the manifests `@`-import, so the triggers for a cluster of spokes ride in every session while the spokes stay lazy.
`MEMORY.md` is the one every repo has from the start, and keeps that name because it is Claude Code's auto-memory convention.

Make another, at `<cluster>/INDEX.md`, when about three or more spokes share a trigger theme, or when the index itself carries a map worth always having.
Short of that, one link from the nearest spine file beats a new hub.

## Context levels

Context comes in levels by who it is true for, and only one rule is fixed: **local context is gitignored, and shared context is committed** with the rest of `.ai/`.

- **Repo** — `.ai/` itself, committed: what is true of this project.
- **Local** — `.ai/local/`, gitignored except its README: what is true of one developer or one machine.
  Its entry point, `personal.md`, holds imports and links only — it imports a local `MEMORY.md`, a linked tier's index and any standing preferences, and links local spokes — so it stays small however much local context grows.
  It always exists, so the manifests' import of `personal.md` never dangles on the machine that set it up.
  Whether a preference belongs here depends on the repo's audience, recorded in `project.md`: in a one-developer repo it is repo context and is committed, and only in a shared repo is it one person's and kept local.
- **Shared** — `.ai/shared/<tier>/`, committed, each tier with an `INDEX.md` the manifests import: what is true of several repos, such as a team's rules or one person's rules across their projects.
  It is created only when a repo has such context.

Two optional enhancements keep the outer levels current:

- **A symlink in `.ai/local/`** to context kept in another repo, imported from `personal.md`.
  An `@` path leaving the repo may not load, and fails silently when it doesn't; one that stays inside `.ai/local/` and crosses a symlink does.
  Link the directory, so the links inside it resolve.
- **A synced copy in `.ai/shared/`**, refreshed from a canonical tree by a script or a copy by hand.
  Setup makes the first copy and authors nothing inside it, so the first refresh changes only what changed upstream.
  Don't edit the copy, since the next refresh overwrites it; a repo that needs to differ states the override in its own `.ai/` doc, naming the default it replaces.

A fact moves inward or outward as its scope becomes clear: a local fact true of the project is promoted into `.ai/`, and a repo fact true of every repo is promoted into its shared tier.

## Memory

`MEMORY.md` is the inbox for cross-session facts that have no better home yet, and each memory is staging: once durable, it migrates into the `.ai/` doc it belongs in and is retired.
So setup creates none: content it migrates is already durable, and goes straight to a spine file or a spoke.
The shape of an entry and its file is [`writing-for-agents`' memory format](../writing-for-agents/MEMORY-FORMAT.md).

## Review calibration

`.ai/review-calibration.md` is the repo's policy for code review: what counts as a finding here, what severity means, and what to leave alone.
It is a spoke, read by the reviewing agent rather than the implementing one, so standards that judge finished code belong in it and not in the spine.
Create it when the repo first gets reviewed, not at setup.

## Authoring rules

- **Files that carry `@` imports are formatted by hand.**
  A Markdown formatter can rewrite an import path or escape characters inside it, so exclude `AGENTS.md`, `CLAUDE.md`, `MEMORY.md`, every `INDEX.md` and `.ai/local/` from any formatter that reserializes Markdown.
  Exclude `.ai/shared/` too: a synced copy is never edited here, not even by a formatter.
- **One sentence per line**, so a diff shows the sentence that changed; a run of lines that is semantically a list is a real `-` list, or it renders as one paragraph.
- **Human-facing docs never point into `.ai/`.**
  A `README.md` or runbook states its facts itself; `.ai/` is how the agent understands the repo, not documentation for a person.
