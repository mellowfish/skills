# Code cleanup, phases 3 to 5 — Code Review

Review of the committed work on `code-cleanup-logic` (base `93cb900`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Sibling to [README.md](../README.md), whose phases 3, 4 and 5 this branch is.

**Calibrated against:** `.ai/review-calibration.md` — scripts fail loudly and are rerun, so infrastructure failures are out of scope; steering text fails silently; and anything `spawn` destroys that needs a hand repair is High.

Each item carries a **Severity** (impact), an **Effort** (size of the fix), and a **Decision** line.
Severity and Effort are bucketed, spelled-out labels — no numbers, no time estimates.
`Decision: None needed` means the fix is settled and there is nothing to weigh; anything else states the fork someone has to answer.
A **Lint rule** line, where present, proposes a rule that removes the defect's whole class; it is asked as its own yes beside the fix and never makes the finding a fork.
Work them one at a time; accept or reject each on its own, settled or not.
A **Where** line records the code as it stood when the finding was filed and is not updated on a fix; the **Resolution** line names where the fix landed.

Severity scale: **High** (correctness/data risk), **Medium** (real gap, bounded blast radius), **Low** (contained business edge case or brittleness).
Every finding names the plausible scenario that reaches it and what that costs; "technically possible" is not a severity.
Whether infrastructure failure modes are out of scope is set by the calibration above, not assumed.
Effort scale is relative sizing for prioritization, not a time estimate: **Extra-small** (one spot), **Small** (contained, single-spot change), **Medium** (a few coordinated changes or new tests), **Large** (cross-cutting, touches several modules).

Both High findings are ways `reap` can lose work, and both are older than this branch: the split carried them over unchanged.
The second rests on how git behaves under one setting, which nobody has run yet; its wave starts with that trial.
What the branch itself changed for the worse is findings 3 and 4, where a decision now reads the machine at a different moment than it used to; the rest are missing tests, small defects and docs that disagree with the code.

---

## Burn-down waves

The numbered findings below are in severity order.
**This section regroups them into waves for burn-down** — batches that share a file, a decision, or both.

Each wave runs in two halves: **every decision in the wave gets made before any edit in the wave is started.**
Waves run in group order by default; within a group they can be taken in any order, in separate sessions.
A wave is batching, not bulk acceptance — any finding can still be rejected or deferred on its own.

**Each group leads with its settled fixes** — the findings whose `Decision` line reads `None needed`.
Those waves have no Decide half; they are still worked one at a time and can still be rejected.

**The merge bar: everything through Wave 2 lands before this merges.**
Together the two waves hold both ways `reap` loses work, both regressions, and the tests for two guards this branch rewrote.
Later waves may still land in the initial PR; the bar is what must, not what may.

### Pre-merge blockers

#### Wave 1 — settled fixes

No decisions in this wave.

- [1](#1-a-merged-branch-with-later-commits-to-a-non-ascii-path-is-deleted-as-landed) (High) — list the paths with `-z` and `--no-renames`, and refuse when the listing fails.
- [3](#3-a-restarted-primary-can-come-back-under-an-old-name) — build the launch line before the kill.
- [6](#6-nothing-tests-that-the-write-fence-blocks-when-its-own-code-throws) — add a case whose path holds a NUL character.
- [8](#8-a-changed-file-with-a-non-ascii-name-goes-unreviewed) — list the changed files with `-z`; moved here from Wave 3, since the lint rule from finding 1 refuses it.

Finding 3 is here on the cost of delay as well: the wrong name is saved to files on the person's machine, and a later release does not put it back.

**Then edit:** in any order; only 1 and 8 are linked, through the lint rule.

#### Wave 2 — what a reap may remove, and on what evidence

Findings [2](#2-reap-deletes-untracked-work-when-git-is-configured-not-to-show-it) (High), [4](#4-the-roster-decides-from-stale-lines-whether-to-drop-or-replace-an-entry), [7](#7-nothing-tests-that-a-failed-kill-stops-a-reap).
All three meet in `reap.ts`.
Finding 4 is here on the cost of delay as well: a roster entry already lost on someone's machine is not brought back by a later release.

**Decide:**

- **Whether git really deletes hidden untracked work** — run the trial in finding 2 first.
  If the folder goes, keep the worktree before git is asked; if git refuses, reject the finding.
- **How far the roster fix reaches** — the two decisions that can lose an entry, or all four that read stale lines.
  The two are recommended: the other two need a second run to act in a much narrower moment.
- **How a person overrides the refusal to remove unsaved work** — finding [19](#19-reap-has-no-way-to-remove-a-worktree-whose-unsaved-files-nobody-wants), raised while working finding 2.
- **How far the failed-kill test reaches** — `reap` alone, or `stop`, the primary `restart` and the watcher too.
  `reap` alone is recommended: it is the only one whose failure destroys work.

**Then edit:** 2, then 4, then 7, since 2 and 4 both change `removeLinked` and 7 only adds a test and its switch.

### Post-merge cleanup

#### Wave 3 — settled fixes

No decisions in this wave.

- [16](#16-the-roadmap-points-at-code-and-comments-this-branch-moved) — name `harness/turns.ts` and fact 14.
- [11](#11-the-maintainer-notes-say-every-prefix-guard-throws) — narrow the sentence to a worktree session's name.
- [12](#12-the-fact-that-makes-rewriting-the-live-config-file-safe-was-lost) — add the sentence to fact 16.
- [13](#13-fact-9-calls-the-remote-control-pill-a-fallback-only) — state the order the code uses.
- [10](#10-stop-silently-drops-everything-after-the-double-dash) — take `stop` out of `TAKES_EXTRA`.
- [14](#14-a-failed-checkout-start-says-it-rolled-back-a-branch-it-kept) — word the message so it is true either way.
- [17](#17-the-review-plugin-test-crashes-on-the-drift-it-should-name) — restore the `?.`, and throw the marketplace error.
- [20](#20-restarting-a-worktree-session-ignores-a-failed-kill) — report the failed kill when the session is still there; raised while working finding 7.

#### Wave 4 — a worktree git only half made

Finding [5](#5-a-worktree-add-that-fails-partway-is-never-rolled-back).
It stands alone because its answer decides what `start` promises after a failed `git worktree add`.

**Decide:**

- **What a failed add means** — after the trial in the finding shows what git leaves, roll back whatever it left, or carry on with a warning when the worktree is there.
  Rolling back is recommended: it is the smaller change, and it is what the maintainer notes already promise for every later step.

**Then edit:** after finding 14, whose wording the new message can share.

#### Wave 5 — how much each check should cover

Findings [9](#9-the-lint-rule-allows-a-result-as-a-condition), [15](#15-a-check-that-could-not-run-remark-exits-1-not-2), [18](#18-the-manifest-reader-spells-out-the-stage-states-by-hand).
Each is a check or convention that covers a little less than it claims, and the question is how far to take it.
None causes a wrong result in an installed skill today.

**Decide:**

- **How to catch a `Result` used as a condition** — extend the local rule, or turn on a stock typed rule.
  Extending the local rule is recommended, since the stock one reports far more than this.
- **What a check exits with when a tool it runs fails** — 2 in both scripts, as the doc says, or 1 with the exception written down.
  Exiting 2 is recommended, since it keeps the doc's sentence simple and removes a field.
- **How far to derive from the stage states** — the pattern alone, or also which states count as finished.
  The pattern alone is recommended, since no third state is planned.

**Then edit:** in any order.

#### Wave 6 — the calibration's wording

It bears on no finding, and no code waits on the answer.

**Decide:**

- **[Q1](#q1-does-the-calibration-still-describe-how-scripts-fail)** — whether "bad input" comes out of the calibration's list of what scripts throw for.
  Taking it out is recommended.

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. Does the calibration still describe how scripts fail

- **Status:** Answered
- **Bears on:** no finding; `.ai/review-calibration.md`, "Failure mode"

**Resolution:** no, and it is corrected: "Failure mode" in [review-calibration.md](../../../.ai/review-calibration.md) now names only missing tools and filesystem errors as what a script throws for, and says bad input is refused with a message, so a stack trace there is a defect.

The calibration says a script that throws is "the intended handling for missing tools, filesystem errors and bad input".
This branch and `.ai/conventions.md` return a refusal over bad input as a `Result`, and throw only for what nobody handles.
The calibration's "Out of scope" section names infrastructure failures alone, so only those two words look stale.
The review could not settle it because the file is the author's statement of policy.
Dropping "bad input" brings the two into line; keeping it leaves a later reviewer able to wave through a script that throws a stack trace at a typo.

---

## 1. A merged branch with later commits to a non-ASCII path is deleted as landed

- **Severity:** High
- **Effort:** Small
- **Decision:** None needed — list the paths with `-z` and `--no-renames`, split on NUL, and refuse when `git diff` itself fails
- **Lint rule:** a `no-restricted-syntax` selector refusing an argument list that has `--name-only` and no `-z` — the slip is High here, and finding 8 is the same one in another skill
- **Status:** Fixed
- **Where:** [branchVerdict.ts](../../../skills/spawn/scripts/reap/branchVerdict.ts) — `checkLanded`, reached through `branchVerdict` from [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `deleteBranch`, and from [selfReapCheck.ts](../../../skills/spawn/scripts/reap/selfReapCheck.ts) — `checkBranch`; the fake git's `diff --name-only` in [machine.ts](../../../skills/spawn/scripts/test/machine.ts), which never quotes

**Resolution:** `checkLanded` lists the paths with `--no-renames -z`, and a listing that fails keeps the branch, as the new refusal `MERGED_PATHS_UNREADABLE`.
A trial in a scratch repo confirmed that git reports no difference for the escaped name.
The lint rule is in `eslint.config.js` with its tests: it refuses an argument list with `--name-only` and no `-z`.
Its existing violations were finding 8, fixed with it, and `latestDeletions` in `priorPasses.ts`, which carries an ignore.

When a branch's pull request has merged but the branch has moved on since, `checkLanded` lists the paths it touched and asks whether they match the default branch.
By default `git diff --name-only` prints a non-ASCII path quoted and escaped, as `"docs/caf\303\251.md"`.
That text goes back to git as a pathspec, matches no file, and so compares nothing: `git diff --quiet` exits 0.

A session that commits to `docs/café.md` after its pull request merged therefore gets the verdict "PR merged" as long as every other path it touched has landed.
`git branch -D` then runs with nobody having said `--delete-branch`, and the worktree is already gone, so no ref holds those commits.
`reap --self` reaches the same verdict in both its checks, and logs no commit because the branch reads as merged.

The same lines reach the same result a second way: `output` returns undefined when the listing fails, `linesOf` turns that into an empty list, and an empty list reads as "touched nothing".
A failed listing should be a refusal of its own, kept apart from one that is really empty.

The listing can also leave a path out.
Git detects renames by default and then names only the new path, so a branch whose pull request added `b.md` as a copy of `a.md`, and which deleted `a.md` after the merge, compares `b.md` alone and loses the deletion.
`--no-renames`, which `changedFiles` in `branch-review` already passes, lists both.

This is older than the branch.
The existing test uses ASCII paths and the fake git never quotes, so the fix also needs the fake to answer `-z`.
If the lint rule is taken, `latestDeletions` in `branch-review`'s `priorPasses.ts` needs an ignore: it sets `core.quotepath=false` instead, which is enough for what it reads.

---

## 2. Reap deletes untracked work when git is configured not to show it

- **Severity:** High
- **Effort:** Small
- **Decision:** in `removeLinked`, keep the worktree when `work` is non-empty, before `git worktree remove` is called, or reject if a trial shows git refusing by itself — to confirm: in a scratch repo set `status.showUntrackedFiles=no`, add an untracked file to a linked worktree, run `git worktree remove` without `--force`, and see whether the folder goes
- **Status:** Fixed
- **Where:** [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `removeLinked`, `removeFromGit` and its comment that git refusing is the guard; the guard's description in [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "`reap`'s guards", item 3

**Resolution:** `removeFromGit` passes `-c status.showUntrackedFiles=all` to `git worktree remove`, so git itself refuses, whatever the config says.
This was chosen over checking `work` first: it is one place, and it also covers a file that appears after the check.
A trial showed git keeping a hidden untracked file, removing a clean worktree, and still ignoring a `.branch-review/` folder that ignores itself.
A case in `reap.test.ts` pins it, and guard 3 in `MAINTAINING.md` says why.
Letting a person override the refusal is finding 19.

**Trial, git 2.51.0:** with `status.showUntrackedFiles=no`, `git worktree remove` without `--force` exits 0 and deletes the folder with its untracked file; under the default setting it refuses.
The finding holds.

`workBesidesBrief` passes `--untracked-files=all`, so it sees untracked files whatever the person's config says.
`git worktree remove` runs its own `git status` without that flag.
With `status.showUntrackedFiles=no`, a documented setting people use to speed up large repos, git should then find the worktree clean and delete it.
That is from knowledge of git and has not been run; the rest is read from the code.

`removeLinked` holds the right list in `work`, but uses it only to word the KEPT line once git has refused.
So, if git behaves that way, `reap -n` prints "would keep worktree (uncommitted or untracked work: notes.md)", and the real run deletes `notes.md`, which git never had a copy of.
A detached worktree with untracked work takes the same path, so guard 4 is skipped too, and its commit may be on no ref when the worktree goes.

Keeping the worktree as soon as `work` is non-empty closes both, and makes the real run agree with the dry run and with `--self`, which already refuses on the same list.
Git's own refusal stays as the backstop for work that appears in between and for an unreadable status, so guard 3 is added to and not reversed; its text should say so.
Unlock before `keepWorktree`, as the detached case does, so the lock reason is still rewritten.
This is older than the branch.

---

## 3. A restarted primary can come back under an old name

- **Severity:** Medium
- **Effort:** Small
- **Decision:** None needed — build the launch line in `restart` before the kill, and pass it to both `dryRestart` and `relaunch`
- **Status:** Fixed
- **Where:** [primaryRestart.ts](../../../skills/spawn/scripts/primary/restart.ts) — `relaunch`, called from `restart` after `killSession`; the promise it breaks is in the comment on `planRestart` there, in [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) and in [usage.ts](../../../skills/spawn/scripts/commands/usage.ts), all three true again after the fix

**Resolution:** `restart` builds the launch line before the kill and hands it to `dryRestart` and `relaunch`.
A case in `primary.test.ts` removes the newer of two records as the session is killed, and fails on the old order.

The old `planRestart` worked out the launch line and then killed the session.
Now `restart` kills first, and `relaunch` calls `primaryLine`, which reads the harness's session records on disk to find the session's name.
The record holding the current name belongs to the process just killed, and Claude Code deletes a session's record when its process exits, so whether it is still there is a race.

When it is gone and an older `ps-` record for the same folder was left behind, by a session that died without cleaning up, that older name is returned.
It wins over the roster, although the roster sync saved the right name at the start of the run.
With no other record the roster's name is used, which is normally right.

The person sees a session they had renamed come back in the app under its old name, now and then, after a `restart` or `restart --all`.
It does not correct itself: the relaunched session registers under that name, and the next run writes it to the roster and `names.jsonl`.

It also breaks the rule in `MAINTAINING.md` that every check is made before anything is killed, since the name, the conversation and the account's environment are now all looked up while the session is down.

With `argv` as a parameter, as the worktree `relaunch` already has it, `relaunch` has nothing left to look up.
The suite cannot see this because its fake keeps a session's record after a kill.
A case in `primary.test.ts` would pin it: two `ps-` records for one folder, the newer one deleted when the fake handles `kill-session`, and the restart expected to launch under the newer name.

---

## 4. The roster decides from stale lines whether to drop or replace an entry

- **Severity:** Medium
- **Effort:** Medium
- **Decision:** make the two decisions that can lose an entry, in `keepForWorktrees` and `removeLinked`, inside the `rewrite` callback, or move all four that read stale lines into `Roster`, so no caller can pair a read with a later write
- **Status:** Fixed
- **Where:** [roster.ts](../../../skills/spawn/scripts/machine/roster.ts) — `Roster.keepForWorktrees`, `Roster.keepsOnlyWorktrees` as used before `forget`, and the comment on `reread`; [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `removeLinked`; [primaryRestart.ts](../../../skills/spawn/scripts/primary/restart.ts) — `relaunch`, `forgetPrimary`; the promise in [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "A roster write starts from the file again"

**Resolution:** all four decisions moved into `Roster`, inside the `rewrite` callback: `keepForWorktrees`, `forgetIfOnlyWorktrees`, `forgetPrimary` and `setAccount`; `rename`, which checked the same stale lines, moved with them.
A change that returns the same lines writes nothing.
`keepsOnlyWorktrees` and `forget` are gone, so no caller can pair a read with a later write.
`tmuxRoster.test.ts` has a case for each of the four.

The old functions read the roster file at the moment of each decision.
Now the decision uses the lines read when the run began, and only the write starts from the file.
`MAINTAINING.md` promises that "what another run wrote meanwhile is kept", and `keepForWorktrees` and `removeLinked` break it.

- **`keepForWorktrees` can erase a primary's entry.**
  `sessions start` for a worktree with `--install` can run for minutes.
  If `sessions start --dir <repo>` runs in another terminal meanwhile, its new primary line is in the file but not in the first run's memory.
  The first run then replaces that line with a worktrees-only one.
- **`keepForWorktrees` can also skip a line it should write**, when another run reaped the repo's last worktree and dropped the line this run still remembers.
- **`removeLinked` can drop a primary's entry**, when a primary was started in the repo between the reap opening its context and finishing the removal.

The next `sessions` command puts a lost entry back while that session is still live.
If the machine reboots first, `resume --all` does not bring the session back, which is the case the roster exists for.

Two decisions in `primaryRestart.ts` read the same stale lines, and need a much narrower moment to go wrong:

- **`relaunch`** looks the folder up and then calls `upsert` without a session name, which throws if another run's `stop` dropped the entry in between.
- **`forgetPrimary`** returns without forgetting when the entry was added after this run read the file, so a stopped session stays on the roster.

Either way the fix belongs in the class, and the choice is how many of the four it takes in:

- **The two that lose an entry (recommended):** `keepForWorktrees` tests for an existing line inside its callback, and one method such as `forgetIfOnlyWorktrees(dir)` replaces the check and the `forget` in `removeLinked`.
  `keepsOnlyWorktrees` then has no caller outside the tests.
- **All four:** `Roster` also gains a method that changes an account only where an entry exists, and one that forgets by folder or session, both deciding on the lines just read.
  It closes the class, for two more methods and their tests.

A test belongs beside "keeps what another run wrote since it was read" in `tmuxRoster.test.ts`, which covers only `upsert`: open a roster, add a primary for a folder through a second one, call `keepForWorktrees` on the first, and expect the primary line intact.

---

## 5. A worktree add that fails partway is never rolled back

- **Severity:** Medium
- **Effort:** Medium
- **Decision:** roll back whatever a failed `git worktree add` left, or judge by the `.git` link as `reap` does and carry on with a warning when the worktree is there — to confirm first, in a scratch repo: run the add with a `post-checkout` hook that exits 1, then with a required filter that fails, and look for the worktree, its lock and the branch after each
- **Status:** Fixed
- **Where:** [worktreeStart.ts](../../../skills/spawn/scripts/worktree/start.ts) — `addWorktree`, `startWorktree`; [refusal.ts](../../../skills/spawn/scripts/machine/refusal.ts) — `WORKTREE_ADD_FAILED`, which says nothing of what may be left; the rollback promises in [environment-facts.md](../../../skills/spawn/references/environment-facts.md) — fact 4, and [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "any refusal from there rolls it back"

**Resolution:** `start` makes the worktree's folder itself before asking git, in `claimFolder`, so of two starts at once only one gets it; the other is refused with nothing rolled back.
The add then sits inside what `rollBack` covers, and `WORKTREE_ADD_FAILED` says that what the start created was rolled back.
The fake git can fail an add both ways, and tests pin that each leaves nothing and that a retry works, that a branch already local stays, and that a folder another start made is left alone.

**Trial, git 2.51.0:** after a `post-checkout` hook that exits 1, the add exits 1 and leaves the worktree, its lock and the branch.
After a required filter that fails, it exits 128 and leaves the branch alone.
The finding holds.

`addWorktree` takes a non-zero exit to mean that nothing was created, and `startWorktree` puts the rollback after it.
Git can fail having created things:

- With a `post-checkout` hook that exits non-zero, the worktree, its lock and the new branch are all in place, and git passes on the hook's exit status.
  The hook Git LFS installs does this when `git-lfs` is not on the `PATH`.
- With a checkout that fails, such as on a required filter, git removes the worktree but leaves the branch it had made.

The person sees `git worktree add failed: …` with no word that anything is left, and the retry is refused.
In the first case the refusal points at `sessions resume --path`, which starts a session without the brief or prompt, since neither was reached.
With `--pr`, both cases are refused earlier, as a review branch that already exists: the first resumes a worktree that never got its `no-push` guard, and the second has no worktree to resume, so the branch has to be deleted by hand.

The calibration puts a failed git call out of scope because the run is rerun; here the rerun is what fails, so a person has to clean up.
This is older than the branch, though [fact 4](../../../skills/spawn/references/environment-facts.md) promises a rollback on any later failure.

- **Roll back:** include the add in what `rollBack` covers.
  `checkIsNew` has established that the path, and any branch not taken over, did not exist, and `rollBack` already spares a branch taken over.
  The one thing to take care over is two starts of the same label at once: the loser's add fails because the winner's worktree is there, and a rollback must not remove that one.
- **Carry on:** a worktree that is there continues with a warning, as a failing `worktree-created` hook does.
  It lets a repo whose hook always fails use `start` at all, but still needs a clean-up for the second case.

The fake machine has no failing `worktree add`, so either needs a switch that creates the worktree and still exits 1.
What git leaves behind comes from knowledge of git and was not run, which is why the decision starts with a trial; if neither case leaves anything, reject the finding.

---

## 6. Nothing tests that the write fence blocks when its own code throws

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** None needed — add a case to "fails closed on input it cannot judge" where a fenced agent's `file_path` holds a NUL character, and expect exit code 2
- **Status:** Fixed
- **Where:** [writeFence.ts](../../../skills/branch-review/scripts/writeFence.ts) — the outer `try`/`catch`; [fence.test.ts](../../../skills/branch-review/scripts/test/fence.test.ts) — "fails closed on input it cannot judge"

**Resolution:** "fails closed on input it cannot judge" in `fence.test.ts` has a case whose path holds a NUL character.
Removing the outer `try`/`catch` makes it fail.

`lstatSync`, `realpathSync` and the marker's `writeFileSync` can still throw, and only the outer catch turns that into exit code 2.
Without it Node exits 1, which Claude Code lets through, so a fenced agent would write where it was fenced off.

Every exit-2 case in the suite gets there through a returned denial, or through the catch inside `repoRoot`; none reaches the outer one.
The edit that would break it is an ordinary one: now that `judge` and the JSON parse both return a `Result`, the `try` looks like a leftover of the old style.

A path with a NUL character passes the absolute-path and dot-segment checks and then makes `lstatSync` throw, so the case goes through the real hook like its neighbours and asserts the outcome.
The calibration decided this one: it makes a missing test on what the fence refuses a legitimate finding, usually Medium.

---

## 7. Nothing tests that a failed kill stops a reap

- **Severity:** Medium
- **Effort:** Medium
- **Decision:** add a kill failure to the fake machine and use it in one `reap` case asserting that git is asked to write nothing, or use it on `stop`, the primary `restart` and the watcher as well
- **Status:** Fixed
- **Where:** [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `reapSession`, also reached from [selfReaper.ts](../../../skills/spawn/scripts/reap/selfReaper.ts) — `reapNow`; the same untested stop in [sessionProcess.ts](../../../skills/spawn/scripts/machine/sessionProcess.ts) — `stopSession`, [primaryRestart.ts](../../../skills/spawn/scripts/primary/restart.ts) — `restart`, and [watcher.ts](../../../skills/spawn/scripts/watch/watcher.ts) — `relaunchIfArchived`; [machine.ts](../../../skills/spawn/scripts/test/machine.ts) — `fail`, and the `kill-session` case; [reap.test.ts](../../../skills/spawn/scripts/test/reap.test.ts)

**Resolution:** the fake machine has a `killFor` switch, and each caller of `killSession` has a case: `reap` in `reap.test.ts`, `stop` and the primary `restart` in `pass.test.ts`, and the watcher in `watch.test.ts`.
All four fail when a failed kill is reported as a success.
The worktree `restart` does not go through `killSession`; that is finding 20.

A failed kill used to be thrown, which stopped everything after it by itself.
This branch turned it into a returned value, and it now stops the removal only because the removal sits inside `killed.map(…)`.
The code is right today.

The promise is that a worktree is never removed from under a session still running in it, which the calibration rates High when broken.
Rewriting that `.map` as straight-line code that reports the kill and goes on would break it, and the lint would not object, since it accepts a `Result` kept in a variable that is read at all.
No test can catch that now: the fake's `kill-session` fails only for a session that does not exist.

Test it through the CLI, where the other guards are tested: make the kill of `wts-x` fail, run `reap --label x`, and expect exit code 1, the kill's message on stderr, no git writes, and the worktree still there.

The other callers stop on a failed kill the same way, and no test covers them either.
What they protect is smaller: `stop` would drop the roster entry of a session still running, which the next `sessions` command puts back, and `restart` and the watcher would try to launch under a name tmux still has, which tmux refuses.
That is why `reap` alone is recommended, though the switch makes each further case short.

---

## 8. A changed file with a non-ASCII name goes unreviewed

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** None needed — list the changed files with `-z` and split on NUL, as `filesAt` in `git.ts` does
- **Status:** Fixed
- **Where:** [plan.ts](../../../skills/branch-review/scripts/prepare/plan.ts) — `changedFiles`; it surfaces in [assemble.ts](../../../skills/branch-review/scripts/commands/assemble.ts) — `writeDiff`

**Resolution:** `changedFiles` lists with `-z` and splits on NUL; a case in `prepare.test.ts` pins `docs/café.md` in `changed-files.txt`.
Worked in Wave 1, since the lint rule from finding 1 refuses the old listing.

`prepare` lists the branch's changed files with `git diff --name-only`, which prints `docs/café.md` as `"docs/caf\303\251.md"`, quotes and escapes included.
That text goes into `changed-files.txt`, and the context agent has to copy it into an area for the areas check to pass.

`assemble` then hands it to `git diff` as a literal path.
It matches no file, git exits 0, and the area's diff simply lacks it.
The reviewer is given a path that does not exist and no diff for it, so the file goes unreviewed with nothing reported, although the areas check exists to stop a file being missed.
The exclusion patterns that look at the end of a name miss it too, because of the closing quote.

It takes only a reviewed repo with an accented or non-Latin file name.
This is the same listing as finding 1, with a missed file instead of a deleted branch, and it too is older than the branch.

---

## 9. The lint rule allows a Result as a condition

- **Severity:** Low
- **Effort:** Small
- **Decision:** extend `no-ignored-result` to refuse a `Result` in a boolean position, or turn on `@typescript-eslint/no-unnecessary-condition` and take whatever else it reports
- **Status:** Fixed
- **Where:** [noIgnoredResult.ts](../../../bin/lint/noIgnoredResult.ts) — `create`; [noIgnoredResult.test.ts](../../../bin/lint/noIgnoredResult.test.ts)

**Resolution:** `@typescript-eslint/no-unnecessary-condition` is on, rather than an extension of the local rule.
It reported two lines and not the many expected, and it also catches `names.filter(check)`.
The fallbacks in `spawn`'s `exec.ts` could not happen and are gone; the one for `stdout` in `branch-review`'s `types.ts` is needed, since Node's types miss a null, and carries an ignore.
`.ai/conventions.md` states the rule.

An `Ok` and an `Err` are both objects, so `if (check())` always passes and `if (!check())` never does.
TypeScript accepts both, and the rule looks only at dropped statements and callbacks.

Converting a boolean guard to return a refusal, the edit this branch makes throughout, silently disables it at any caller that was missed.
`reap.ts` has such a guard in `if (!main || !isLinkedWorktree(…))`: were `isLinkedWorktree` converted alone, "is not a linked worktree — left alone" would never be printed and the removal would go ahead.
The plan gives that as the reason for the rule.

No code does this today, which is why it is Low.
It is not the gap `conventions.md` already accepts, a `Result` kept in a variable and never checked: here the code reads as if it does check.

Extending the rule means reporting when the tested expression of an `if`, `while`, `!`, ternary, `&&` or `||` has a type whose every member is a `Result`.
Requiring every member keeps `if (detached) return detached` in `cli.ts` allowed, where the value is a `Result` or undefined.
Those positions leave out a predicate that returns a `Result`, as in `names.filter(check)`, which the stock rule does check; add it to the extended rule if that matters.

---

## 10. Stop silently drops everything after the double dash

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — take `"stop"` out of `TAKES_EXTRA`, so it is refused like the other verbs that launch nothing
- **Status:** Fixed
- **Where:** [cli.ts](../../../skills/spawn/scripts/commands/cli.ts) — `TAKES_EXTRA`, and the `"stop"` case of `runVerbCall`

**Resolution:** a verb now names what it takes besides flags where it parses them, `takes: ["rest"]` or `["positionals"]` in `cli.ts`, and `parsed` refuses the rest.
The two lists of verbs are gone.
What a verb doesn't name is missing from the type it gets back, so a new verb that reads extra words without saying so doesn't compile, and one that forgets refuses them.
`stop` names nothing, and a test pins that `stop --all -- -n` kills nothing.

`sessions stop --all -- -n` parses as `stop --all`, with `-n` among the words meant for the harness.
Nothing reads those words for `stop`, so the dry run the person meant stops every session that is not busy, and takes the primaries off the roster.
Any other flag put after `--` by mistake is dropped the same way, without a word.

The old check left `stop` out of the verbs that refuse, so the behaviour is not new.
The branch turned that omission into a list commented "The verbs that hand what follows `--` to the harness", which is false for `stop`.
The refusal's text already fits: "that is for the harness's args on a launch".

It is Low because it needs a mistyped command, and a `start` or `resume` undoes it.

---

## 11. The maintainer notes say every prefix guard throws

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — narrow the sentence to a worktree session's name
- **Status:** Fixed
- **Where:** [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "How the scripts are laid out", "What nobody can act on still throws"

**Resolution:** the sentence in `MAINTAINING.md` now says a worktree session's name.

The new section gives "a name that breaks the prefix guard" as an example of what throws.
Only the worktree guard, `assertWorktreeSession`, does.
For a primary, `planStop` in `primaryRestart.ts` returns `NOT_A_PRIMARY_SESSION`, an ordinary refusal with exit code 1.

The difference is deliberate: a hand-edited roster line can hold such a name and a person can fix it, while only a bug gets a worktree verb there.
That reasoning is otherwise only in the plan's log, which goes when the work closes.
Followed as written, the sentence would have a maintainer turn the primary's refusal into a stack trace.

---

## 12. The fact that makes rewriting the live config file safe was lost

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — add a sentence to fact 16 saying that running Claude processes merge into `.claude.json` when they write it back, so an approval added beside them survives
- **Status:** Fixed
- **Where:** [environment-facts.md](../../../skills/spawn/references/environment-facts.md) — fact 16; the code that relies on it is [preLaunch.ts](../../../skills/spawn/scripts/harness/preLaunch.ts) — `approveIncludes`

**Resolution:** fact 16 says that running Claude processes merge into the file when they write it back, with no build or date.

`approveIncludes` reads, changes and renames over a `.claude.json` that other running sessions also write.
Its old comment said why that is acceptable: "the running Claude processes merge on write-back rather than clobber".
The comment was cut, fact 16 took over the rest of what it said, and this part is now nowhere.

The plan has a fact found nowhere else moved to the facts file before its comment goes, so this is a slip and not a deliberate cut.
Without it, someone chasing a worktree that runs without its imports has no record that a lost approval was considered, or of which behaviour to recheck on a newer build.
The old comment gave no build or date, so the sentence should not claim one.

---

## 13. Fact 9 calls the Remote Control pill a fallback only

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — reword the sentence to the order the code uses
- **Status:** Fixed
- **Where:** [environment-facts.md](../../../skills/spawn/references/environment-facts.md) — fact 9, contradicted by [remoteControl.ts](../../../skills/spawn/scripts/harness/remoteControl.ts) — `remoteControlState`

**Resolution:** fact 9 gives the order the code uses, and says that `reconnecting` shows only in the pill.

The code treats a recorded archive or failure as final, then prefers the pill on screen over a connect record, and falls back to the record when no pill can be read.
A test pins that the pill beats a connect record.
Fact 9 says "The Remote Control pill on screen is a fallback only", which is true only beside a recorded archive or failure.

The sentence is older than the branch, but the branch cut the long comment that gave the full order, so the facts file is now the fullest account, and it asks to be read before this code is changed.
Followed as written, by looking at the pill only when the transcript has nothing, a session stuck reconnecting would show as `active`.
The new wording should count every recorded event but `active` as final, `archived?` and `auth` included, and should also keep what that comment said of `reconnecting`: it leaves no trace outside the pill.

---

## 14. A failed checkout start says it rolled back a branch it kept

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — word `ROLLED_BACK` so it is true in both cases, such as "rolled back what this start created"
- **Status:** Fixed
- **Where:** [refusal.ts](../../../skills/spawn/scripts/machine/refusal.ts) — `ROLLED_BACK`, as used by `BRIEF_COPY_FAILED` and `WORKTREE_LAUNCH_FAILED`; the two assertions on the old words in [worktreeStart.test.ts](../../../skills/spawn/scripts/test/worktreeStart.test.ts)

**Resolution:** `ROLLED_BACK` reads "rolled back what this start created", and the two assertions follow it.

`start --checkout mine`, on a local branch with tmux refusing the session, prints `tmux new-session failed for 'wts-mine' — rolled back the worktree and branch`.
`rollBack` leaves a branch that was already local alone, so `mine` is untouched, and the message tells someone that a branch holding their own work was undone.
The likely cost is a search through the reflog for commits that never went anywhere, or an agent reporting the branch as gone.

The third use, `PUSH_REMOTE_FAILED`, is reached only with `--pr`, where the branch is always the start's own.
A test pins that the branch survives, but not what is said; two assertions in `worktreeStart.test.ts` match the current words and change with them.

---

## 15. A check that could not run remark exits 1, not 2

- **Severity:** Low
- **Effort:** Small
- **Decision:** return 2 when remark fails, dropping `exitCode` from the error, and when `checkDocLinks` cannot ask git for the repo root, or leave both exiting 1 and write the exception into `.ai/workflow.md`
- **Status:** Fixed
- **Where:** [checkMdFormat.ts](../../../bin/checkMdFormat.ts) — `FormatError`, `compareWithFormatted`, `explain`; [checkDocLinks.ts](../../../bin/checkDocLinks.ts) — `main`; [workflow.md](../../../.ai/workflow.md) — the last bullet under "Checks"

**Resolution:** both scripts return 2 and say why: `checkMdFormat` when remark fails, with `exitCode` gone from the error, and `checkDocLinks` when git can't name the repo's root.

The new bullet says a check exits 1 for problems it found and 2 when it could not do its job.
`checkMdFormat` relays remark's own exit code when remark fails, and remark exits 1 for that, for example over a plugin that does not load.
So whoever reads the exit code takes a broken tool for formatting drift.
`checkDocLinks` does the same another way: run outside a repository, `git rev-parse` throws, nothing catches it, and Node exits 1.

The old header of `checkMdFormat` recorded its exception, and it did not move when the header was cut.
Returning 2 makes the sentence true of both scripts and removes a field, at the cost of a small change in behaviour; leaving them needs only a clause in the doc.
An unreadable file still throws and exits 1 either way, as `.ai/conventions.md` asks.

---

## 16. The roadmap points at code and comments this branch moved

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — name `harness/turns.ts` as the home of `turnMark`, and cite fact 14 for the 2.1.357 check
- **Status:** Fixed
- **Where:** [ROADMAP.md](../../ROADMAP.md) — "Up next", the **Cause** and **Check first** bullets

**Resolution:** the entry names `harness/turns.ts`, and cites fact 14 for the 2.1.357 check.

The entry for the parked `reap --self` bug says `turnMark` is in `harness/claudeCode.ts` and that "the comments in `claudeCode.ts` cite 2.1.357".
This branch split the harness, so the function is in `turns.ts`, and those comments are gone; the check is recorded in [fact 14](../../../skills/spawn/references/environment-facts.md).

The roadmap outlives this work and the entry is the bug's only handoff, so whoever picks it up is sent to check comments that do not exist.

---

## 17. The review plugin test crashes on the drift it should name

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — type the cast as possibly undefined and read it with `?.`, and replace `unwrapOr([])` with a `match` that throws the error's reason and detail
- **Status:** Fixed
- **Where:** [reviewPlugin.test.ts](../../../bin/reviewPlugin.test.ts) — `plugin`, `preToolUse`

**Resolution:** the hooks are read with `?.`, so the tests run and name the drift, and an unreadable marketplace file throws its reason and detail.

The file reads `.PreToolUse` from `plugin?.hooks` as it loads, through a cast that says the hooks are never undefined.
Rename the plugin in the marketplace or in `fence.ts` without the other, or drop the entry's hooks, and the file dies with "Cannot read properties of undefined" before any test runs.
Those are exactly the cases its first and last tests exist to name.
A malformed marketplace file ends in the same error, because `unwrapOr([])` throws its reason away.

The old code had the `?.`, so this is a regression.
The suite still goes red, so the fence stays guarded; what is lost is the message saying which side drifted.

---

## 18. The manifest reader spells out the stage states by hand

- **Severity:** Low
- **Effort:** Small
- **Decision:** build the pattern in `latestStates` from `STAGE_STATES` and find the state in that list instead of casting, or do that and also key which states count as finished by the same set, as a `Record<StageState, boolean>`
- **Status:** Fixed
- **Where:** [manifest.ts](../../../skills/branch-review/scripts/run/manifest.ts) — `latestStates`; for the second option, [stages.ts](../../../skills/branch-review/scripts/commands/stages.ts) — `isPending` in `status`

**Resolution:** `latestStates` builds its pattern from `STAGE_STATES` and finds the state in that list, and `IS_FINISHED` in `manifest.ts`, a `Record<StageState, boolean>`, says which states count as finished, so a new state does not compile until it is in there.

`STAGE_STATES` is new on this branch, and `parseStageLine` checks what is logged against it.
`latestStates`, in the same file as the list, matches a literal `(done|failed)` and casts the result.

Nothing is wrong today.
Add a state such as `skipped`, and `log` accepts and writes it while `latestStates` ignores the line; the cast keeps the compiler quiet.
`.ai/conventions.md` asks for a fixed set to be defined once, with lookups and checks derived from it.

Deriving the pattern gets the new state read, but `status` would still name a `skipped` stage as next, because `isPending` counts only `done` as finished.
Keying that by the set as well makes a new state fail to compile until someone decides; it is worth it only if a third state is likely.

The usage and refusal texts and `GENERATION.md` also say "done or failed".
They are words for a person, not lookups, so they can stay as they are.

---

## 19. Reap has no way to remove a worktree whose unsaved files nobody wants

- **Severity:** Low
- **Effort:** Medium
- **Decision:** a flag of its own for discarding unsaved files, or let `--force` cover them, or leave it to deleting the files by hand
- **Status:** Rejected
- **Where:** [reap.ts](../../../skills/spawn/scripts/reap/reap.ts) — `removeFromGit`, `removeLinked`; [selfReapCheck.ts](../../../skills/spawn/scripts/reap/selfReapCheck.ts) — `checkWork`; the guards in [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md); "Uncommitted or untracked work" in [cleanup.md](../../../skills/spawn/references/cleanup.md)

**Resolution:** the author is content with the flow `cleanup.md` already gives: `reap -n` names the files, the person says yes, the agent deletes them and reaps.
A flag would add a way to destroy work for a step that is one command today.

Raised by the author during burn-down.
`--force` gets past a busy or unregistered session and nothing else, so a worktree with leftover files goes only after someone deletes them by hand, which is what `cleanup.md` tells an agent to do.
`reap --self` refuses the same way.

`reapWorktree` is called with `force: true` by both halves of `reap --self`, to get past `busy`, so widening `--force` itself would also lift the guard there unless the two are separated first.

---

## 20. Restarting a worktree session ignores a failed kill

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — when the kill fails and the session is still there, report `KILL_FAILED` for that session and launch nothing; when it is already gone, carry on as now
- **Status:** Fixed
- **Where:** [worktreeRestart.ts](../../../skills/spawn/scripts/worktree/restart.ts) — `relaunch`, the only caller of `tmuxKill` outside [sessionProcess.ts](../../../skills/spawn/scripts/machine/sessionProcess.ts)

**Resolution:** `relaunch` in `worktreeRestart.ts` reports the failed kill as that session's `FAILED` line, with a retry, and launches nothing; a session already gone carries on as before.
A test pins the first.
`tmuxKill` had no other caller and is folded into `killSession`.

`relaunch` drops what `tmuxKill` returns and launches anyway.
If the kill failed, tmux refuses the second session of that name, and the person reads "killed, but it did not come back up: duplicate session" about a session that is still running.

Carrying on when the session is already gone is worth keeping: the `worktree-created` hook runs between the check and the kill, and a session can end by itself meanwhile.
This is older than the branch.
