---
name: setup-agent-context
description: Set up a repo's agent context — AGENTS.md and CLAUDE.md, an `.ai/` spine with a memory index, gitignored local context, and optionally shared context — in a new repo or one that already has some.
disable-model-invocation: true
---

# Set up agent context

Lay down the agent-context layout in the current repo, new or existing, and leave it ready to work in.
What each part is for, and the rules that keep it working, are in [`LAYOUT.md`](LAYOUT.md); read it before the first step.

This skill writes files only.
It does not commit, push or create a repository.

## 1. Read the repo

- Note whether `AGENTS.md`, `CLAUDE.md`, `.ai/` or `.gitignore` already exist, and read every one that does.
- Note the stack from what is checked in — a package manifest, a lockfile, a toolchain file, source files and their config — and any scripts that format, lint, typecheck or test.
- Note any formatter that rewrites Markdown, such as Prettier run over `.` or remark run with `--output`, and the ignore file it reads.
- Note who works here: the commit authors (`git shortlog -sn --all`), and whether a `LICENSE` or `CONTRIBUTING` file invites others in.
- Read the `README.md`, if there is one, for what the project is and why it exists.

Done when you can say, for each file in [`template/`](template/) — including the hidden `.ai/` folder — whether it is new or meets existing content, with `template/gitignore` meeting the repo's `.gitignore`, and whether a Markdown formatter runs.

## 2. Ask, once

Put every question in one message, each with your proposed answer, and wait for the reply.
A question with follow-ups lists each option's follow-ups under it, so one reply answers everything.

- **The name** for the manifests' headings: the heading of an existing `AGENTS.md` or `CLAUDE.md`, else the `README.md`'s, else the package manifest's name, else the directory's.
- **Shared context**: is any of this repo's agent context true of other repos too, such as a team's rules or the developer's own rules across projects?
  - **None** — the default; no `.ai/shared/`.
  - **A synced copy**, committed under `.ai/shared/<tier>/` — ask for the tier's name, where its canonical copy lives, and how it is refreshed.
  - **A per-machine link**, gitignored in `.ai/local/` — ask for the directory's absolute path and which index file in it to load, such as its `MEMORY.md`.
- **The audience**: does one developer work in this repo, or is it shared, by a team or the public?
  Propose it from the authors and licence files step 1 found, and say so when the answers disagree — a single author with a team tier proposed is worth a second look.
- **The project paragraph** for `.ai/project.md`: what this is and why it exists, and nothing about tooling, which `stack.md` holds.
  Propose it from the `README.md`, else from the existing agent files; when nothing says why the project exists, beyond who it is for, ask.
- **The formatter's ignore file**, when step 1 found a Markdown formatter: propose adding `AGENTS.md`, `CLAUDE.md`, `**/MEMORY.md`, `**/INDEX.md` and `.ai/local/`, plus `.ai/shared/` when a synced copy is chosen, creating the file if there is none.
- **Existing content**, when step 1 found an `AGENTS.md`, `CLAUDE.md` or `.ai/` file: where each item of it will move, item by item rather than section by section.
  Human-facing docs such as `CONTRIBUTING.md` stay where they are and are not copied: the agent can read them.
  - **A fact about the project** goes to the spine file whose section owns its subject: commands and how work lands to `workflow.md`, code rules and no-go areas to `conventions.md`, tools and the reasons they were chosen to `stack.md`.
    Anything else — a known issue, a workaround, a subsystem's quirks — becomes a spoke under `.ai/`, named for its subject and linked from the nearest spine file with a load trigger.
    An item whose parts have different homes is split between them.
  - **A preference**, such as how someone likes commits or reviews done, follows the audience.
    In a one-developer repo it is repo context, and goes to the spine file that owns its subject like any other fact.
    In a shared repo it is one person's: check its author with `git blame`, and when that is the person running setup it goes word for word into `.ai/local/preferences.md`; when it is someone else, ask, since moving it would take it out of their sessions.
  - **Setup creates no memories.** Migrated content is already durable, so it goes to its home directly.

## 3. Lay down the template

Copy every file from [`template/`](template/), hidden ones included, into the repo, replacing `{{name}}`, `{{audience}}` and `{{description}}` with the agreed answers.

- **`gitignore`** is not copied as a file: append its lines to the repo's `.gitignore` after a blank line, or create the file with them, and skip lines already present.
- **An existing `AGENTS.md` or `CLAUDE.md`** is replaced by the template once every item in it has moved where step 2 agreed.
  Any other existing file is merged, keeping its content.
  Nothing is dropped without being listed in the report.
- **`stack.md`** gets the language and runtime the checked-in source and config show, the frameworks and libraries the code is built on or a fact in `.ai/` names, and the tools its scripts invoke — not every dependency.
  A language counts only when files or config in it are checked in.
- **`workflow.md`** gets the scripts that format, lint, typecheck or test, and any rule about how work lands, such as a check that must pass before a commit.
  Name the full gate only when one script runs every check, and otherwise say there is none yet.
- **`project.md`**'s Layout section gets one line per checked-in top-level directory other than `.ai/`.
- **A preference kept local** goes in `.ai/local/preferences.md`, `@`-imported from the Imports section of `personal.md`, so it loads in every session as it did before.
- **Placeholders**: a template section holds `Nothing yet.` and an HTML comment saying what belongs there.
  A section that gets content loses both; a section with nothing found keeps both.
  Leave out anything you would be guessing.
- **The formatter's ignore file**, when step 2 agreed it, gets the agreed patterns, skipping lines already present.

## 4. Wire shared context

Only for the answer given in step 2.
Never write into the linked directory or the canonical copy: both are owned outside this repo.

- **A synced copy**: copy the contents of the canonical directory into `.ai/shared/<tier>/`, as they are, adding nothing of your own.
  Add `@.ai/shared/<tier>/INDEX.md` to both `AGENTS.md` and `CLAUDE.md`, after the `.ai/` spine and before the local import, under an HTML comment naming the tier and its source in a form that means the same on every machine — a repository URL, or a folder of a named repository, never a local path.
  Add a `## Shared context` section to `workflow.md` saying, in the same portable terms, where the tier comes from and how it is refreshed.
  When the canonical copy is not reachable from this machine, or has no `INDEX.md`, skip the tier and its import, and list it in the report as still to do.
- **A per-machine link**: create a symlink in `.ai/local/` to the directory's absolute path, named after the directory unless that clashes with `memory`, `MEMORY.md`, `README.md`, `personal.md` or `preferences.md`, in which case prefix it with `linked-`.
  Add `@<link-name>/<index-file>` to the Imports section of `.ai/local/personal.md`; the path is relative to `personal.md`.

## 5. Verify

Every check below passes before you report.

- Every line that begins with `@`, outside fenced code blocks, in `AGENTS.md`, `CLAUDE.md` and every file they import, followed recursively, names a file that exists, resolved relative to the importing file.
  An `@` in prose or in backticks is not an import.
  A broken import inside a linked directory or a synced tier is reported, not fixed, and does not fail this check.
- Every relative Markdown link in a file this skill wrote resolves.
- `AGENTS.md` and `CLAUDE.md` have the same `@` lines.
- `git check-ignore -q .ai/local/personal.md` exits 0, and `git check-ignore -q .ai/local/README.md` exits 1.
- No `{{` placeholder is left in any file this skill wrote, and no committed file names a path on this machine.
- A synced tier matches its canonical copy (`diff -r`).
- When step 2 agreed a formatter change, its ignore file lists every agreed pattern.

## 6. Report

- The files created, merged and replaced, and where each item of existing content went.
- What is untracked and waiting to be committed, and, separately, the gitignored local files that stay on this machine.
- Anything still to do, such as a synced tier that could not be copied.
- In a shared repo with a per-machine link, that the preferences in `.ai/local/preferences.md` could move into the linked tier, as the developer's call.
- That `.ai/review-calibration.md` and other spokes arrive later, when the repo needs them.
