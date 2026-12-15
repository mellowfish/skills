# Folders, roots and names

The generic model from decisions 0003, 0004, 0006 and 0007.

## What gets built

- `--dir` in place of `--repo` and `--wiki`, taking a name, a `<root>:<name>` or a path; the wiki module, `wiki:` key and `ps-wiki-` prefix removed.
- `~/.config/sessions/roots`, and `roots add`, `roots remove` and `roots list`, with `--depth` and `--label` on `add`.
- Name resolution: roster, then roots; an ambiguous name refused with its qualified forms; an unknown one refused with a suggestion to give the path.
- Session names recorded in the roster; a name clash refused with both ways out; `sessions rename`, live, inside the `ps-` prefix.
- Title-case display names on first start, prefixed by the root's label when it has one.
- `list` showing the roster and what runs, archived sessions and down worktrees included, with `--available` adding the rest.
- Worktree verbs refusing a folder that is not a git repo, saying why.

## Done when

- Tests cover each resolution path, each refusal, both clash outcomes, a live rename and both `list` views.
- A folder with no `.git` starts, lists without a branch, and refuses `--label`.
