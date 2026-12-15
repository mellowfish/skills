# 0008 — Multi-account support stays, its map in `~/.config/sessions/accounts`

The account map ships in the first version, moved to `~/.config/sessions/accounts` beside the roots (0004).
Its format stays one `name<TAB>config-folder` line per account, with the first line the fallback, and so does the resolution order: `--account`, then the account the roster remembers, then the repo's `git config sessions.account`, then the map's first line.

With no map, nothing about accounts appears anywhere, exactly as in the source; `setup` reports whether a map exists and never asks for one.

## Why

- **Keeping it**: a personal and a work subscription on one machine is common, the guard against launching on the wrong one has caught real bugs, and it costs nothing for anyone without a map.
- **Moving it into the tool's config folder** keeps every file the tool reads in one place.
  A file per harness was considered, but the map is the tool's record of which logins it may launch on, and a harness column can be added on the end later without breaking a reader that ignores extra columns (0009).

## Consequences

- The author's map moves at switch-over, and the private tools that read the old path are updated in the same step.
