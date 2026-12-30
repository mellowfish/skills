# CI

**Goal:** a pull request shows whether the repo's checks pass, without anyone having run them locally.

## Deliverables

- [ ] **`npm run validate:check`**: everything `validate` runs, with `format:check` and `sync:check` in place of the commands that write.
  It is one script, so the workflow holds no list of checks to keep in step.
- [ ] **One GitHub Actions workflow**, on pull requests and on pushes to `main`: check out, set up Node from `.tool-versions`, `npm ci`, `npm run validate:check`.
  There is no build step, since nothing here compiles.
- [ ] **Safe for a public repo**: read-only permissions, no secrets, `pull_request` and never `pull_request_target`, and actions pinned by commit SHA.
- [ ] **`.ai/workflow.md`** says what CI runs, and which command reproduces it.

## Questions this phase answers

- Whether the tests pass on Linux and on a fresh clone; neither has been checked for this phase.
  `spawn` supports only macOS, though its tests run on a fake machine.
  If they fail on Linux, fix a test that assumes macOS; move the job to a macOS runner only if the code itself needs one.
- Whether to also run the skill scripts on Node 22.18, the oldest version they claim to support, since the repo itself needs 24.

## Done when

The workflow passes on this work's own pull request, and has been seen to fail on a drifted copy and on an unformatted file.
