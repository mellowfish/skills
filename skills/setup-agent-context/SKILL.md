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

- Note whether `AGENTS.md`, `CLAUDE.md`, `.ai/` or `planning/` already exist, and read every one that does.
- Note the stack from what is checked in — a package manifest, a lockfile, a toolchain file — and any scripts that format, lint, typecheck or test.
- Read the `README.md`, if there is one, for what the project is.

Done when you can say, for each file in [`template/`](template/), whether it is new or meets existing content.

## 2. Ask, once

Put every question in one message, each with your proposed answer, and wait for the reply.

- **The project paragraph** for `.ai/project.md`: one paragraph on what this is and why it exists, proposed from the `README.md` when there is one.
- **Shared context**: is any of this repo's agent context true of other repos too, such as a team's rules or the developer's own rules across projects?
  - **None** — the default; no `.ai/shared/`.
  - **A synced copy** — a tier under `.ai/shared/<tier>/`, committed, refreshed from wherever the canonical copy lives.
  - **A per-machine link** — a symlink in `.ai/local/` to context kept elsewhere, imported from `personal.md` and never committed.
- **Existing content**, when step 1 found any: where each section of the current `AGENTS.md`, `CLAUDE.md` or `.ai/` files will move, as a short list.

## 3. Lay down the template

Copy each file from [`template/`](template/) into the repo, replacing `{{name}}` with the repo's name and `{{description}}` with the agreed paragraph.

- **`gitignore`** is not copied as a file: append its lines to the repo's `.gitignore`, creating one if there is none, and skip lines already present.
- **A file that already exists** is merged, not overwritten: its content moves where step 2 agreed, and nothing is dropped without being listed in the report.
- **`stack.md` and `workflow.md`** get what step 1 found — the locked choices visible in the repo, and the check scripts with the one that is the full gate — and stay `Nothing yet.` where nothing was found.
  Leave out anything you would be guessing.

## 4. Wire shared context

Only for the answer given in step 2.

- **A synced copy**: create `.ai/shared/<tier>/INDEX.md` stating what the tier holds and where its canonical copy lives, then add `@.ai/shared/<tier>/INDEX.md` to the spine in both `AGENTS.md` and `CLAUDE.md`.
- **A per-machine link**: create the symlink in `.ai/local/` to the directory, by absolute path, and add its `@` import to `.ai/local/personal.md`.

## 5. Verify

Every check below passes before you report.

- Every `@` import in `AGENTS.md`, `CLAUDE.md` and `.ai/local/personal.md` names a file that exists.
- `AGENTS.md` and `CLAUDE.md` import the same files.
- `git check-ignore .ai/local/personal.md` prints the path, and `git check-ignore .ai/local/README.md` prints nothing.
- No `{{` placeholder is left in any file this skill wrote.

## 6. Report

List the files created and merged, where each piece of existing content went, and what is untracked and waiting to be committed.
Mention that `.ai/review-calibration.md` and other spokes arrive later, when the repo needs them.
