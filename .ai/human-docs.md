# Human docs

How to write the markdown that people read on GitHub, rather than agents read in a session.

## Which docs these are

- **Human docs** are every `README.md`, `CREDITS.md`, `UPSTREAM.md` and `MAINTAINING.md`, at any level, and anything else written mostly for a person browsing the repo.
- **Agent docs** — `SKILL.md`, a skill's phase files, agent definitions, `.ai/`, `AGENTS.md` and `CLAUDE.md` — are not in scope.
  A link there is a pointer an agent follows, governed by the `writing-for-agents` skill, not a convenience for a reader.
- **A skill folder's `README.md` is the page for someone adopting the skill**: what it does, what it needs, how to install and set it up.
  GitHub shows it when a reader follows a link to the folder, as the root README's skill links do, so maintainer notes go in a `MAINTAINING.md` beside it, linked from the README.
- **Planning docs** are read by both, but are deleted when their work lands, so nothing here is enforced on them.

## Link what you name

A reader on GitHub should be able to click through to anything a human doc mentions.

- **Link a repo file or folder the first time a doc names it**, with a relative link, so it resolves in the rendered page and in a fork.
  Later mentions may stay bare.
  A code span keeps its formatting inside the link text.
- **That holds beyond the doc's own folder.** A skill README naming the repo's marketplace links `../../.claude-plugin/marketplace.json`.
- **A generic name is not a reference to this repo's copy.** When a doc means "a repo's `AGENTS.md`", link the most useful concrete example — usually a skill's template — or leave it bare; never point it at this repo's own `AGENTS.md` by default.
- **Link the external pages a doc implies**: a tool on first mention (Claude Code, `gh`), an upstream project, a spec or doc page a claim rests on.
- **A file in another repo gets a full GitHub URL**, since a relative link resolves only inside its own repo.
  Pin it to a commit, as `UPSTREAM.md` files do, when the claim depends on that file's content at the time.

## A human doc carries its own copy

**Never point a human doc at agent context as the place a rule lives.**
Anything a reader needs is stated in the human doc itself, even when an `.ai/` spoke, `AGENTS.md` or `CLAUDE.md` says the same thing.

- **Why:** agents trimming duplication have turned a human doc's rule into "see the AI context file", making a spoke the source of truth.
  Context files are written for agents and get reworded, moved or deleted as context housekeeping, with nothing to flag the human doc they strand.
- **The duplication is deliberate**, not drift to collapse: when trimming, prune within a tier, never a human doc's text into a pointer at an agent doc.
  When the two disagree, fix both.
- **The pointer runs one way:** an agent doc may link a human doc freely.
- **A skill's own files are not agent context in this sense.** `SKILL.md`, its phase files, its agents and its template are what the repo ships, so a README describing them links them like any other file.
  The same goes for naming `.ai/` or `AGENTS.md` as a concept, or a doc under `.ai/` describing its own tier.
- **This repo's own context file may be linked as an example** of a practice the human doc has already explained in full, such as a README on calibration linking this repo's `.ai/review-calibration.md`.
  The reader gets a real file to look at, and loses nothing if it is later reworded or moved.
  Put `<!-- doc-links: example -->` on its own line just above, so the checker lets the next line through and a reviewer sees the intent; GitHub does not render it.

## What not to link

- **A gitignored file**, such as anything under `.ai/local/` but its README: the link dead-ends on GitHub and on a fresh clone.
  Naming a gitignored folder as a concept is fine, in a code span.
- **A planning doc**, from outside `planning/`: it is deleted when its work lands, and the link dead-ends with nothing to flag it.

## The check

`npm run lint:doc-links` flags a code span in a human doc that names an existing file or folder next to the doc, without a link at or before it.
It also flags a link from a human doc outside `.ai/` into `.ai/` or to the root `AGENTS.md` or `CLAUDE.md`, unless the example marker sits just above it.
It cannot catch a deferral in prose, judge mentions further afield, prose mentions without a code span, or external pages, so those stay on the writer.
Its header comment in `bin/check-doc-links.ts` lists what it skips and why.
