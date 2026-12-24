# File names, names and parameters

**Goal:** files are camelCase, every name reads as a word and every signature follows the parameter rule, with no change in behaviour.

## Deliverables

**2a deliverables — file names:**

- [x] All 23 renamed with `git mv` in one pass, imports with them, before anything else moves.
- [x] `package.json`, the marketplace's hook, skill text and maintainer docs point at the new names, and a search for each old name finds nothing.
- [x] The write fence still fires in a session using the renamed hook; a hook that doesn't load fails open.

**2b deliverables — `bin/` and `planning`:**

- [x] Converted, tests included, and off the ESLint exemption list.

**2c deliverables — `branch-review`:**

- [x] The same.
  Manifest field names, stage names and run file names stay, since the agents read them.

**2d deliverables — `spawn`:**

- [x] The same, a few modules at a time, `exec.ts` and the shared context type first since everything calls them.
- [x] `watch.json` and the self-reap job file move to full-word keys, with a `version` and a migration from the unversioned shape.

## How

- Built-ins imported whole become named imports as each folder is converted, by decision 0009: 112 in all, tests included.
  No test patches `fs`, so that is safe.
- The exemption list is gone; the refused abbreviations are in `eslint.config.js`.
- The abbreviation rule matches whole names only, so `wtPath`, `cfgFor` and `HookCtx` pass it and have to be found by hand.
- Rename through the TypeScript language service, never by search and replace: `s` and `r` mean different things a few lines apart, and strings, shell flags and help text must not move.
- Keep renames and signature changes in separate passes, with typecheck and that skill's tests after each.

## Saved files

In version 2 `sess` is `session` in both files, and in the job `wt`, `br` and `tip` are `worktree`, `branch` and `branchTip`.

- Give each file a small module of its own that reads, validates, migrates and writes it, used by `watch.ts` and `selfReap.ts`.

- The command waiting on a job polls only for the file being gone or holding `notReaped`, whatever the version, so a newer reaper's answer still reaches it.

- A reaper refusing a job it cannot read writes `notReaped` back into the file as well as logging, since the waiting command reports from there.

- A file with no `version` is the old shape, version 1; the new shape is version 2.

- Reading validates, then migrates to the current shape; only the reader knows old shapes exist.

- Keep `watcher` in `watch.json` and `notReaped` in the job file under those names.
  An old process still running polls for them to learn that it was replaced, or that its reap was refused.

- A version newer than the code knows is not guessed at.
  The watch counts as absent, as an unreadable one does now; a job is refused and says why.

- **If the roster is ever versioned, the version goes on each line, never on a header line.**
  Every released version stops on a line with no `dir`, so a header would break an older copy.

## Done when

- The exemption list is gone and `npm run validate` passes.
- Tests feed each old saved shape to the new code: a watch in progress, a finished one, and a job waiting and refused.
- Help text, messages, `list --json` and git config keys are unchanged.
