# CI

**Goal:** a pull request shows whether the repo's checks pass, without anyone having run them locally.

## Deliverables

- [x] **`npm run validate:check`**: everything `validate` runs, with `format:check` and `sync:check` in place of the commands that write.
  It is one script, so the workflow holds no list of checks to keep in step.
- [x] **One GitHub Actions workflow**, on pull requests and on pushes to `main`: check out, set up Node from `.tool-versions`, `npm ci`, `npm run validate:check`.
  There is no build step, since nothing here compiles.
- [x] **Safe for a public repo**: read-only permissions, no secrets, `pull_request` and never `pull_request_target`, and actions pinned by commit SHA.
- [x] **`.ai/workflow.md`** says what CI runs, and which command reproduces it.

## What was found

- **The tests pass on Linux and on a fresh clone**, with nothing changed for it, so the jobs run on Linux.
- **The skills' tests pass on Node 22.18.0**, so a second job keeps running them there.

## Done when

The workflow passes on this work's own pull request, and has been seen to fail on a drifted copy and on an unformatted file.
