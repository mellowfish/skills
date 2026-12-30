# Code cleanup, phases 1 and 2 — Code Review

Review of the committed work on `code-cleanup` (base `553310a`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Plan: [README.md](../README.md).

**Calibrated against:** `.ai/review-calibration.md` — steering text and contracts fail silently, scripts fail loudly and are rerun, and what cannot be undone (a leak, a push, a branch or worktree destroyed with its work) is High.

Each item carries a **Severity** (impact), an **Effort** (size of the fix), and a **Decision** line.
Severity and Effort are bucketed, spelled-out labels — no numbers, no time estimates.
`Decision: None needed` means the fix is settled and there is nothing to weigh; anything else states the fork someone has to answer.
A **Lint rule** line, where present, proposes a rule that removes the defect's whole class; it is asked as its own yes beside the fix and never makes the finding a fork.
Work them one at a time; accept or reject each on its own, settled or not.
A **Where** line records the code as it stood when the finding was filed and is not updated on a fix; the **Resolution** line names where the fix landed.

Severity scale: **High** (correctness/data risk), **Medium** (real gap, bounded blast radius), **Low** (contained business edge case or brittleness).
Every finding names the plausible scenario that reaches it and what that costs; "technically possible" is not a severity.
Whether infrastructure failure modes are out of scope is set by the calibration above, not assumed.
Effort scale is relative sizing for prioritization, not a time estimate: **Extra-small** (one spot), **Small** (contained, single-spot change), **Medium** (a few coordinated changes or new tests), **Large** (cross-cutting, touches several modules).

Nothing here is High or Medium, and no behaviour change was found in the conversion, by reading alone.
The four Low findings are one test assertion that cannot fail, one gap between a convention and its lint, and names the renaming left wrong or stale.

---

## Burn-down waves

The file is one sitting: four findings, no waves and no separate merge bar.
Take the settled ones first, [1](#1-the-tmux-failure-rollback-test-checks-a-branch-the-start-never-creates) and [4](#4-a-comment-and-three-test-labels-still-use-names-this-branch-renamed-away), then decide [2](#2-the-named-imports-only-lint-misses-package-namespaces-and-unprefixed-built-ins) and [3](#3-some-expanded-names-say-something-other-than-what-they-hold).

---

## 1. The tmux-failure rollback test checks a branch the start never creates

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — assert on `"x"` instead of `"claude/x"`
- **Status:** Fixed
- **Where:** [worktreeStart.test.ts](../../../skills/spawn/scripts/test/worktreeStart.test.ts) — "rolls back the worktree and branch when tmux will not start the session" (line 421)

**Resolution:** The test now asserts that `x` is gone, in [worktreeStart.test.ts](../../../skills/spawn/scripts/test/worktreeStart.test.ts).
With the launch step's `rollbackStart` temporarily handed an empty branch, the corrected assertion failed.

The test runs `start --dir api --label x` with no `sessions.branchPrefix`, so `startWorktree` creates branch `x`.
The assertion that `claude/x` is absent therefore passes whether or not the rollback deleted anything.
The error message the test checks says the branch was rolled back, and nothing at this call site pins that half.

Phase 5 splits `startWorktree` into steps, and handing the launch step's `rollbackStart` the wrong or an empty `branch` is an ordinary slip in that edit.
The next start with the same label would then be refused with "branch x already exists", until someone deletes the branch by hand.
The `--pr` rollback test does pin the deletion, but through a different `rollbackStart` call.

The fake machine adds the branch on `worktree add` and removes it on `branch -D`, so the corrected assertion can fail.
The weak assertion predates this branch; it is a one-word fix worth having before phase 5.

---

## 2. The "named imports only" lint misses package namespaces and unprefixed built-ins

- **Severity:** Low
- **Effort:** Small
- **Decision:** widen the selector to every namespace import and to built-ins without `node:`, or have the convention say which imports the lint does not see
- **Status:** Fixed
- **Where:** [eslint.config.js](../../../eslint.config.js) — `UNNAMED_IMPORT` (lines 55-57); [conventions.md](../../../.ai/conventions.md) — "Named exports and imports only *(lint)*" (line 31); [eslintConfig.test.ts](../../../bin/lint/eslintConfig.test.ts) — the "imports" cases (from line 85); [onePositionalParameter.test.ts](../../../bin/lint/onePositionalParameter.test.ts) — `import parser` (line 1), and [eslint.config.js](../../../eslint.config.js) — `import tsparser` (line 3), the existing imports the convention refuses and the lint passes

**Resolution:** The lint in [eslint.config.js](../../../eslint.config.js) now refuses every namespace import, and a default import from a built-in with or without `node:`, with a test case for each.
[conventions.md](../../../.ai/conventions.md) says the lint cannot tell what a package offers, so that part is left to the writer.
Both parser imports are now by name.

The selector matches only sources starting with `node:` or `.`.
A new script written with `import path from "path"` or `import * as ts from "typescript"`, both common forms, passes the lint, while the convention marks the whole rule as lint-enforced and neither form is one of its exceptions.
The cost is a convention slipping quietly behind a green lint, hence Low.

It has already been missed: `@typescript-eslint/parser` exports `parseForESLint` by name, yet the rule's test and `eslint.config.js` both import the package by default.
The config file is also outside the import rule's reach, which covers `**/*.ts` only.

Recommended: refuse a namespace import from any source, and a default import from a built-in with or without the prefix (`builtinModules` from `node:module` gives the list), with a test case for each.
Whether a package offers only a default cannot be seen from syntax, so the convention should say that part is left to the writer.
Either way, both parser imports can become `import { meta, parseForESLint } from "@typescript-eslint/parser"`, passed as `parser: { meta, parseForESLint }`; `meta` is what lets ESLint identify the parser.

---

## 3. Some expanded names say something other than what they hold

- **Severity:** Low
- **Effort:** Small
- **Decision:** rename the sites listed, or first look through the rest of the branch's expanded names for more; the reviewers' searches covered only certain shapes
- **Status:** Fixed
- **Where:**
  - [watch.ts](../../../skills/spawn/scripts/watch/watch.ts) — `relaunched` in `keepWatching` (line 187) and `reportWatch` (lines 262-263)
  - [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `text` in `worktreeSessionAt` (lines 555-556)
  - [reap.test.ts](../../../skills/spawn/scripts/test/reap.test.ts) — the `write` option of `setup` (lines 12, 14, 17, 20, and its callers at 52, 69, 91, 117, 200, 269, 281, 504, 525) and the `write` parameter of `idle` (lines 367, 370)
  - [worktreeStart.test.ts](../../../skills/spawn/scripts/test/worktreeStart.test.ts) — `unmapped` (lines 291-298 and 307-314)
  - [worktreeVerbs.test.ts](../../../skills/spawn/scripts/test/worktreeVerbs.test.ts) — `twoAccounts`, `personalMachine` (lines 219-233)
  - [primary.test.ts](../../../skills/spawn/scripts/test/primary.test.ts) — `repo` for a list row (lines 537 and 557)

**Resolution:** The listed sites are renamed, mostly as suggested, and the rest of the names the branch changed were searched too rather than left to later phases.
The search compared every declared name before and after the branch and read what each one holds.
It found one more: `other` for a command-line argument in the fake git of [machine.ts](../../../skills/spawn/scripts/test/machine.ts), three times, now `arg`.

These were expanded from a letter or two into the wrong word, on a branch whose goal is names that read as what they are.
Nothing misbehaves.

- In `watch.ts`, `watch.done.not` holds the sessions that were not connected when the watch ended, whether or not they were relaunched.
  Both places that walk it call the element `relaunched`, beside a `watch.relaunched` that really is the relaunched ones, so line 262 reads as reporting the wrong list.
- In `reap.ts`, `text` is a tmux session name.
- In `reap.test.ts`, `write` holds worktree options and hides the imported `write` file helper.
- `unmapped` suggests a machine without an account map, but neither machine it is compared with has one.
- `twoAccounts` builds a machine with two repos and no accounts, and `personalMachine` is the one that resumes with `--kind primary`.

Phase 5 reworks `watch.ts` and `reap.ts` with their comments cut back, so a name there that says the wrong thing has nothing beside it to correct it.

Recommended: rename the listed sites now and let phases 4 and 5 catch others as they reach each function.
Suggested names: `unconnected`, `session`, `worktreeOptions`, `prefixed` and `labelled`, `machineWithBothKinds` and `primaryMachine`, `row`.

---

## 4. A comment and three test labels still use names this branch renamed away

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — change `{root, rel}` to `{root, relativePath}`, the two `describe` titles to `transcriptEvent` and `remoteControlState`, and `recs` to `records`
- **Status:** Fixed
- **Where:** [roots.ts](../../../skills/spawn/scripts/machine/roots.ts) — `rootOf` doc comment (line 239); [claudeCode.test.ts](../../../skills/spawn/scripts/test/claudeCode.test.ts) — `describe("rcTranscriptEvent")` (line 191), `describe("rcStatus")` (line 431), comment on `after` (line 571)

**Resolution:** The `rootOf` comment, both `describe` titles and the comment on `after` use the current names.

The renames went through identifiers only, so comments and string labels naming them were left behind.
`rootOf` returns `{ root, relativePath }` while its comment says `{root, rel}`.
A failing test reports under `rcStatus` or `rcTranscriptEvent`, and searching the code for either name finds only the label.

The plan leaves long comments for later phases, but this mismatch is new on this branch, and the `describe` titles are not comments.
