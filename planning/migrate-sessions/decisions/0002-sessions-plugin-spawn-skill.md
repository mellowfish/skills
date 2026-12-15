# 0002 — A `sessions` plugin, with the skill named `spawn`

The skill ships in a new `sessions` plugin as `skills/spawn/`, so it reads as `sessions:spawn`.
The CLI keeps the name `sessions`.

## Why

- **Its own plugin**, because a plugin installs whole: joining `workflow` would hand a skill that needs tmux and Remote Control to everyone who installs it for planning.
- **`sessions` is the theme**, not this one skill's name: running, tracking and recapping agent sessions, with room for more skills of that kind later.
- **`spawn` for the skill**, chosen over `run`, `start`, `launch` and `dispatch`.
  It keeps the feel of starting something, and it pairs with the CLI's `reap` the way processes are talked about, which carries it across the rest of the lifecycle.
  A plugin named for its only skill would read as `sessions:sessions`, which `.ai/project.md` warns against.

## Consequences

- The skill's folder, its `name` frontmatter and the marketplace entry all say `spawn`; the description still has to cover listing, restarting and reaping, since the name leans towards starting.
- The command people type, the tmux prefixes and the roster are unaffected.
