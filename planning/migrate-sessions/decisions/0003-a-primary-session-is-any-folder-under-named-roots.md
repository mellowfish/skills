# 0003 — A primary session is any folder, found under named roots

A primary session runs in any folder holding a `CLAUDE.md`, git repo or not, named on the command line with `--dir`.
Folders are found by name under **roots** the user registers by name — `code`, `wikis`, or whatever they keep — or given as a path.
Git adds what needs git, and only that: the branch column in `list`, and the worktree verbs, which refuse a folder that is not a repo and say why.

## Why

The source treated LLM wikis as a second kind of primary session, with their own flag, root, roster key, tmux prefix and display-name lookup.
Laid side by side, only the branch column and the worktree verbs depended on git; everything else was two roots and one person's vault conventions.
A wiki is not special among folders with a `CLAUDE.md` and no repository, so one model covers both, and named roots generalise the two hard-coded ones.

`--dir` replaces `--repo` because the flag no longer names only repos, and renaming is cheap before anyone else uses the tool.

## What goes

The wiki root and its default path, the wiki module, the `wiki:` roster key, the `ps-wiki-` session prefix and the lookup of a wiki's display name from its index file.

## Consequences

- The author's existing roster lines and `ps-wiki-` sessions are rewritten once at switch-over, as part of retiring the private copy; the shipped code carries no migration for them.
- The code root stops being a single built-in default and becomes one registered root among others.
