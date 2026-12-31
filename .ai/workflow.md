# Dev workflow & checks

How to run this repo's checks and how work lands.

## Checks

`npm run validate` is the full gate: it formats, syncs the shared files, then lints, checks links, human docs' links and the marketplace, typechecks and tests.

| Command                    | What                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run format`           | Prettier on TypeScript, then textlint and remark on markdown; fixes in place                                                                                                                                 |
| `npm run sync`             | Rewrites every skill's `scripts/shared/` from `lib/skill-safe/` and says what it fixed; `sync:check` changes nothing and names each copy that is missing, different or left over                             |
| `npm run lint`             | ESLint over the repo (`lint:fix` to apply fixes)                                                                                                                                                             |
| `npm run lint:links`       | Every relative `.md` link and `@`-import under `.ai/`, `planning/` and `skills/` resolves                                                                                                                    |
| `npm run lint:doc-links`   | Every human doc links a neighbouring file or folder on first mention, and none links agent context; see `human-docs.md`                                                                                      |
| `npm run lint:marketplace` | Marketplace `skills` and `agents` paths and the `skills/` folders agree, each `SKILL.md`'s and agent file's `name` matches its file and has no value YAML would cut short, and every hook script path exists |
| `npm run typecheck`        | `tsc --noEmit`, once for the repo, and once each for `skills/` and `lib/skill-safe/` under the stricter config                                                                                               |
| `npm test`                 | Vitest; `test:skills` runs only the skills' tests                                                                                                                                                            |
| `npm run validate:check`   | What CI runs: `validate` with `format:check` and `sync:check` in place of the commands that write                                                                                                            |

- Run `format`, never `format:check`; the check variants exist for CI.
- `AGENTS.md`, `CLAUDE.md` and every `INDEX.md` / `MEMORY.md` are skipped by remark, because their line shape is load-bearing for `@`-imports; edit them by hand.
- Every formatter and linter ignores `.ai/local/` and `.claude/`.
  `.ai/local/` reaches other repos through symlinks, and `.claude/worktrees/` holds other branches' working copies; keep those ignores whenever a glob is broadened.
- `tmp/` is the committed-ignored home for anything local that must never be committed — scratch output, and private data kept beside the code — and every formatter and linter skips it, as they do `.branch-review/`, the review skill's run directories.
  The tools name their ignores rather than asking git, so a file deleted but not yet staged never trips them; a folder that ignores itself with a `*` `.gitignore` inside it is invisible to them, which is why private data goes under `tmp/` instead.
- When a new top-level folder of markdown appears, add it to `lint:links`' roots — never `.`, which reaches the gitignored `.ai/local/personal.md` import and fails on a fresh clone.
- `lint:links` skips fenced code, a link inside a code span, URLs, root-relative paths, and any `local/` or `node_modules/` folder.
- `lint:marketplace` exists because `claude plugin validate` does not read the entries' paths.
  It also refuses an agent listed by two plugins: the second listing runs it under that plugin's name, which a hook keyed on the first doesn't cover.
- Prettier skips `scripts/shared/`, so a copy stays byte for byte what the sync wrote; it formats the originals, which is why `sync` runs after `format`.
- `format:md:check` compares the repo with a formatted mirror, since `remark --output` has no check mode and `--frail` only reports warnings.
  Formatting in place and asking git what changed would rewrite the working tree, and couldn't tell drift from edits in progress.
  The mirror sits under `node_modules/` so remark finds its plugins.
- A check exits 1 for problems it found and 2 when it could not do its job, such as bad arguments, or a marketplace file or `shared.json` it can't read.

## CI

[`validate.yml`](../.github/workflows/validate.yml) runs on every pull request and on pushes to `main`, on Linux, as two jobs:

- **`validate`** runs `npm run validate:check` on the Node in `.tool-versions`; run the same command to reproduce a failure, and `npm run validate` to fix drift.
- **`skills-on-oldest-node`** runs `npm run test:skills` on the oldest Node that skill scripts support; when `stack.md`'s floor moves, move the version in the workflow with it.

Rules for changing it:

- A new check joins the `checks` script in `package.json`, which `validate` and `validate:check` share, so the workflow never lists checks.
- The repo is public, so the workflow stays on `pull_request`, never `pull_request_target`, with read-only permissions, no secrets, and actions pinned by commit SHA.

## Pushing is publishing

The remote is public, so a push is publication, not a backup.

- Push only when explicitly asked to — branch or `main`, never as a follow-on to a commit — and read the diff for personal or workplace detail first (see `project.md`).
- A pushed secret or name stays in forks and caches after a force-push, so the check comes before the push, not after.

## Trialling a skill

Before a skill with steps ships, run it the way a stranger would: give a fresh agent only the skill's own files and a scratch repo, script its answers to any questions it would ask, and have it report every place it had to guess.
Fix what it found, reset the scratch repo, and run it again until what is left is edge cases rather than gaps in the flow.
Two scratch repos are the usual minimum, one empty and one with existing content for the skill to work around.
