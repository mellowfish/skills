# Teammate PR mode — reviewing someone else's branch

A variant of both phases, used when the branch under review is a teammate's open pull request rather than the user's own work.
Read this alongside [`SKILL.md`](SKILL.md) and the phase file you are in; this file names only what changes, and everything it does not mention runs as written there.

**It is GitHub-only.** It is built on `gh` and GitHub's pending-review API; on another forge, review the branch in the ordinary mode and relay the findings by hand.

**How to tell:** the user names a PR number or a teammate, or the PR's author (`gh pr view <n> --json author`) is not the signed-in user (`gh api user --jq .login`).
When in doubt, ask.
Getting it wrong in one direction pushes a findings file onto a colleague's branch.

## What changes, and why

The branch is not the user's, so three shared rules turn around:

- **The findings file lives on a local-only branch that is never pushed.** The teammate's branch is theirs, and a findings file committed onto it is a commit they never asked for, landing on a PR they own.
- **A finding is resolved by a draft comment on a pending review, not by a code change.** The code belongs to the author, and the review is how the user speaks to them.
- **The user submits the review, and approves every comment before it lands.** Each comment goes out under the user's name to a colleague, so nothing reaches the PR, even as a draft, until the user has read that exact text.

## Generation

**Step 1: don't commit onto their branch.** Skip generation step 1.
Instead check out the PR's head, then cut the review branch from it:

```bash
gh pr view <n> --json headRefName,headRefOid,baseRefName
gh pr checkout <n>
git switch -c <headRefName>-review
git config branch.<headRefName>-review.pushRemote no-push   # a stray `git push` now fails loudly
```

A worktree for the review branch keeps it apart from whatever the user has checked out; the commands are the same inside one.

Then run `prepare --pr <n>` in generation step 2.
It refuses unless the current branch is `<headRefName>-review`, so a run can never start on their branch, and it warns when the `pushRemote` guard is missing.

- **The shas come from the PR.** `prepare` takes the base as the merge-base with the PR's own base branch (`baseRefName`, not always the default branch) and diffs against the PR head sha (`headRefOid`), never `HEAD` — the review branch is the PR head plus one commit of the review's own output.
- **A dirty tree is never swept in.** Whatever is uncommitted is not part of the teammate's PR, so it stays out of the diff and the review goes ahead without it.
- **The user's existing pending review is read for you.** `prepare` fetches it into the run's `context/prior/`, and the context stage turns each draft into a settled line, so no finding repeats a point the user has already drafted.
- The `pushRemote` guard is the structural half of "never pushed".
  The prose half is that no step in this mode runs `git push` at all.

**The findings file still goes where the planning doc says**, including inside the teammate's `planning/<ID>-<slug>/reviews/` folder when their branch has one.
It is committed only on the review branch, so it never reaches theirs.

**A calibration this review derives stays on the review branch too.** Say so at report-back.
It is the repo's missing file, not the PR's, and whether it goes up with the user's own next branch is the user's call.

**The waves' halves are drafts, then posting.** The merge stage reads this file: a wave's Decide half lists each finding's draft options (see "The draft is the decision" below) rather than the forks behind them, and its second half is adding the picked drafts to the pending review — so the wave header says that, not "every decision before any draft", which reads as a separate drafting pass.

**Step 4: the stamp lives in the findings file, always.** `prepare` sets `stamp-host: findings-file` in this mode.
Its label is `**PR #<n> review**`, naming the author's branch as usual.
The teammate's planning doc is theirs, and an entry in it could never leave this machine anyway.

**Step 5: commit locally, don't push.** Format the paths as generation step 5 says, then commit.
The first commit on the review branch is the review's own output and needs no ask.
Its message is `Code review of PR #<n>`, shaped the way the repo's commit messages are (with a tracker-ID tag, where they carry one).
Every later change is `git commit --amend --no-edit` on that same commit, whatever the repo's own rule, since the review branch is always the PR head plus one commit.
No `git push`, no compare URL.
Report the review branch's name in place of a URL.

## Burn-down — findings become comments

The per-finding loop in [`BURN-DOWN.md`](BURN-DOWN.md) still runs: one finding at a time, waves as the agenda, settled waves presented as one block.
What changes is the outcome of each decision.

**The choices for each finding are: comment (with a prefix), or drop.**
There is no fix, since the code is the author's.
A finding's **Lint rule** line goes into its draft as a `⏫` suggestion to the author, never a commit to their branch.
There is no defer or hand-off either: a `🤔` comment flags a follow-up outside the PR and hands it to the author, who owns where it goes.
With no deferrals, the deletion gate has nothing to guard.

### Comment prefixes

**Every comment opens with a prefix**, so the author reads its weight before its content: emoji, space, hyphen, space, then a lowercase start.
Where the repo's agent context defines its own review-comment convention, follow that instead; otherwise use these:

- `🚫 - ` — a blocker: actively broken, wrong behavior a user is likely to hit in normal use today.
- `⏫ - ` — an improvement the author should make in this PR.
- `❓ - ` — a question about intent (product behavior, "was this deliberate?").
- `🤔 - ` — a follow-up outside this PR: a parity gap, a pre-existing issue the review turned up, something for another owner.

Choosing between them:

- **"Should land before merge" is not `🚫`.** A latent defect nothing currently triggers, a missing test, and a cost-of-delay argument are all `⏫`; `🚫` blocks a teammate's merge, so spending it on a suggestion costs them.
- **Code shipped dark behind a flag the PR exists to turn on is judged as if the flag were on.**
- **A finding worded as a question gets `❓`**, even when it also suggests a fix.
- **This review's merge bar never decides the prefix.** The bar is the review's own ordering, stricter than what blocks a teammate; a pre-merge finding is often `⏫`.
- Pick the prefix while drafting, show it in the draft so the user approves the whole line, and flag a borderline `🚫` / `⏫` call so they can flip it.

### The draft is the decision

**Every option is a draft.** Each option for a finding carries its full comment text, prefix included, in the user's voice: short, direct, no narration of the author's effort.
Show the anchor (`path:line`) once per finding, above its options.
Where the fork is the prefix or the scope (`🚫` or `⏫`; both halves or one), each side is its own labeled draft, and dropping is its own label (`**A1**` post this draft, `**A2**` post that one, `**A3**` drop), so a batch of up to four findings' drafts is answered in one message (batch size is in [`BURN-DOWN.md`](BURN-DOWN.md)).
Never settle a finding's prefix or approach first and draft it afterwards: a separate drafting pass doubles every round trip, and users end up asking for the drafts by hand.
Three rules hold for every draft, because each was a draft a user had to stop:

- **A draft never commits the user to work.** A fix outside the PR belongs to its author or its owner, and the `🤔` names them; it never says "I'll get the backend forwarding it".
- **A defect that came from our own earlier comment is ours.** When the author did what a previous round asked and it fell short, the draft says the suggestion was wrong, not that the author's change was.
- **A follow-up reads as a reminder, and a defect is framed by what it gets wrong.** "This still reads X" rather than "you forgot X"; "the filter belongs here for correctness" rather than "a latent bug".

The user picks a draft, edits it, or drops the finding.
An approval covers the exact text shown.
If the user edits it, or asks for a combination of two drafts, show the merged text and get a yes before posting it.

**After approval, add the approved drafts to the pending review in one batch**, then verify the anchors landed.

**A draft that could not be posted stays Open**, its approved text quoted under an **Approved:** line in place of **Comment:**, and the stamp stays open until it lands.
"Commented" says the author can see it, and a completed stamp says the round is over; neither is true of a draft sitting in the findings file.

### Status handling

- **Commented:** `- **Status:** Commented ❓` (or `⏫` / `🤔` / `🚫`), with the posted text quoted under a **Comment:** line.
  The file then records what the author was actually told.
  Quote it one sentence per line, every line indented two spaces and opening with `>`, with no blank line before or after the quote — a shape markdown formatters leave alone:

  ```markdown
  - **Status:** Commented ⏫
  - **Comment:**
    > First sentence of the posted comment.
    > Second sentence.
  - **Where:** …
  ```

  Pasting the GitHub body as-is breaks it under a formatter that splits sentences onto lines: the continuations drop to column zero, out of the quote and the list item, and a blank line around the quote makes the list loose, so every bullet gets spaced apart.
  One review took a hand re-indent of about 30 quotes.
  Any other multi-sentence list line, such as a round note on a Status line, indents its continuation sentences two spaces.

- **Dropped:** `- **Status:** Dropped`, with a **Resolution:** line saying why.
  This is burn-down's Reject, and the reasoning matters for the same reason: a second pass must not re-file it.

**Completing the stamp:** list each finding with its prefix in the resolution notes, and add one line stating the verdict the review implies — **Request changes** if any comment carries `🚫`, **Approve** otherwise, even on a later round after an earlier Request changes.

**Report the verdict and stop.** The user submits the review, choosing the event themselves, in the GitHub UI.
Never pass `event`, call the submit endpoint, run `submitPullRequestReview`, or run `gh pr review`.

## The pending review

There is at most one pending review per user per PR, so first check whether the user already has one:

```bash
gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id reviews(states:PENDING,first:1){nodes{id author{login} comments(first:100){nodes{path line body}}}}}}}' -f o=<owner> -f r=<repo> -F n=<n>
```

- **None:** create it with `gh api repos/<owner>/<repo>/pulls/<n>/reviews` and a `comments` array, with **no `event` field**.
  Leaving `event` out is what keeps the review pending.
- **One exists:** add to it with the `addPullRequestReviewThread` mutation, passing its `pullRequestReviewId`.
- **Never edit or delete a draft the user wrote.** If an approved comment overlaps one of theirs, say so before adding it rather than posting both.

**Every comment anchors to a line inside a diff hunk.**
None are top-level, and the review body stays empty.
A file-wide or class-wide point anchors to the top of that file or class.
Code the PR didn't touch is cited in the comment body, since it can't be an anchor.
Verify the anchors through GraphQL (`line`, `diffHunk`).
The REST listing reports `line: null` for pending comments.

## Follow-up rounds after the author pushes

"Check the latest commits and comments", "are our issues resolved", "did the fixes land" — a follow-up round checks the author's response to the comments already submitted.
It is not a fresh review, and it starts from the existing findings file, not from generation.

**1. Move the review branch onto their new head.** The review branch is always the PR head plus one commit:

```bash
gh pr view <n> --json headRefOid          # their new head sha
git fetch origin pull/<n>/head
git rebase --onto <headRefOid> HEAD~1
```

This works the same whether the author stacked a commit or force-pushed an amend, and for a pull request from a fork, whose branch is not on `origin`.

**2. Read the threads, with their replies and resolution state:**

```bash
gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:20){nodes{author{login} body}}}}}}}' -f o=<owner> -f r=<repo> -F n=<n>
```

**3. Check every commented finding against the new head**, and give each one outcome:

- **Fixed** — as asked, or by a route that answers the comment as well.
- **Partial** — part of the ask landed; say which part did not.
- **Regressed** — the fix landed and opened something new.
- **Answered** — the author replied with a reason and no change, and the reason holds.
- **Not attempted** — no change and no reply.

Check against the code, not the author's reply; a reply can claim more than the commit does.
With more than a handful of threads, hand the checks to subagents in batches by file, the way generation batches the sweep, so the code stays out of your context.

**4. Draft replies only where a fix was attempted and fell short** — Partial, Regressed, or an Answered whose reason does not hold.
Reply on the finding's own thread, never as one summary comment.
A thread the author has not touched gets no reply this round; the open thread already says it.
A Fixed thread needs nothing.
Replies follow "The draft is the decision": every option is a full draft with its prefix, approved word for word, added to a pending review the user submits (`addPullRequestReviewThreadReply` with that review's `pullRequestReviewId`).
With no pending review open, create one first with `addPullRequestReview` on the pull request's node id and its new head sha, with no `event`, which keeps it pending.

**A reply on a thread the author resolved needs that thread reopened**, or it lands hidden under the fold.
Reopening (`unresolveReviewThread`) is visible to the author immediately, unlike a pending reply, so it is part of the approved draft and runs only after the user's yes.

**5. Record the round.** Append the outcome to each finding's Status line (`Commented 🚫 · round 2: Partial — the null check landed, the migration half did not`), add a round line to the stamp with the tally and the round's verdict (`Round 2 at <time>: 5 fixed, 1 partial, 1 regressed — Request changes`), and amend the review branch's one commit.
The verdict counts only what is still open: **Request changes** if this round's replies or a Not attempted thread still carry `🚫`, **Approve** otherwise; a `🚫` the author fixed no longer counts.

**When the push also adds new work** beyond the fixes, review that work with a second-pass findings file, following the naming rule in [`SKILL.md`](SKILL.md), with its own stamp.
It runs on the existing review branch, never a new one, and lands in that branch's one commit beside the first pass:

1. **Be on the review branch, moved onto the new head** (step 1 above).
   `prepare --pr` refuses any other branch, and it reads earlier passes from this branch's commit, since the PR head never holds them.
   When the first pass's worktree is gone, recreate one on the kept branch (`git worktree add <path> <headRefName>-review`) and start the session there.
2. **Take the last reviewed head** from the latest pass's stamp — the `head was` sha on its `Ran against` line.
   A follow-up round's line doesn't count; it checked the comments, not the new work.
3. **Check it is still in the PR's history:** `git merge-base --is-ancestor <last-reviewed-head> <headRefOid>`, with the sha step 1 fetched.
   - **It is:** `prepare --pr <n> --base <last-reviewed-head> --output <the second-pass name>`, which diffs just the commits since.
   - **It isn't** — the author amended or rebased — so no range holds only the new work, and `--base` would quietly widen the diff to wherever the two histories meet.
     Leave `--base` off and re-review the whole PR: `prepare --pr <n> --output <the second-pass name>`.
     Say at report-back that it was a full re-review.
4. **Commit as generation step 5 says**, amending the review branch's one commit.

The context stage hands every earlier pass's outcomes to the reviewers, which is what keeps the pass from re-filing a dropped finding or faulting the author for doing what our own comment asked — and what makes a full re-review affordable.

**When the PR merged with findings still open**, the PR takes no more comments.
Each open finding is either dropped, with its reason, or becomes the user's own follow-up work: a new branch of the user's own, burned down in the ordinary own-branch mode.
The findings file stays on the review branch; it does not move onto the follow-up branch, which carries only the fixes.

## Cleanup

**Keep the review branch.** A review branch, findings file and all, is the record of a past review, so never delete or propose deleting one — not when the PR merges, not when it closes.
Only the worktree it was checked out in is disposable; remove that once the PR merges or closes, and leave the branch where it is.
