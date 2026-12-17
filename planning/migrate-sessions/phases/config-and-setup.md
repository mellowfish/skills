# Config and setup

Move the account map into the tool's config home and give a new user a way in (0001, 0005, 0008, 0010).
The roster's new path and format landed in folders, roots and names.

## What gets built

- The account map read from `~/.config/sessions/accounts`.
- `sessions setup`: with no flags a report of what is in place and what is missing, each with its fix; with flags (`--root`, `--link`) doing it; safe to rerun.
  Any verb that runs into missing setup points at it.
- The `worktree-created` hook, run before a new worktree's session launches with the context 0010 lists, a failure only warned about.

## Done when

- `setup` on an empty home reports every missing piece and nothing else, and a second run after `setup --root … --link …` reports them in place.
- The hook runs with every documented variable set, and a failing hook does not stop the launch.
- With no account map and no roots, a session started by path behaves as the source did on a machine with no map.

## Excluded

- Migrating the author's own files; that is the switch-over's.
