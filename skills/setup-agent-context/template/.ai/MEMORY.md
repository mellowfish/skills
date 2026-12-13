# Memory

Short-term memory inbox for this repo.
Capture a cross-session fact here as `memory/<type>_<slug>.md`, with the slug in snake case, and index it below (`- [Title](memory/file.md) — **when to open it**.`).
In a repo others share, a fact about one person goes in `.ai/local/` instead.

**Memories are staging, not the destination.** When one proves durable it migrates into the `.ai/` doc it belongs in, and is retired from here.

Memory files carry the same frontmatter shape Claude's auto-memory uses:

```markdown
---
name: <slug, in kebab case>
description: <one-line summary, used to decide relevance during recall>
metadata:
  type: feedback | project | reference
---
```

A `feedback` or `project` memory follows the fact with a `**Why:**` paragraph and a `**How to apply:**` list.
Link related memories with `[[their-name]]`.

## Feedback

Nothing yet.

## Project

Nothing yet.

## Reference

Nothing yet.
