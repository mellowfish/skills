# Harness seam

Move everything Claude Code-specific behind one `harness` module (0009), with the parity tests as the safety net.

## What gets built

- A `harness` interface covering launch arguments, continue and resume, liveness and version from the process, the session registry, connectivity, transcripts and the cleared state, pre-launch preparation (trust warning, include approval), where worktrees go and how they are locked, an account's environment, and the folder marker.
- The Claude Code implementation of it, holding the code the environment facts describe.
- Neutral names outside it: the `rc` column becomes `remote`.

## Done when

- Nothing outside the harness module imports Claude-specific code or names `claude`, `.claude` or `CLAUDE` in logic; a grep checks it.
- The parity tests pass, changed only where a name changed (`remote`), and the read-only run still matches the parity baseline.

## Excluded

- A second harness, a `--harness` flag, or any field that selects one.

## Questions this phase answers

- Whether accounts belong behind the seam whole, or only their environment does; the map itself is the tool's (0008).
