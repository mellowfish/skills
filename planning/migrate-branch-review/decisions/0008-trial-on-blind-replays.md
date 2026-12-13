# Trial on blind replays of real past reviews

The main trial replays two or three real reviews from the author's working repos, rather than reviewing fake branches in scratch repos.
Each past findings file records how its burn-down settled every finding — fixed, rejected, deferred — so a replay has a known answer to score against, where a fake branch only shows that the flow runs.
The original skill is still installed beside this one under different agent names, so each replay runs both on the same branch, and the comparison isolates what the migration changed.

- **A replay is blind.** `prepare` collects earlier passes from every ref's deleted `*-code-review*.md` files, so a replay in an ordinary clone would hand the original review to the reviewers.
  Each one runs in a fresh local clone with no remote: one branch at the review's base, one commit carrying the reviewed code without its review files or stamp, every other ref deleted and the reflog expired.
- **The code is the stamp's head sha**, the commit as it stood when the review ran, which survives in the original clone's object store after the branch's later amends.
  Where it doesn't, the pull request's force-push timeline records every pushed head; the pull request's own head ref is the last resort, since it carries the burn-down's fixes and leaves the replay nothing to find.
- **Each run gets its own clone**, because the skill commits its findings file, and a second run in the same clone would collect the first's as an earlier pass.
- **Nothing from a replay reaches this repo** but generic notes on what it taught; the clones are deleted after scoring.
- **The stranger's path keeps a scratch repo**, with no `planning/`, no calibration and no tracker ID, because the working repos carry everything the skill looks for and would hide the gaps a stranger meets.
- **Teammate mode keeps its scratch GitHub repo** (0004).

Chosen because a migration's main risk is doctrine weakened in the generic rewrite, and only a known answer shows that.
The cost is a full fan-out per run, doubled by running the original beside it, which is why the replays are few and picked to cover different shapes of review.
