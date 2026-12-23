# reap-self — Code Review

Review of the committed work on `reap-self` (base `2d5e7b1`, on `origin/main`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Sibling to [README.md](../README.md).

**Calibrated against:** `.ai/review-calibration.md` — scripts fail loudly and are rerun, but steering text fails silently, installed copies are not recalled, and what `spawn` destroys (commits no ref holds, a worktree under a running session) is a hand repair.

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

One finding is High: a detached worktree skips the question that protects unmerged commits.
The rest are ways the reaper can misread the session's turn, a branch flag that reaches further than the yes behind it, and gaps in reporting and tests.
Findings 2 and 3 are confirmed in the code but rest on transcript shapes nothing in the repo records, so each names the transcript that would settle it.

---

## Burn-down waves

The numbered findings below are in severity order.
**This section regroups them into waves for burn-down** — batches that share a file, a decision, or both.

Each wave runs in two halves: **every decision in the wave gets made before any edit in the wave is started.**
Waves run in group order by default; within a group they can be taken in any order, in separate sessions.
A wave is batching, not bulk acceptance — any finding can still be rejected or deferred on its own.

**Each group leads with its settled fixes** — the findings whose `Decision` line reads `None needed`.
Those waves have no Decide half; they are still worked one at a time and can still be rejected.

**The merge bar: everything through Wave 3 lands before this merges.**
Those waves hold every way found for a reap to destroy or kill something the person did not agree to, and installed copies are not recalled.
Later waves may still land in the initial PR; the bar is what must, not what may.

### Pre-merge blockers

#### Wave 1 — settled fixes

No decisions in this wave.

- [6](#6-no-test-covers-a-new-turn-that-arrives-during-the-reapers-last-check) — add one fake-machine case that queues a message during the reaper's last check.

**Then edit:** land it before Wave 3, which changes the code it exercises.

#### Wave 2 — what a reap may delete

Findings [1](#1-a-detached-worktree-is-reaped-with-no-question-losing-commits-no-ref-holds) (High), [4](#4-one-branch-deletion-flag-applies-to-every-worktree-named-in-the-call), [5](#5-the-cleanup-guide-says-an-unarchived-session-leaves-a-dead-entry-which-fact-13-contradicts), and [Q1](#q1-should-the-calibration-except-a-branch-deletion-the-person-confirmed).
Findings 1 and 4 and Q1 ask how far a person's yes reaches when commits are about to lose their last ref; finding 5 rides along because it edits `cleanup.md`, as finding 1 does.
Finding 4 is here on the cost of changing it later: once the flag has shipped, narrowing it breaks calls that rely on the wide form.

**Decide:**

- **Detached commits** — refuse, naming the commit and the `git branch` command that saves it, or make it a question that a flag answers.
  Recommend refusing: it matches `resume`, needs no new flag, and naming a branch is one command the session can run.
- **Plain `reap`** — put the guard in the shared code so both forms get it, or in `--self` only.
  Recommend shared, since the loss is the same.
- **`--delete-branch` with several names** — refuse it, or document that it covers them all.
  Recommend refusing, which makes the over-wide yes impossible to express.
- **The session-list paragraph in `cleanup.md`** — correct both lines, or only the one that states the wrong rule.
  Recommend both, since the first still implies that only archiving removes an entry.
- **[Q1](#q1-should-the-calibration-except-a-branch-deletion-the-person-confirmed)** — whether the calibration says a confirmed deletion is not the High case.
  Recommend yes, in one clause.
- **[Q3](#q3-should-reap-take-only-one-worktree-per-call)** — whether `reap` stops taking several names; raised during burn-down.

**Then edit:** the shared detached check in `reap.ts` first, then `check` in `self-reap.ts`, then the flag refusal in `cli.ts`, then the help, `SKILL.md` and `cleanup.md` once for all three.

#### Wave 3 — what counts as the turn being over

Findings [2](#2-a-stop-hook-that-sends-the-session-back-to-work-leaves-its-turn-reading-as-ended), [3](#3-a-message-queued-just-before-the-hand-off-does-not-cancel-the-reap).
Both are `turnSince` reading a transcript as "ended" while the session is still in use, and both rest on record shapes to confirm against a real transcript first; if a transcript shows the shape does not occur, reject that finding.

**Decide:**

- **Stop hooks** — reset on the hook's feedback record only, or also hold out for `turn_duration` after an `end_turn`.
  Recommend both if a real transcript shows `turn_duration` is written only after the hooks finish.
- **Queue activity** — treat every `queue-operation` after the mark as a new turn, or only the ones that take a message off the queue.
  Recommend every one, which follows the function's own rule that doubt reads as a new turn.

**Then edit:** look at a real transcript for each shape, then change `turnSince` once for both, with a unit case per shape.

### Post-merge cleanup

#### Wave 4 — settled fixes

No decisions in this wave.

- [12](#12-no-test-covers-a-second-self-reap-while-one-is-waiting) — make the fake tmux refuse a duplicate name, then add the case.

**Then edit:** the fake first, then the case.

#### Wave 5 — how a self-reap says it did not happen

Findings [7](#7-a-self-reap-run-outside-a-tool-call-waits-instead-of-refusing), [8](#8-the-command-can-exit-0-when-the-reaper-gives-up-between-its-two-file-checks), [9](#9-a-reaper-that-dies-without-a-word-leaves-no-log-line).
All three are the command half, `reapSelf`, failing to report a reap that did not happen, or reporting it late or with the wrong cause.

**Decide:**

- **A typed self-reap after a dry run** — also keep `-n` calls from matching the mark, or refuse only when nothing matches and say so in the comment.
  Recommend the second: what remains ends in a cancellation or a timeout, not a wrong reap in the ordinary case.
- **The two file checks** — look for the result again once the job is gone, or read the job before the result.
  Recommend the second look, which matches the loop's other exit.
- **The missing log line** — log from the command only, or also move the reaper's first reads inside its `try` so a throw records its reason.
  Recommend the command only, covering a reaper that never started as well as one that died.

**Then edit:** 8 and 9 together, since they sit in the same function, then 7.

#### Wave 6 — what the dry run and the reaper know

Findings [10](#10-a-self-reap-dry-run-can-call-a-merged-branch-unmerged), [11](#11-the-reaper-lacks-the-gh-credentials-the-first-checks-used), and [Q2](#q2-should-the-plan-record-that-the-reaper-passes-force).
In both findings one half of the flow judges the branch with less information than the other.

**Decide:**

- **Stale origin on `-n`** — have the skill text fetch before each dry run, or let the dry run fetch.
  Recommend the text, in all three places that run `-n`, which leaves `-n` writing nothing.
- **`gh` credentials** — carry the first verdict while the branch has not moved, pass the variables along, or document the limit.
  Recommend carrying the verdict, since it hands no secret to another process.
- **[Q2](#q2-should-the-plan-record-that-the-reaper-passes-force)** — whether the plan should record the change.
  Recommend a one-line note, or nothing if the plan closes out first.

**Then edit:** the skill text, then the hand-off in `self-reap.ts`.

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. Should the calibration except a branch deletion the person confirmed?

- **Status:** Answered
- **Resolution:** yes, narrowly, in [review-calibration.md](../../../.ai/review-calibration.md): only an unmerged branch the person was told about and agreed to delete is excepted, and commits lost any other way stay High.
- **Bears on:** [finding 1](#1-a-detached-worktree-is-reaped-with-no-question-losing-commits-no-ref-holds), [finding 4](#4-one-branch-deletion-flag-applies-to-every-worktree-named-in-the-call)

`.ai/review-calibration.md` rates "a branch deleted while no ref still holds its commits" High with no exception.
Decision 0001 now allows exactly that once the person has said yes, through `--delete-branch`.
If the calibration stays as it is, a later review may file the agreed behaviour as High; if it says that only an unconfirmed deletion counts, findings 1 and 4 still stand, since neither deletion was agreed to.

### Q2. Should the plan record that the reaper passes force?

- **Status:** Answered
- **Resolution:** yes: the plan README's "The shape", step 4, now says the reaper passes `--force` and why.
- **Bears on:** the plan README's "The shape", step 4

The plan says the reaper "runs the normal `reap` without `--force`".
`selfReaper` calls `reapWorktrees` with `force: true`, and its comment explains why: the waiting command keeps the session `busy`, so the busy check would always refuse.
The checks that `force` skips are otherwise covered, since `check` tests registration itself and the transcript says whether the turn is over.
The review could not tell whether the change was agreed; if it was, only the plan's wording is out of date.

### Q3. Should reap take only one worktree per call?

- **Status:** Answered
- **Resolution:** yes: `reap` refuses more than one `--label` or `--path`, and `reapTarget` and `reapWorktree` in [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) take one target.
  The reason is in [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md), and the help and skill text say so.
- **Bears on:** [finding 4](#4-one-branch-deletion-flag-applies-to-every-worktree-named-in-the-call)

Raised during burn-down.
`--label` and `--path` repeat on `reap`, though its help and `cleanup.md` both say each worktree is judged on its own.
With `--self` taking the routine case, the need to name several at once is mostly gone.
Refusing more than one would make finding 4's flag check unnecessary.

---

## 1. A detached worktree is reaped with no question, losing commits no ref holds

- **Severity:** High
- **Effort:** Medium
- **Decision:** refuse a detached HEAD that no ref contains, or make it a question answered by a flag as an unmerged branch is; and whether plain `reap` gets the same guard
- **Status:** Fixed
- **Resolution:** `detachedHead` in [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) asks git whether a branch, tag or remote-tracking ref holds the commit, and both forms use it.
  When none does, `--self` refuses before anything is killed, and plain `reap` keeps the worktree and locks it again; each prints the `git branch` command that saves the commit.
  An unreadable branch stops the reap the same way.
  `Check` has its own detached case carrying the commit, which the last check compares again.
  The help, `SKILL.md` and `cleanup.md` state the rule; tests cover a held, an unheld and a moved commit.
- **Where:** [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `check` (line 112), `selfReaper` (line 259); [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — the header's list of guards (lines 12-21), `noBranch` (line 192), `removeWorktree` (lines 333 and 359), `reapWorktrees` (line 504, a worktree with no session); [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — "A detached worktree has no branch to delete" (line 177), `--self` (lines 184-195); [SKILL.md](../../../skills/spawn/SKILL.md) — "A worktree session reaping itself", step 1; [cleanup.md](../../../skills/spawn/references/cleanup.md) — "git's refusal is a backstop" (line 49); [reap.test.ts](../../../skills/spawn/scripts/test/reap.test.ts) — "of a detached worktree is not looked for" (line 240)

`check` returns `{ main, br: "", tip: "" }` as soon as `noBranch(br)` holds, before any merged check.
A session that ran `git checkout --detach` or `git checkout <sha>` and then committed, or that stopped partway through a rebase with a clean tree, therefore passes every guard.
The session is killed and `git worktree remove` succeeds, since git does not refuse a clean detached worktree.
That also removes the worktree's HEAD and its reflog, the last things naming those commits.
Nothing is asked, no commit id is printed, and the log stays empty because `unmerged` is unset.
The dry run says only "detached — no branch to delete", which reads as nothing to lose.

Decision 0001 makes unmerged commits a question first, `resume` refuses this same state and names the `git branch` command that saves it, and `reattach.md` warns that such commits "may be reachable from nowhere else".
Getting there takes an unusual session; it is High because the calibration rates commits no ref holds as a hand repair, here with no id to look for.
Plain `reap` had the gap before this branch, but `--self` is offered as the routine end of a session.
`noBranch` also accepts `?`, an unreadable branch, which should stop the self-reap rather than pass.

Fix direction: when detached, ask git whether any ref contains HEAD, so a worktree with a branch on its commit (what archiving a Desktop pane leaves) still passes.
If none does, stop and name the commit.
Give `Check` a distinct detached case that carries the commit, so "no branch" cannot read as "nothing to lose", and compare that commit again at the last check.
The last check compares branch names only, so a detached HEAD that moved after the hand-off looks unchanged there.
State the rule in the help and in step 1, and correct `cleanup.md`, which counts on a refusal git does not make for a clean worktree.
Cover a contained and an uncontained HEAD on the fake machine; the existing `reap` test pins the silent removal and needs splitting the same way.

---

## 2. A Stop hook that sends the session back to work leaves its turn reading as ended

- **Severity:** Medium
- **Effort:** Small
- **Decision:** reset `ended` on the hook's feedback record only, or also wait for `turn_duration` after an `end_turn`; first confirm it from the transcripts of a session whose Stop hook blocks once and of one whose Stop hook runs for more than three seconds, reading the records between the `end_turn` and the next assistant record
- **Status:** Fixed
- **Resolution:** `turnSince` in [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) now counts a turn as over only at its `turn_duration` record, never at the reply's `end_turn`.
  A throwaway session on 2.1.357 with a Stop hook that took 8 seconds and blocked once confirmed the shape: the feedback is an `isMeta` `user` record, and `turn_duration` came only after the last hook.
  In 400 recent transcripts, 1,376 of 1,377 finished terminal turns had one; without one the reap times out.
  Recorded in fact 14, with a unit case per step.
- **Where:** [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) — `turnSince` (lines 561-567) and its comment (lines 544-550); [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `QUIET_MS` (line 48), `selfReaper` (lines 240-245 and 261); [claude-code.test.ts](../../../skills/spawn/scripts/test/claude-code.test.ts) — "is running again when a hook sends the session back to work" (line 405); [environment-facts.md](../../../skills/spawn/references/environment-facts.md) — fact 14 (line 67)

`turnSince` reads a turn as ended on `end_turn` alone, and `if (!r.isMeta) ended = false` leaves it ended across a meta record.
When an installer's Stop hook blocks, the `end_turn` reply is already written and the hook's feedback follows, as far as is known as an `isMeta` `user` record.
The session is working again, but the next assistant record appears only once the model has produced something, often more than three seconds later.
The reaper sees "ended" for `QUIET_MS`, sees it again at the last check, and kills the session mid-turn.
A Stop hook that is still running, such as one that runs the tests, opens the same gap.
The existing test covers a hook only after the next assistant record has landed.

Uncommitted edits still stop the reap at the last check, so the cost is a working session and its worktree rather than lost edits.
The record shape comes from general knowledge of the format; `environment-facts.md` does not record it.

Fix direction: resetting on the feedback record covers the first case, and its worst outcome is a timeout.
The still-running hook needs `turn_duration`, which fact 14 says follows an `end_turn`; waiting for it is safe only if every turn writes one.

---

## 3. A message queued just before the hand-off does not cancel the reap

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** treat any `queue-operation` after the mark as a new turn, or only the ones that take a message off the queue; first confirm it from the transcript of a message sent while the session is generating a tool call, reading the records after that call's result
- **Status:** Fixed
- **Resolution:** any `queue-operation` after the mark is a new turn, and so is a `queued_command` attachment.
  Real transcripts confirmed mid-turn delivery and showed the attachment can be the only trace after the mark, because the `remove` may come before the tool call; the write-up's fix alone would have missed that.
  Recorded in fact 14, with unit cases.
- **Where:** [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) — `turnSince` (line 560) and its comment (lines 545-550), `turnMark` (line 521); the promise is repeated in [SKILL.md](../../../skills/spawn/SKILL.md) — "Any message from them before the session goes cancels it" (line 201), [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — `--self` (lines 188-189), [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — the header (line 13) and the hand-off message (line 184), [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "Any new turn cancels a self-reap" (line 96)

The mark sits just past the tool call that launched the command, so a message queued while that call was being generated is recorded before the mark and never read.
If the message waits for the next turn, its `user` record cancels the reap as intended.
If Claude Code hands it to the running turn at the next tool result, what follows the mark is a removal from the queue and an attachment, and `turnSince` ignores both.
The session can answer "all right, I will leave it" and end its turn, and that end triggers the reap.

The writer is a person who has just read "about to reap" and objects, or another session.
`SKILL.md` promises that "any message from them before the session goes cancels it", and with `--delete-branch` the objection may be about unmerged commits.
The mid-turn delivery shape should be checked against a real transcript first.

Fix direction: count queue activity of any kind after the mark as a new turn.
That errs towards cancelling, which is the rule the function's comment already states.

---

## 4. One branch-deletion flag applies to every worktree named in the call

- **Severity:** Medium
- **Effort:** Small
- **Decision:** refuse `--delete-branch` with more than one `--label` or `--path`, or document that it covers every name in the call
- **Status:** Fixed
- **Resolution:** [cli.ts](../../../skills/spawn/scripts/lib/cli.ts) refuses more than one `--label` or `--path` on `reap` whatever the flags, with a test, so one yes cannot reach a second branch; see [Q3](#q3-should-reap-take-only-one-worktree-per-call).
- **Where:** [cli.ts](../../../skills/spawn/scripts/lib/cli.ts) — `case "reap"` (lines 522-539) and the reap flag checks (lines 339-354); [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — lines 20-22 and `--delete-branch` (lines 180-182); [SKILL.md](../../../skills/spawn/SKILL.md) — the `reap` bullet (line 181); [cleanup.md](../../../skills/spawn/references/cleanup.md) — dispositions (lines 50-54)

`--label` and `--path` repeat, and `cli.ts` passes one branch choice to `reapWorktrees` for all of them.
An agent cleaning up several worktrees may run `sessions reap --label a --label b --delete-branch` after the person said yes about `a`.
That also deletes `b`'s branch if it is unmerged, including one that an earlier `-n` called merged or that has gained commits since.
The skill asks about one branch and `cleanup.md` asks per worktree, so nothing warns an agent that batches the approved reaps.

The output prints each deleted branch's last commit, so the work is recoverable while git still has it, which keeps this at Medium.
It is pre-merge because refusing later would break calls that rely on the wide form.

Fix direction: refuse the flag beside the other `reap` flag checks when more than one worktree is named, so the over-wide yes cannot be expressed.
A line of documentation leaves it possible.

---

## 5. The cleanup guide says an unarchived session leaves a dead entry, which fact 13 contradicts

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** correct both lines of the paragraph, so that killing a registered session is also said to clear its entry (fact 13), or only line 69, limiting it to a session killed before it registered (fact 6)
- **Status:** Fixed
- **Resolution:** both lines of the paragraph in [cleanup.md](../../../skills/spawn/references/cleanup.md) corrected, pointing at facts 13 and 6.
- **Where:** [cleanup.md](../../../skills/spawn/references/cleanup.md) — "The app's session list is a third layer" (lines 67 and 69)

Line 69 reads "Only a session stopped *without* being archived first leaves an entry nothing on disk can clear; say so once in that case."
Line 67 says "Archiving is what removes the entry", which implies that nothing else does.
Fact 13, added on this branch, records three registered sessions, none archived by hand, whose entries all left the desktop sidebar and the mobile list when they were killed.
Step 4 of the self-reap in `SKILL.md` relies on that.
An agent that reads `cleanup.md` and then reaps an unarchived session tells the person that a dead entry will stay and cannot be cleared, which is wrong.
Two contradicting instructions with a recoverable result are Medium under the calibration.

---

## 6. No test covers a new turn that arrives during the reaper's last check

- **Severity:** Medium
- **Effort:** Small
- **Decision:** None needed — add one fake-machine case that queues a message while the reaper's last check runs, and expect a cancellation with nothing killed
- **Status:** Fixed
- **Resolution:** a case in [self-reap.test.ts](../../../skills/spawn/scripts/test/self-reap.test.ts) queues a message as the reaper's own `git fetch` runs; it fails when the second look at the transcript is removed.
- **Where:** [self-reap.test.ts](../../../skills/spawn/scripts/test/self-reap.test.ts) — `reap` in `setup` (line 45), "comes back to the session" (line 256); the behaviour is in [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `selfReaper` (line 261)

Decision 0002 says any new turn between the hand-off and the kill cancels.
The last check can run a `git fetch` and a `gh pr list`, which take seconds on a real machine, and line 261 reads the transcript again afterwards for that reason.
The harness lets the world change only during a sleep, so no test puts a message in that window.
Someone tidying the final checks could plausibly drop the second `turn()` as a repeat of the loop's answer; the suite would stay green, and a message sent in those seconds would be killed with its session.

Fix direction: have the reaper's own `git fetch` append the queued record, and assert the outcome rather than the order of calls.
The branch has to be merged on origin rather than in the main checkout's HEAD, since the latter never fetches, and the command's own earlier fetch must not trigger it.

---

## 7. A self-reap run outside a tool call waits instead of refusing

- **Severity:** Low
- **Effort:** Small
- **Decision:** return undefined from `turnMark` when no call matches and have `reapSelf` refuse, accepting that an earlier dry run still matches, or also leave `-n` calls out of the match
- **Status:** Fixed
- **Resolution:** `turnMark` answers undefined when no call matches, and `reapSelf` refuses, telling the person to ask the session instead.
  What counts as the call is now `runsSelfReap` in [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts), which reads the shell command alone and leaves dry runs out, so a typed command after the skill's own `-n` is refused too.
  `-n` itself no longer needs a mark.
- **Where:** [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) — `turnMark` (line 524, and its comment at lines 509-510), `ran` (line 527); [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `reapSelf` (lines 140-151, with the refusal text at line 148); [index.ts](../../../skills/spawn/scripts/lib/harness/index.ts) — `turnMark`'s comment (lines 103-106); [claude-code.test.ts](../../../skills/spawn/scripts/test/claude-code.test.ts) — the `after` helper (line 393)

A person who types `!sessions reap --self` in the session runs the command with no assistant tool call behind it.
With no matching call the mark falls back to the end of the file.
The command promises a reap, then either waits out the five minutes or reports a cancellation, and both name the wrong cause.
The comment says the fallback "can only make the caller wait in vain", which is not quite true: if another turn is running when the mark is taken, its end reads as the end of the marked one and the session is reaped.

`reapSelf` already refuses an undefined mark, so returning undefined covers a session with no matching call.
The refusal has to move after the dry-run branch so `-n` still works, and its message has to cover a missing call as well as an unreadable transcript.
It does not cover a command typed after the skill's own `sessions reap --self -n`: `ran` matches that earlier call, so the mark is stale and the command still waits or reports a cancellation.
Leaving `-n` calls out of the match closes that too, at the price of a second condition in `turnMark`.
The `after` helper relies on the fallback and needs a matching call in its fixture.

---

## 8. The command can exit 0 when the reaper gives up between its two file checks

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** look for the result once more when the job file is gone, or read the job before the result; either way correct the comment above the check
- **Status:** Fixed
- **Resolution:** the result file is gone: the reaper writes why it gave up into the job file, in one atomic write, so in [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) a missing job can only mean the session was killed.
  The command also asks whether the reaper is running before it reads the job, so what it then reads is the reaper's last word.
- **Where:** [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `reapSelf` (lines 188-195, with the comment at line 194), `giveUp` (lines 228-233)

The loop looks for the result file, then for the job file.
`giveUp` writes the result and then removes the job, so if both happen between the two looks, the command takes the missing job as a completed reap and returns 0.
The session is woken with no `NOT REAPED` line and no reason, although decision 0003 has it say when a reap did not happen.
The window is very small, hence Low, but the loop's other exit already re-checks for this reason and this one does not.

`giveUp` writes the result before it removes the job, so a look at the result made after the job is seen missing is conclusive, and both options work.
The comment says a missing job means the session was killed, which is untrue when the reaper gave up.

---

## 9. A reaper that dies without a word leaves no log line

- **Severity:** Low
- **Effort:** Small
- **Decision:** log from the command only, where it reports a reaper that died or never started, or also move the reaper's first reads inside its `try` so a throw records why
- **Status:** Fixed
- **Resolution:** the command in [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) logs a reaper that stopped without a word and one that tmux could not start, with a test for each.
  The log says only that it stopped, not why.
- **Where:** [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `reapSelf` (lines 180-183 and 196-201), `selfReaper` (lines 222-226); the promise is in [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — `--self` (lines 193-195)

The help promises a line in `self-reap.log` for a self-reap that failed, and decision 0004 says the same.
`selfReaper` reads its job and the machine before it enters its `try`, so a throw there, or a killed `sessions-reaper-` session, ends it without logging.
Only the command knows, and it prints `NOT REAPED` without logging either.
The same goes for a reaper that tmux could not start, which the command refuses with no log line.
The session still reports it, so what is lost is the trace of the failure that is hardest to explain afterwards.
The existing test, "says so when the reaper dies without a word", can assert the line.

Logging from the command covers both cases, but for a throw it can say only that the reaper stopped.
Widening the `try` would record the reason, though logging there needs the config before `fresh` has built a context.
A guard's refusal stays out of the log on purpose, and a test asserts that.

---

## 10. A self-reap dry run can call a merged branch unmerged

- **Severity:** Low
- **Effort:** Small
- **Decision:** have the skill text run `git fetch origin` before each `reap -n`, or let the dry run fetch
- **Status:** Fixed
- **Resolution:** `reap -n` fetches `origin/<default>` as the real run does, in [reap.ts](../../../skills/spawn/scripts/lib/reap.ts), so no agent has to remember to.
  This reverses the dry run's "fetches nothing" rule for `reap` alone; the help says so.
- **Where:** [SKILL.md](../../../skills/spawn/SKILL.md) — "A worktree session reaping itself", step 1 (lines 189-192), the `reap` bullet (lines 181-182); [cleanup.md](../../../skills/spawn/references/cleanup.md) — the survey block (lines 26-32); [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — `--self` (lines 191-192); [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `check` (line 115); [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — `onDefault` (lines 173-183), `mergedPrVerdict` (lines 131-154)

A PR updated with GitHub's "Update branch" button before merging has a merged head that is not the local tip.
The verdict then compares paths with `origin/<default>` as last fetched, which predates the merge, and `-n` refuses with "branch x is not merged".
Step 1 has the session tell the person that the branch is not merged and ask whether to delete it, just after they said the PR merged.

The real run fetches first and would have passed without a question, so nothing is lost whatever the answer.
The cost is a wrong statement and a needless question in the ordinary after-a-merge flow.
The help says a dry run judges origin as last fetched, but its `--self` entry and the skill's step do not.
Plain `reap -n` has the same gap in the `reap` bullet and in the cleanup survey, whose `git log origin/<default>..HEAD` line also reads an unfetched origin.

---

## 11. The reaper lacks the gh credentials the first checks used

- **Severity:** Low
- **Effort:** Small
- **Decision:** carry the command's merged verdict to the reaper while the branch has not moved, pass the `gh` variables by a route that keeps tokens off the command line, or document that `gh` must work from the tmux server's environment
- **Status:** Rejected
- **Resolution:** the setup it needs, `gh` working only through a variable the tmux server lacks, is unlikely enough not to carry code for; `gh auth login` works in both halves.
  When it does happen nothing is lost, and the session says why it was not reaped.
- **Where:** [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `reapSelf` (lines 161-167, comment included), `selfReaper` (line 257); [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — `mergedPrVerdict` (line 109), `onDefault` (lines 176-180), `deleteBranch` (line 254); [self-reap.test.ts](../../../skills/spawn/scripts/test/self-reap.test.ts) — "starts the reaper outside the worktree, with the PATH the checks used" (line 112)

The comment says that what the checks relied on goes along, but only `PATH`, `SESSIONS_*` and the account variable do.
An installer whose `GH_TOKEN`, `GH_HOST` or `GH_CONFIG_DIR` comes from Claude's settings `env`, or from a profile changed after the tmux server started, has `gh` working in the command and failing in the reaper.
For a squash-merged PR the verdict depends on `gh pr list`, so the command passes and the last check then refuses with "not merged (unmerged commits; gh pr list failed)", every time.
The reaper's `git fetch` lacks any credential or proxy variables in the same way, and its failure is ignored, so the last check then judges a stale origin.
Nothing is lost and the refusal is reported, so this is Low.

Adding the token to `envWords` is the obvious patch and the wrong one, since those words are visible in the process list.
A branch that was merged at a given commit is still merged while its tip is that commit, so the job can carry the verdict instead; `deleteBranch` judges the branch again and would need it too.

---

## 12. No test covers a second self-reap while one is waiting

- **Severity:** Low
- **Effort:** Small
- **Decision:** None needed — make the fake's `new-session` refuse a name already running, then add a case for a second `reap --self` while the first waits
- **Status:** Fixed
- **Resolution:** the fake's `new-session` refuses a name already running, and a case in [self-reap.test.ts](../../../skills/spawn/scripts/test/self-reap.test.ts) runs a second self-reap while the first waits.
- **Where:** [self-reap.test.ts](../../../skills/spawn/scripts/test/self-reap.test.ts) — "refuses up front, with nothing killed" (line 122); [machine.ts](../../../skills/spawn/scripts/test/machine.ts) — `new-session` (lines 299-306); the behaviour is in [self-reap.ts](../../../skills/spawn/scripts/lib/self-reap.ts) — `reapSelf` (line 154)

The "already waiting to reap it" refusal protects the first reap, and no test reaches it.
Dropping it is a plausible edit, because `tmux new-session` already refuses a duplicate name.
Without it, the second call overwrites the first's job file, tmux refuses the duplicate, and the failure path deletes that file.
The first command then finds its job gone and exits 0, so if that reap is later cancelled nobody is told.
The fake hides this, since its `new-session` replaces the running entry and succeeds where tmux fails.

The case should assert that the second call is refused, that the first job file is unchanged and that nothing was killed.
