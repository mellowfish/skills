# Code cleanup

- **Status:** In flight

## Summary

The repo's TypeScript has picked up habits that got past review: names cut down to a letter or two, checks repeated far from where the data came in, and long functions whose failure paths are hard to follow.
This work fixes them in `bin/` and in the scripts of `branch-review`, `planning` and `spawn`, and leaves behind lint rules and conventions that stop them coming back.

Behaviour stays the same until the last phase, which corrects how the scripts call git.
The tests keep their assertions; only names and call shapes in them change, apart from new tests for new code.

It lands as four pull requests: names and parameters first, which is mechanical and quick to review; then the logic; then a library for the code skills share, with CI to check it; then the git calls.

## What we know

Counts are from the start of the work and exclude tests.

- **Names:** 3,418 are declared, and about 600 are a single letter.
  The commonest abbreviations are `ctx` (88), `cfg` (66), `sess` (41), `wt` (27) and `br` (18).

- **Parameters:** functions taking more than one, callbacks passed inline not counted: `spawn` 212 of 328, `branch-review` 30 of 70, `planning` 4 of 22, `bin/` 6 of 29.

- **The longest functions** are `run` in `spawn`'s `cli.ts` (310 lines), `startWorktree` in its `worktree.ts` (301) and `plan` in `branch-review`'s `prepare.ts` (251).

- **Failure has several shapes:** thrown `SessionsError`, `Refusal` and `WorkItemError`, the `{ ok, error }` union in `accounts.ts`, `{ stop }` in `self-reap.ts`, and functions such as `mergedPrVerdict` where `undefined` means yes and a string is the reason for no.

- **Most `try` blocks guard a real boundary**, a file or JSON, and stay in some form.
  The unneeded checks come from what those boundaries let through:
  - `loadAgents` in `claude-code.ts` casts parsed JSON to `Agent`, so later code re-checks fields the type already promises.
  - `""` often stands for "missing", so each caller checks again.
  - `primary.ts` and `list.ts` recover an account name by running a regex over an error message.
  - `hook.ts` can write to the path `""` and rely on the `catch`.
  - `isDir`, `isFile` and `sub` are each defined more than once in `spawn`.

- **The scripts are synchronous throughout**, so nothing needs an async result type.

- **An installed skill has no `node_modules`, and a folder can be copied on its own**, so a skill can import neither a package nor another skill's file; see [`stack.md`](../../.ai/stack.md).

- **Files the scripts write, and whether their keys need renaming:**

  | File                                 | Abbreviated keys          | Read by                                               |
  | ------------------------------------ | ------------------------- | ----------------------------------------------------- |
  | `watch.json`                         | `sess`                    | the watcher, `list`, and the next bulk pass           |
  | `self-reap/<session>.json`           | `sess`, `wt`, `br`, `tip` | the command and the reaper, two processes             |
  | `roster.jsonl`, `names.jsonl`        | none                      | every verb; other local tooling may read the roster   |
  | `list --json` (printed, never saved) | none                      | agents following `references/cleanup.md`              |
  | a review run's `manifest.md`         | none                      | the later stages, and the review agents by field name |

- **The roster gets no version field**, since none of its keys change; a missing version reads as version 1 if one is ever added.

- **Comments:** `spawn` has 197 longer than a line, about a fifth of its lines, and many record how Claude Code, tmux or git was seen to behave.

- **23 TypeScript files have kebab-case names.**
  Three are run by path from outside the code: `branch-review.ts` and `work-items.ts` from skill text, `write-fence.ts` from the marketplace's hook.

- **Two versions can meet in one file**, since an update can land while a watcher or a reaper is still running the old code.

## Phases

- [x] **Phase 1: Conventions and lint rules** — done on this branch, in the commit that adds `bin/lint/`; choices made on the way are in the [log](LOG.md).
- [x] **Phase 2: File names, names and parameters** — done on this branch, in the commit that renames the files; [spec](phases/names-and-parameters.md); ends the first pull request.
- [x] **Phase 3: The result module** — done on this branch, in the commit that adds `result.ts`; [spec](phases/result-module.md); choices made on the way are in the [log](LOG.md).
- [x] **Phase 4: `bin/`, `branch-review` and `planning` logic** — done on this branch, in the commit that splits `prepare.ts`; [spec](phases/logic.md); choices made on the way are in the [log](LOG.md).
- [x] **Phase 5: `spawn` logic** — done on this branch, in the commit that adds `spawn`'s `refusal.ts`; [spec](phases/logic.md); choices made on the way are in the [log](LOG.md); ends the second pull request.
- [x] **Phase 6: The shared library** — done on this branch, in the commit that adds `lib/skill-safe/`; [spec](phases/shared-library.md); choices made on the way are in the [log](LOG.md).
- [x] **Phase 7: CI** — done on this branch, in the commit that adds the workflow; [spec](phases/ci.md); choices made on the way are in the [log](LOG.md); ends the third pull request.
- [ ] **Phase 8: One home for how we call git** — not specced: the same slips keep turning up in different places, such as path lists without `-z`, output that depends on the person's git config, and a failed call read as an empty answer.
  Gather the calls `branch-review` and `spawn` make behind a few functions in the shared library that get these right, write the rules down in `.ai/conventions.md`, and lint what can be linted.
  Each skill has its own way of running a command and its own refusals, so the spec has to settle a runner both can pass in, and an error each turns into its own words.
  A pull request of its own, since it can change behaviour.

## Open questions

No open questions remain.

## Decisions

- [0001 — One positional parameter, or one object](decisions/0001-one-positional-parameter.md) — read when writing or converting any function signature.
- [0002 — Our own result module, with neverthrow's exact interface](decisions/0002-neverthrow-interface.md) — read before touching `result.ts` or returning a failure.
- [0003 — Renamed keys are migrated, and changed files get a version](decisions/0003-migrate-saved-files.md) — read before changing a key in any file a script writes.
- [0004 — The author's TypeScript conventions apply here](decisions/0004-typescript-conventions.md) — read when writing `.ai/conventions.md`, naming a file, or adding an error reason or a fixed set of values.
- [0005 — Naming and decomposition before comments](decisions/0005-naming-before-comments.md) — read before keeping or cutting a comment; 0007 tightens it.
- [0006 — The work-items script is not offered for copying](decisions/0006-no-copying-work-items.md) — read when converting `work-items.ts`, or when someone asks to run it in CI.
- [0007 — No comments by default](decisions/0007-no-comments-by-default.md) — read before writing a comment, or keeping one.
- [0008 — One type parameter may be `T`; several get descriptive names](decisions/0008-generic-type-names.md) — read when naming a type parameter, `Result`'s included.
- [0009 — Named imports everywhere](decisions/0009-named-imports-everywhere.md) — read when writing or converting an import.
- [0010 — Shared code lives in one library and is synced into the skills](decisions/0010-shared-code-is-synced.md) — read before sharing code between skills, or changing the sync.

## Local Branch Reviews

- **Phases 1 and 2 review** — branch `code-cleanup`
  - Ran against base `553310a` at 2026-12-24 09:43 (head was `b0f2f9d`), findings in `code-cleanup-phases-1-2-code-review.md`.
  - 0 High · 0 Medium · 4 Low — one test assertion that cannot fail, one gap between a convention and its lint, and names the renaming left wrong or stale.
  - Resolved at 2026-12-24 13:42.
  - Resolution notes:
    - The tmux-failure rollback test now checks the branch the start really creates (finding 1).
    - The lint refuses every namespace import and a built-in's default import however it is spelled; the convention says what it cannot see (finding 2).
    - Renamed the names that said the wrong thing, after a search of every name the branch changed, which found one more in the fake git (finding 3).
    - Updated a comment and test labels that used names from before the renaming (finding 4).

- **Phases 3 to 5 review** — branch `code-cleanup-logic`
  - Ran against base `93cb900` at 2026-12-29 10:28 (head was `33ad0e2`), findings in `code-cleanup-phases-3-5-code-review.md`.
  - 2 High · 6 Medium · 10 Low — two older ways `reap` can lose work (one awaiting a git trial), two regressions where a decision reads the machine at the wrong moment, and missing tests, small defects and docs that disagree with the code.
  - Resolved at 2026-12-30 07:40.
  - Resolution notes:
    - A branch counts as landed only on paths listed with `-z` and `--no-renames`, and a listing that fails keeps it; a lint rule refuses `--name-only` without `-z` (finding 1).
    - Git is told to count untracked files whatever the person's config says, so it refuses to remove a worktree that holds some (finding 2).
    - A primary's launch line is built before the kill, so it keeps its current name (finding 3).
    - Every roster change is decided inside the rewrite, from the file as it stands (finding 4).
    - A worktree add that fails partway is rolled back, and `start` claims the folder first, so two at once cannot undo each other (finding 5).
    - Added tests for the write fence failing closed, and for a failed kill in each verb that kills (findings 6 and 7).
    - `prepare` lists changed files with `-z`, so a non-ASCII name is reviewed (finding 8).
    - Turned on the stock typed rule that refuses a `Result` as a condition (finding 9).
    - Each verb names the extra words it takes where it is parsed, and the rest are refused (finding 10).
    - Corrected the maintainer notes, facts 9 and 16, the rollback message and the roadmap (findings 11 to 14, and 16).
    - A repo check that could not run exits 2 (finding 15).
    - The review plugin test names the drift instead of crashing (finding 17).
    - The manifest reader derives its states, and which are finished, from the one list (finding 18).
    - Rejected a flag for discarding unsaved files: `cleanup.md` already covers it with one command (finding 19).
    - A worktree `restart` reports a failed kill and launches nothing (finding 20).
    - The calibration no longer says scripts throw on bad input (Q1).

- **Phases 6 and 7 review** — branch `shared-library`
  - Ran against base `9512d37` at 2026-12-30 21:07 (head was `f8246b6`), findings in `code-cleanup-phases-6-7-code-review.md`, deleted once resolved.
  - 0 High · 1 Medium · 0 Low — a rule the docs say is enforced and nothing enforces: skill scripts import only Node's built-ins and their own folder's files.
  - Resolved at 2026-12-30 21:50.
  - Resolution notes:
    - ESLint refuses a skill script that imports a package or reaches outside its skill, and `stack.md` says which tool enforces which rule (finding 1).
