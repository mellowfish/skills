# Reattaching a detached worktree

Read this when a worktree shows `(detached …)` in `list`, or `resume` skips one as detached.
It is rare: sessions this tool starts stay on their branch.
What detaches a worktree is archiving or clearing a Claude Desktop pane that was working in it, which leaves the branch where it was and HEAD pointing at the bare commit ([fact 8](environment-facts.md)).

**Nothing is lost while a branch still sits on that commit**, and `list`'s `BRANCH` column says whether one does:

- `(detached -> <branch>)` — a branch is on the commit, so checking it out moves no content.
- `(detached <sha>)` — no branch is, so commits made there may be reachable from nowhere else.
  Give them one before anything else, with a name the person picks: `git -C <worktree> branch <name> <sha>`.

## Bringing it back

1. Let the pane's process exit; `resume` leaves a worktree alone while anything runs in it.
2. If the pane's entry is still in the app's list, have the person archive it now, before the resume.
   Archiving is what detaches, so doing it afterwards may detach the worktree again under the new session.
3. Run `sessions resume --path <worktree> --reattach`, with `-n` first to see which branch it would take.
   It checks that branch out and resumes the worktree's last conversation.
   This is the one git write `resume` makes, and without the flag it only says what it would need.

## By hand

The flag saves one command, so when it does not fit, do the checkout yourself and resume as usual:

```bash
git -C <worktree> for-each-ref --points-at HEAD --format='%(refname:short)' refs/heads
git -C <worktree> checkout <branch>
sessions resume --path <worktree>
```

Do it this way when more than one branch sits on the commit, since `--reattach` takes the first by name, which may not be the one the work belongs to.
A checkout that git refuses usually means the branch is checked out in another worktree; `git worktree list` shows where.
