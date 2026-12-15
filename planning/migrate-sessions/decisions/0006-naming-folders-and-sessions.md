# 0006 — Naming folders and their sessions

## Finding a folder by name

- **`<root>:<name>` names a folder under one root**, such as `wikis:notes`; a colon cannot be mistaken for a relative path the way `wikis/notes` could.
- **A bare name that matches in more than one place is refused**, listing the qualified forms to choose from; it never guesses, since a wrong guess starts or stops the wrong session.
- **A root is searched one level down by default**: its direct children holding a `CLAUDE.md` or a `.git`.
  `roots add --depth N` deepens one root, for a layout with org folders inside it; the source walked three levels everywhere for one deep repo's sake.

## The tmux name

- **Bare by default**: `ps-<name>`, short because it is what shows in tmux and in hand-typed commands.
- **The roster records each folder's session name**, instead of deriving it from the folder, so a name can change without losing the session.
- **A clash is refused, with the ways out spelled out.**
  When a folder's bare name is already taken by another folder's session, `start` names both options: scope both, renaming the existing session to `ps-<root>-<name>` and starting the new one the same way; or scope only the new one, leaving the existing one bare when it really is the more primary of the two.
  The agent puts the choice to the person; the CLI never picks.
- **`sessions rename` changes a session's tmux name**, live, by `tmux rename-session` and a roster update, so a later preference never needs a restart.
  The new name stays inside the `ps-` prefix, which remains the authorization boundary.

## The display name

The name Remote Control shows defaults, on a folder's first start, to its name in title case: `api-gateway` starts as "Api Gateway".
A root may carry a label, `roots add wikis ~/notes/wikis --label Wiki`, and a folder under a labelled root starts as "Wiki: Notes"; a folder under an unlabelled root, or given as a path, gets no prefix.

As in the source, this is only the fallback: a name set in the app wins, and survives restarts and reboots through Claude's records and the roster.

## Why

- Title case reads better on a phone than a folder name, and when it gets an acronym wrong, one rename fixes it for good.
- A prefix on every session is noise for the root most sessions live under, and exactly right for some others, such as wikis; a per-root label puts it only where it earns its place, and recovers what the source's wiki display-name lookup did without reading any file inside the folder.
- Scoping both names on a clash is usually clearer than leaving one bare, but not always, so the person chooses.
