# 0004 — Roots live in a file, kept by `roots` verbs

Named roots are stored in `~/.config/sessions/roots`, one `name<TAB>path` line each, the same shape as the account map.
`sessions roots add <name> <path>`, `roots remove <name>` and `roots list` maintain it, so neither a person nor an agent edits the file by hand.

Roots are optional, and having none is a normal setup, not a gap: someone with one project, or projects with no common parent, never needs one.
A folder given as a path always works, and once started it is on the roster, so its name works from then on.
A bare name resolves against the roster first, then the roots; only a name found in neither is refused, and the refusal suggests giving the path.
There is no built-in default root.

## Why

- **Verbs over hand-editing**, so the skill can say "register a root" as one command, and an agent runs a verb rather than rewriting a config file.
- **A file over an environment variable**, because the setting has to reach every shell and every tmux server, and a variable is the kind of setting that goes missing silently after a reboot.
- **No default root, and none required**, because the source's default was one person's folder layout, and many people have no common folder for a root to name.

## Consequences

- `~/.config/sessions/` becomes the tool's config home, which bears on where the roster and the account map live.
