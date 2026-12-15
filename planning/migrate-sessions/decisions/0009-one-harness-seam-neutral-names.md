# 0009 — One harness seam, Claude Code its only implementation

The tool is built so that a harness other than Claude Code could be added later, without building for one now.

- **General code reaches Claude Code only through a `harness` module**: launch arguments, continue and resume, liveness and version from the process, the session registry, connectivity, transcripts and the cleared state, pre-launch preparation such as trust and include approval, where worktrees go and how they are protected, an account's environment, and the folder marker.
  Only the Claude Code harness ships.
- **Names outside the seam are neutral.** The `rc` column becomes `remote`, which a harness without remote access would show as `-`; a folder is found by `.git` or the harness's marker, not a hard-coded `CLAUDE.md`.
- **Files leave room to grow.** The roster moves to a path named for `sessions` and to a format that takes new fields, so a harness field can be added later without breaking a reader.
- **No speculative surface**: no `--harness` flag, no settable harness field, no generic model of remote control.

## Why

With one harness in hand, a general abstraction would be a guess at what another looks like, and most likely the wrong shape.
Drawing the boundary costs little while the code is being reworked anyway, and turns a second harness into one module instead of a hunt through every call site.

The roster was changing regardless — a session-name column (0006), no `wiki:` keys (0003) — so moving it now costs one switch-over instead of two.

## Consequences

- **The seam is a refactor, not a port**, so the build orders the work to keep a known-good tool checkable at every step: a straight port at parity with the existing tests green, then the seam carved with those tests as the net, then the generic changes from 0003 to 0008.
- The author's private tools that read the roster move to its new path and format in the same switch-over that rewrites the wiki entries (0003).
