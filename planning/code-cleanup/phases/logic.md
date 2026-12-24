# The logic

**Goal:** data is checked once, where it comes in; failure has one shape; and no function needs scrolling to follow.

The same work twice: `branch-review` and `planning` first as the smaller trial, then `spawn` with whatever the trial taught.

## Deliverables

For each skill:

- [ ] **Boundaries:** every `JSON.parse`, and every command whose output is parsed, goes through a decoder returning a `Result` of a type the rest of the code can trust.

- [ ] **Redundant checks removed** once the types guarantee them: `""` as "missing" becomes `undefined`, and repeated guards, casts and duplicate helpers go.

- [ ] **Refusals returned**, not thrown, and turned into a message and an exit code in one place, the CLI's entry.

- [ ] **Long functions split** into named steps: `plan` and `assemble`; then `run`, `startWorktree`, `planResume` and `planRestartWorktrees`.

- [ ] **`work-items.ts` still reports one bad row per doc**, as now.
  Reporting them all with `combineWithAllErrors` is a change in behaviour, for after this work.

- [ ] **Comments cut last**, once a function is renamed and split, by decision 0005.
  A fact found nowhere else moves to `MAINTAINING.md` or `references/environment-facts.md` first, and a one-line warning stays wherever a careless edit could destroy someone's work.

- [ ] **ESLint's `max-lines-per-function`** turned on once the long functions are split, so they don't grow back.

## Take care

- **A check that looks redundant may guard something that happened.** Read its comment, the skill's `MAINTAINING.md` and `git log -S` first; if it is real, keep it and give it a test.
- **`reap`, `self-reap` and every kill keep the order of their guards.** Convert those last, one function at a time.
- **`startWorktree` rolls back after the worktree exists.** The steps before and after that point stay visibly apart.
- **The write fence fails closed.** `write-fence.ts` still catches everything and exits 2.

## Done when

- `npm run validate` passes with no assertion weakened.
- No function under `skills/` takes failure from an error message's text.
- `spawn` has been run for real on a scratch repo: start, list, restart, resume, reap and `reap --self`.
