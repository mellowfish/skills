# The logic

**Goal:** data is checked once, where it comes in; failure has one shape; and no function needs scrolling to follow.

The same work twice: `bin/`, `branch-review` and `planning` first as the smaller trial, then `spawn` with whatever the trial taught.

## Deliverables

For each skill, done for `branch-review` and `planning`, with `spawn` left:

- [ ] **Boundaries:** every `JSON.parse`, and every command whose output is parsed, goes through a decoder returning a `Result` of a type the rest of the code can trust.

- [ ] **Redundant checks removed** once the types guarantee them: `""` as "missing" becomes `undefined`, and repeated guards, casts and duplicate helpers go.

- [ ] **Refusals returned**, not thrown, and chained up to the CLI's entry.
  That one place calls `match` and switches on the error's `reason` to pick the message and the exit code, and a reason nobody handled fails to compile.

- [ ] **Long functions split** into named steps: `plan` and `assemble`; then `run`, `startWorktree`, `planResume` and `planRestartWorktrees`.

- [ ] **`work-items.ts` still reports one bad row per doc**, as now.
  Reporting them all with `combineWithAllErrors` is a change in behaviour, for after this work.

- [ ] **Comments cut last**, once a function is renamed and split, by decisions 0005 and 0007: none by default, one line of why at most.
  A fact found nowhere else moves to `MAINTAINING.md` or `references/environment-facts.md` first, and a one-line warning stays wherever a careless edit could destroy someone's work.

- [ ] **ESLint's `max-lines-per-function`** turned on once the long functions are split, so they don't grow back.

For `bin/`, the same wherever it makes sense:

- [x] **`scanDoc` and `checkMarketplace` split** into named steps, the second into one function per thing it checks.
- [x] **The marketplace file is checked where it is read**, instead of cast.
- [x] **`Result` where a script can fail to do its job**, chained up to `main` as in the skills: bad arguments, an unreadable or malformed marketplace file, `remark` not running.
  Today those throw or call `process.exit` partway through.
  The problems a check finds are its answer, not a failure, so they stay a list.
  Not forced: a script with nothing to chain goes without.
- [x] **Comments cut**, about 170 lines, most of them file headers.
  What a check covers or skips, and why, moves to `.ai/workflow.md`, or to `.ai/human-docs.md` for the doc-links check, which now points at that script's header and has to stop.
- [x] **Config files and tests swept too**: `eslint.config.js`, `vitest.config.ts`, `skills/tsconfig.json` and the tests beside the scripts.
  The reason `package.json` keeps `overrides` is already in `.ai/project.md`.

## Take care

- **A check that looks redundant may guard something that happened.** Read its comment, the skill's `MAINTAINING.md` and `git log -S` first; if it is real, keep it and give it a test.
- **`reap`, `self-reap` and every kill keep the order of their guards.** Convert those last, one function at a time.
- **`startWorktree` rolls back after the worktree exists.** The steps before and after that point stay visibly apart.
- **The write fence fails closed.** `write-fence.ts` still catches everything and exits 2.

## Done when

- `npm run validate` passes with no assertion weakened.
- No function under `skills/` takes failure from an error message's text.
- `spawn` has been run for real on a scratch repo: start, list, restart, resume, reap and `reap --self`.
