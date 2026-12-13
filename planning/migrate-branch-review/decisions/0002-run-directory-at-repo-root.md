# The run directory is `.branch-review/` at the repo root

A review's working files — diffs, reviewer prompts, raw findings, sweep verdicts — go in `.branch-review/<run>/`, not under `.ai/local/`.
The script writes a `.gitignore` holding `*` into `.branch-review/`, so the folder ignores itself and the repo's own `.gitignore` is never edited.

Chosen because it works the same in any repo, whether or not it uses the `.ai/` layout, and leaves no footprint beyond the one folder.
It stays inside the repo because the fence allows only paths under the repo root.
`.git/` and `.claude/` were ruled out: writes there may meet Claude Code's own protections, and `.claude/` is partly committed in many repos.
