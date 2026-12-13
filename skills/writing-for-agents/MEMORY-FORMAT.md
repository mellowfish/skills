# Memory format

The memory branch of [`writing-for-agents`](SKILL.md): the shape of a memory file and of its line in a `MEMORY.md` index.
It is a default.
When the repo documents its own memory format, follow that instead, and read this only for what it leaves unsaid.

## The index

A `MEMORY.md` is loaded at startup, so every line in it is always-loaded context.
It opens with a short preamble saying what the memories in it are scoped to, then one section per memory type — `## Feedback`, `## Project`, `## Reference`, `## User` — each empty one saying `Nothing yet.`
An index committed with a repo leaves out `## User`: a fact about a person belongs in context that stays out of the repo's history.

Each entry is one line:

```markdown
- [Run the fixing formatter, not the check](memory/feedback_run_format_not_check.md) — **before running a formatter or linter**.
```

The title and the hook after the dash are a context pointer, so every pointer rule in `SKILL.md` applies.
The hook names the moments that should open the file, and the rule itself stays in the file.

## The memory file

One fact per file, under `memory/`, opening with frontmatter:

```markdown
---
name: run-format-not-check
description: Run a formatter's fixing variant, never its check variant, which only reports and costs a second round-trip.
metadata:
  type: feedback
---
```

- **`type`** sorts it into an index section: `user` for who the person is and how they work, `feedback` for a correction or preference about how to do the work, `project` for a fact about the work itself, `reference` for where to find something.
- **`description`** is what recall reads when deciding relevance, so it says what the fact is, in one line.
- **Filename**: the `name` with its type prefixed and in snake case, `<type>_<slug>.md`, for `feedback`, `project` and `reference`; the `name` as is, with no prefix, for `user`.

The fact follows the frontmatter.
A `feedback` or `project` memory then carries a `**Why:**` paragraph and a `**How to apply:**` list.
The why is the scar tissue `SKILL.md` protects from pruning: the incident or reason that keeps the rule from being re-litigated or misapplied.
The how-to-apply list turns the rule into the moments and actions where it bites.

Link a related memory with `[[its-name]]`.

## Adding and retiring

- **Extend before adding.**
  When something new arrives, check whether an existing memory already covers it and extend that file; one fact split across two files, or across two indexes, is worse than a long file.
- **Memory is staging.**
  When a memory proves durable, it moves into the doc it belongs in — a convention into the conventions doc, a fact about the stack into the stack doc — and its file and index line are retired.
