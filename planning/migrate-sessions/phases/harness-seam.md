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

## Questions this phase answered

- **Only an account's environment is behind the seam, plus the folder the implicit account uses.**
  The map, its parsing and the choice of account for a launch stay in `accounts.ts`; the harness answers what an account folder changes in a process's environment, and which folder applies with no map.
