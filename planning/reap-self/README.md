# Let a worktree session reap itself

- **Status:** Built and reviewed, ready to merge

## Summary

`sessions reap --self` lets a finished `wts-` session remove its own worktree, branch and session.
Today a person archives the finished session by hand, then asks a different session to run `reap` on it.
With this, they tell the finished session to clean itself up, and that is the whole chore.

## What we know

- **Plain `reap` skips the session that runs it.** Its status is `busy` while its own command runs, and `killCheck` in `skills/spawn/scripts/lib/primary.ts` refuses that without `--force`.

- **`--force` is not the way round it.** `reapWorktrees` kills the session before it removes the worktree, and the command is a descendant of the session it kills, so it may die in between.
  That is inferred from the order and the process tree, not tested.

- **`reap` kills first and judges the work second.** A session whose worktree is kept for uncommitted work is still killed, and one whose branch is kept still loses its worktree.
  From another session that is fine, because the report survives; from inside, it would end the session with nobody told why.

- **The app's entry probably clears.** Fact 6 in `skills/spawn/references/environment-facts.md` records two sessions reaped at status `waiting` that left the app's list cleanly.
  Neither was `idle`, and neither had just finished a turn.

- **Closing a session's pane in the desktop app is not archiving it.** It only hides the transcript: the session stays connected and listed in the sidebar, and a later message shows there as new activity.
  So Remote Control is connected when the reap happens whether the pane is open or closed, and a failure reported by the session is seen either way.

- **The tool has no way to send a message into a session today.** Typing into its pane could answer an open dialog.
  A likelier route is a background command the session starts itself, which waits for the outcome and exits only on a failure, so its exit wakes the session to report it; a successful reap takes the command down with the session.

## The shape

1. **Find itself.** `--self` resolves to the `wts-` session whose pane the command runs under, and refuses in a primary session or outside one of this tool's sessions.
   It takes no `--label`, `--dir`, `--path` or `--force`.
2. **Check first, while the session can still report.** It runs `reap`'s guards and prints the result.
   Uncommitted or untracked work, or another session in the worktree, stops it there with nothing killed.
   An unmerged branch stops it too, until the person confirms.
   `-n` prints the same and always stops there.
3. **Hand off.** A short-lived tmux session, outside the one being reaped and with its working directory outside the worktree, takes over.
4. **Wait, then reap.** It waits for the session to go idle, checks again, and runs the normal `reap`.
   It passes `--force`, which skips only the busy and registration checks: the waiting command keeps the session `busy` (fact 14), so the busy check would always refuse, and the reaper checks both itself.
   Any new turn before the kill cancels it, and the session says so.
   A turn queued before the first idle may never show as a status change, so status alone may not catch it; the transcript's records might.
   It gives up after five minutes, and logs anything but a clean reap of merged work.

## Phases

- [x] **Phase 1: Check what the app does** — on throwaway worktree sessions connected to Remote Control and left `idle` after finishing a turn, with the person watching the app:

  - reaped from outside with the pane left open: what the pane shows, and whether the entry leaves the sidebar by itself, on desktop and mobile;
  - the pane closed first, then reaped: whether the entry leaves the sidebar by itself;
  - a background command left running: whether the session still reads `idle`, and whether the command exiting starts a turn that reports its output.

  Record the results in `environment-facts.md`, and settle from them what the session's last message tells the person to do with the pane.
  If the entry stays, stop and decide whether the rest is still worth building.

  Every entry left by itself, on desktop and mobile, and an open pane shows the session as archived, so the last message asks nothing of the person.
  A background command does wake the session by exiting, but keeps it `busy` until then, so the wait reads the transcript instead of the status.
  Recorded as facts 13 and 14.
- [x] **Phase 2: Build `reap --self`** — the shape above, and the confirmed delete of an unmerged branch on plain `reap` too, with tests, `usage.ts` and the skill's docs.
  Done when the fake-machine tests cover each refusal, the time limit and a cancelled wait, and a throwaway worktree session has reaped itself on a real machine with its worktree, branch and session gone.

  Three throwaway sessions reaped themselves on 2.1.357: merged work, an unmerged branch with `--delete-branch`, and one with `--keep-branch`.
  A message sent mid-wait cancelled a reap, and the session said so.
  The first trial found that a short turn ends before the command is running, so the wait is measured from the tool call that launched it.

## Open questions

No open questions remain.

## Decisions

- [0001 — An unmerged branch asks first, then goes too](decisions/0001-unmerged-branch-asks-first.md) — read when building the up-front checks or the flags.
- [0002 — A new turn during the wait cancels the reap](decisions/0002-new-turn-cancels.md) — read when building the wait.
- [0003 — The wait gives up after five minutes, and a failure comes back to the session](decisions/0003-five-minute-limit-and-failures-reported-back.md) — read when building the wait or how a failure is reported.
- [0004 — Only an unusual self-reap is logged](decisions/0004-log-only-the-unusual.md) — read when building the log.
- [0005 — The skill has a session offer the reap after a merge](decisions/0005-offer-after-a-merge.md) — read when editing the skill's docs.

## Local Branch Reviews

- **Whole-plan review (Phases 1 and 2)** — branch `reap-self`
  - Ran against base `2d5e7b1` at 2026-12-23 13:39 (head was `51a1c9e`), findings in `reap-self-code-review.md`.
  - 1 High · 5 Medium · 6 Low — mostly ways a self-reap can destroy or kill more than the person agreed to (a detached worktree's commits, a misread turn, an over-wide branch flag), plus gaps in failure reporting and tests.
  - Resolved at 2026-12-23 14:22.
  - Resolution notes:
    - A detached worktree whose commit no ref holds is kept, and refused by `--self` (finding 1).
    - A turn is over only at its `turn_duration` record, so a slow or blocking Stop hook no longer reads as the end (finding 2).
    - Any queue activity or message delivered mid-turn cancels (finding 3).
    - `reap` takes one worktree per call (finding 4, Q3, raised during burn-down).
    - Both lines about leftover app entries in `cleanup.md` corrected (finding 5).
    - Tests added for a message during the last check and for a second self-reap (findings 6 and 12).
    - A self-reap a person typed is refused, dry runs aside (finding 7).
    - The reaper's reason goes in the job file, and the separate result file is gone (finding 8).
    - The command logs a reaper that died or never started (finding 9).
    - `reap -n` fetches before judging (finding 10).
    - Rejected: the reaper lacking `gh` variables is unlikely, loses nothing and reports itself (finding 11).
    - The calibration excepts only the deletion of an unmerged branch the person agreed to (Q1).
    - Step 4 of the shape says that the reaper passes `--force`, and why (Q2).
    - After the fixes, a throwaway worktree session on merged work reaped itself on 2.1.357.
