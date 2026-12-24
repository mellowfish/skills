---
name: branch-review
description: >-
  Code-review the current branch with subagents into a numbered findings file (`-code-review.md`) in the repo's planning folder, then burn those findings down wave by wave, in batches of up to four, in later sessions. Use when the user asks to "review this branch", "do a code review", "review the work on this branch", "review and drop findings in planning", or to "work through / burn down the review findings" / "next finding" — including on a teammate's PR ("review PR #123", "review <teammate>'s PR") and for a follow-up round on that PR ("check the latest commits and comments", "are our issues resolved"). Distinct from the built-in `/code-review`, which prints inline — this one produces the findings file the user keeps beside the plan and then works down.
---

# Branch review → planning-folder findings file

Review the committed work on the current branch and write the merged findings to a **new `-code-review.md` file** in the repo's `planning/` tree — in the plan folder's `reviews/` subfolder when the work has a plan folder (`planning/<ID>-<slug>/README.md`, the shape the `planning` skill lays out), otherwise beside a flat planning doc, or under `planning/` when there is none.
This is the file-producing review the user runs after an implementation branch settles — not the built-in `/code-review`, which prints inline.

**It needs the `review` plugin enabled**, which supplies the four subagents (spawned as `review:review-context`, `review:code-reviewer`, `review:review-merger` and `review:finding-sweeper`) and the hook that fences what they may write.
A copy of this folder alone has neither, and generation refuses to spawn an agent until it has seen the fence fire.
Its scripts need Node 22.18 or later and `git`; teammate mode also needs `gh`.

**The repo's own context wins.** Before committing, pushing or opening a pull request, check the repo's agent context (`AGENTS.md`, `CLAUDE.md` and what they import) for how its branches are committed and published; where it speaks, follow it over the defaults below.

## The two phases — read the one you need

The phases usually run in different sessions.
This file holds only what both share; each phase's mechanics live in its own file, so a burn-down sitting doesn't load the fan-out machinery and vice versa.

1. **Generation** — review the branch, write the findings file, open the stamp.
   **Read [`GENERATION.md`](GENERATION.md)** — including for a "quick" review, which is its light review: one reviewer, the same gates.
2. **Burn-down** — work the findings wave by wave, presented in batches of up to four, the user deciding fix-or-defer on each; then complete the stamp.
   **Read [`BURN-DOWN.md`](BURN-DOWN.md).**

Read the phase file before starting that phase — don't work from this file alone, which deliberately omits the steps.

**Reviewing a teammate's PR rather than the user's own branch? Also read [`TEAMMATE-PR.md`](TEAMMATE-PR.md), in both phases** — and on its own for a follow-up round, checking whether the author's push answered the submitted comments.
It is GitHub-only, and it turns around three rules below: the findings file goes on a local-only review branch that is never pushed, the stamp always lives in the findings file, and a finding resolves to an approved draft comment on a pending review rather than a code change.

## What both phases share

**The review runs against committed state only.** Everything reviewed is in `$BASE..HEAD` — no uncommitted edits, no staged-but-uncommitted diff, no untracked files reviewed on the side.
A review of a tree state that was never committed names code nobody else can retrieve, records a `Ran against` head that never existed, and lands its fixes on top of a commit that never held the reviewed code.
Generation step 1 gets the branch into that state *before* taking the diff; it does not review around the gap.

**The session never leaves the reviewed repo's working directory, in either phase.** The write fence reads the session's working directory to find the repo, so a `cd` elsewhere — into a sibling checkout to compare code, or through a symlink to read a memory file — refuses or misplaces every fenced write that follows.
Read anything outside the repo by absolute path, or with `git -C <path>`.

The findings file is a **transient worklist**, not durable documentation — but it is **committed** while it lives, and deleted when its work's plan closes out, together with the plan folder — not when its branch merges, and not when burn-down ends (see "Committing the findings file").
Work with no plan deletes it when its branch merges.
Anything in it worth keeping (a decision, a rationale) belongs in the planning doc, a decision record, or the code, not left to die with the review file.

**Deleting the file is gated on its deferrals having somewhere else to live** — see "The deletion gate" in [`BURN-DOWN.md`](BURN-DOWN.md).
Fixed and rejected findings need nothing: their reasoning is in the code that changed.
Deferrals are the entire leak, and it is not hypothetical — see that section for what it has already cost.

**That includes the fact the review happened at all.** Every review therefore carries a `Local Branch Reviews` stamp (see "The stamp" below) recording that the slice was reviewed, against what, and how it resolved.

Where the work has a planning doc, that stamp is the **only durable record** of it once the findings file is deleted — without it a later session can't tell an unreviewed slice from a reviewed one whose file was cleaned up, which has already happened on a real branch.
Where there is no planning doc the stamp lives in the findings file and dies with it, and it is still not optional: it is what says burn-down **finished** rather than stalled halfway, which the alternative — reconciling every finding's Status by hand — answers slowly and unreliably.

**Problems only.** Past agent sessions wrote this code and don't need retroactive praise — no "what's done well", no style nits dressed up as findings, no sign-off prose.
Every finding is a bug, inconsistency, fidelity gap, latent trap, performance issue, or missing-test gap that a reviewer would actually act on.

## What it produces

**1. The findings file** (transient, but committed) — one markdown file in the repo's planning folder:

- **Location:** follow the work's own planning doc, which generation's `prepare` script finds by the tracker ID in the branch name, or, on a branch with none, a plan folder named exactly as the branch.
  For a plan folder — `planning/<ID>-<slug>/README.md` alongside `decisions/`, `LOG.md`, and `reviews/` — the findings file goes in its `reviews/` subfolder and the stamp goes in its `README.md`.
  For a flat planning doc, it goes in the same directory as the doc (usually `planning/`, sometimes `docs/planning/`).
  With no planning doc it goes under `planning/`.
- **Name:** unique per review *event*, not per piece of work — `<ID>-code-review.md` for a single-slice piece of work, but `<ID>-phase-N-code-review.md` when the plan is phased, and a distinguishing suffix for a re-review of a slice already reviewed (`…-phase-1-code-review-second-pass.md`).
  Without a tracker ID, use the plan folder's name, or the flat doc's stem, in its place (`<slug>-code-review.md`), and with no plan either, the branch name's last segment (`feature/rate-limit` → `rate-limit-code-review.md`).
  Uniqueness matters because these files are committed and stacked branches accumulate them — see below.
  **Both forms are legitimate and always will be** — a small piece of work is one review, and the un-phased name is correct for it.
  What the two forms cost is searchability once the file is deleted: nothing matching `phase-N` exists for a review that ran before the work was phased, so the stamp has to name the file.
  If work that started single-slice later grows phases, leave the original file's name alone and phase the new ones; renaming it breaks the link from the stamp that already recorded it.

**2. The stamp** (durable) — an entry in a `## Local Branch Reviews` section of the planning doc itself, written at generation and completed at burn-down.
See "The stamp" below.

### Committing the findings file

**Commit it, on the branch it reviews.** It is a tracked working document with the same lifecycle as a planning doc: transient, committed while in flight, deleted when the plan closes out.
A piece of work's review files stay through every later branch and phase of it — a burned-down file still carries its deferrals, and those need to reach the phase they were deferred to.

Why committing beats leaving it on disk:

- **Burn-down spans sessions and machines by design.** An uncommitted worklist exists on one machine and silently doesn't exist anywhere else.
- **Stacked branches inherit it on rebase**, so a later phase's session can read what an earlier phase already caught and deliberately deferred.
  This is the main reason it is worth the diff churn.
- **It shows up in the PR**, which pre-empts review comments about things already found and consciously deferred.
- **Concurrent sessions collide loudly.** Two sessions editing one committed findings file conflict on rebase; two sessions editing an untracked file don't, and diverge in silence.

### When it commits — two moments, and neither is an ask

**At the end of generation** — the findings file, the opened stamp, and the calibration file when this review wrote one — **and at the end of burn-down** — the fixes and the completed stamp — commit without being asked:

```bash
git add <the explicit paths>          # never -A, never .
git commit -m "<message>"             # or --amend --no-edit, where the repo's context says so
```

**Review sessions commit like builds, not like planning sessions, and at these two points it is not a judgment call.** An uncommitted worklist exists on one machine and silently does not exist anywhere else, and both moments are exactly where a session most plausibly ends.
Pausing to ask costs a round trip on every review, for an answer that is always yes.

- **A new commit by default; amend where the repo's context says branches carry one amended commit.** Then every review commit amends that one, with `--amend --no-edit`.
  **Search for that rule before the first commit rather than relying on what is already loaded:** read the index lines in the repo's context and memory indexes that touch commits, branches or git, including a developer's local tier the repo imports, and open the files they name by absolute path, never by a `cd` out of the repo; grep for `amend` only when no index line points at the rule, since a literal grep also turns up every plan and note that merely mentions amending.
  Teammate mode skips the search: its review branch always carries one amended commit, whatever the repo's rule.
  The rule often sits in a memory file that only an index line names, and a session that never opened it stacks a second commit on a branch meant to carry one.
- **Push, or open a pull request, only when the repo's context or the person says to.** A push can be publication, and an amend makes the next push a force-push; neither is the review's call.
  Where the context says to push, push the way it says (`--force-with-lease` after an amend); where its rule carries a condition the branch doesn't meet, such as a draft pull request when the open one is ready for review, leave the push and name the condition in the report.
  When it says the branch should have a pull request, open one where none is open and report its URL rather than a compare link.
  Never mark a pull request ready or merge it.
- **Format the paths before every commit**, not only generation's: run the repo's formatter if it has one, in its fixing mode, on those paths alone where it takes paths, and leave any change it makes outside this commit's paths unstaged — or, on a teammate's review branch, restore it, since that branch is the PR head plus the review's own commit and nothing else.
  Every status and quote burn-down writes is unformatted until then, and a file committed unformatted leaves the reflow to whoever formats next.
- **Explicit paths only.** Another agent's work is often sitting in the tree, and `git add -A` sweeps it into a commit that was not about it.
- **The one case that stops to ask:** the branch has no commits ahead of the base, so the review has nothing to sit beside.
  Creating a branch's first commit is a different act — ask.
- **On a teammate's PR, none of this touches their branch and nothing is pushed.** The findings file commits to a local-only review branch — see [`TEAMMATE-PR.md`](TEAMMATE-PR.md).

**The direction rule — this is the one that bites.** Committed review files propagate **downstream only**: base → descendants, on rebase.
A finding filed on a descendant branch can never reach the base branch whose code it is about, so **a finding about branch X's code gets filed on branch X**, not on whatever branch happened to discover it.
When a downstream session finds something about base-branch code, file it on the base branch (or in the base branch's stamp) even though that means switching branches to do it.

This has already gone wrong on a real branch: a Phase 3 session filed a finding about Phase 1 code into its own copy of the Phase 1 review file.
The Phase 1 branch's copy never gained it, so a later Phase 1 session — handed a brief that cited that finding by number — read a file that looked complete, silently never saw the entry, and implemented against reasoning it could not read.

**Two things committing does not change.** The stamp is still mandatory (see "Where the stamp lives" for which file it goes in): committing the findings file does not substitute for it, because the file is deleted eventually, and a committed file makes the stamp feel redundant right up until the plan closes and the file goes.
And the file is still a worklist, not documentation — don't over-invest in prose because it is now tracked.

## The stamp

**Every review is stamped. Always.** Add an entry to a `## Local Branch Reviews` section — **opened at generation** (in the same turn as the findings file, before reporting back, so a session that ends early still leaves the record behind) and **completed at burn-down**.

Both phases write it, which is why it lives here rather than in either phase file.

### Where the stamp lives

**Its home is the planning doc generation's `prepare` script found. When there is no planning doc, its home is the findings file itself** — last section, same shape, same fields.
That is the official placement for a one-off side quest, not a fallback to apologise for.

**Never create a planning doc to hold a stamp.** The absence of one is a signal about the work, not an obstacle to work around: work that never warranted a plan does not warrant a doc invented at review time.
Put the entry at the end of the findings file and carry on.

**The stamp does two jobs, and only the first depends on where it lives.**

- **Gathering the work's reviews in one place.** Real when the home is a planning doc, which holds every review's stamp for the work while its findings files sit in separate files.
  Both are deleted when the plan closes out, and `git log` is the durable record from then on — as it is for a stamp in the findings file itself, except when a light review's file is deleted in the same commit that completes its stamp, where the record goes with the file.
- **Answering "did this finish?" at a glance.** Always real, in either home.
  Without it, "was burn-down completed or abandoned halfway?" means reading every finding's Status and reconciling them by hand; with it, the presence of `Resolved at` and the resolution notes answers it in one place.
  This is why the stamp earns its keep even inside the file it summarizes, and it is the job most easily forgotten when reaching for the first.

**Don't over-claim the first job.** A planning doc is not permanent either — it is deleted when the plan closes out, at the same moment as its findings files.
So the argument for a planning-doc home is "a later session in *this* piece of work needs it", never "otherwise there is no record at all."

**The section.** One top-level `## Local Branch Reviews` heading at the **end of its host file** — after the last phase or appendix in a planning doc, after the last finding and any "what was cut" section in a findings file — holding one entry per review in the order they ran.
Create it if absent.
"Local" is load-bearing — these are the subagent reviews the user runs on their own branch, distinct from any pull-request review on the forge.

**The entry.** A nested bullet list, opened at generation with the first three items and completed at burn-down:

```markdown
## Local Branch Reviews

- **Phase 4 review** — branch `ABC-123-checkout-form`
  - Ran against base `1a2b3c4` at 2026-07-29 14:32 (head was `5d6e7f8`), findings in `ABC-123-phase-4-code-review.md`.
  - 0 High · 3 Medium · 5 Low — mostly fidelity gaps against the plan's form-field contract, plus two missing-test gaps.
  - Resolved at 2026-07-30 09:15.
  - Resolution notes:
    - Threaded the field labels through the form (finding 1).
    - Deferred the trim-on-name fix — folded into the pending required-name warning (finding 4).
  - **Deferrals and hand-offs, and where they live now:**
    - Finding 4 (trim-on-name) — carried in this doc's Phase 6 section, which owns the required-name warning it folds into.
    - Finding 7 (webhook retry envelope) — handed off to `<other-repo>`, its admin-surface plan.
```

Field rules:

- **Label** — `**Phase N review**` when the planning doc is phased (the common case), else a short scope label (`**Rate limiter review**`).
  Always name the branch, since a phase and a branch are not always one-to-one.
- **Ran against** — the **base** short sha, a **timestamp to the minute** (`YYYY-MM-DD HH:MM`, local time), the head short sha in parentheses as an ephemeral aside, and **the findings file's name**.
  Name the file even though it is deleted later, precisely because both naming forms are legitimate: a single-slice piece of work writes `<ID>-code-review.md` and a phased one writes `<ID>-phase-N-code-review.md`, so a later reader searching for `phase-2` finds nothing when the review predates the phasing.
  That has already cost a full day's confusion — a review was read as never having happened because its file used the un-phased name and had since been deleted.
  The stamp is what makes the file findable in history once it is gone.
  **The base is the durable identifier; the head sha is not.** A branch that is amended or rebased leaves a recorded head sha unreachable — reflog-only locally, and never resolvable for anyone else.
  The base survives, because neither moves it.
  Record the head anyway (it's a useful "roughly here" pointer while the branch is live) but never treat it as a record, and **don't maintain it** — no rebase-append bookkeeping, no updating it after an amend.
  If it's dead, it's dead; the base and the timestamp still answer what was reviewed and when.
  **Read the clock, don't infer it** — the session context may supply today's date but not the time, so get the stamp from the shell (`date "+%Y-%m-%d %H:%M"`) rather than guessing or omitting the minutes.
  Same at burn-down: read the clock again, don't reuse the generation timestamp.
  If a *second* review runs on the same slice, add a separate entry rather than editing the first — a re-review after fixes is its own event.
- **Finding summary** — the severity tally in the same `0 High · 3 Medium · 5 Low` form used when reporting back, plus one clause on what the findings were *about*.
  Not a list of the findings — that's the findings file's job while it exists.
- **Resolved at / Resolution notes** — left off at generation, filled in at burn-down.
  A timestamp, and **no sha**: a sha rots like any head sha the moment the branch is amended or rebased, and "which commit holds the fixes" is what `git log` answers anyway.
  The two timestamps together give the elapsed burn-down span, which is the field's actual job.
  One resolution sub-bullet per finding that produced a code change or an explicit deferral, each naming the finding number so the note still means something once the file is gone.
  Findings dropped as invalid need no note.
  **These notes are the fidelity record** — no identifier can show that burn-down happened against the reviewed code, since the fixes land on top of or into it, so what changed and why has to be stated rather than pointed at.
- **Deferrals and hand-offs, and where they live now** — a required sub-list whenever burn-down deferred or handed off anything, with one line per item naming the finding and its durable home.
  A deferral names the phase, plan section, or decision record it moved to; a hand-off names the receiving repo and the plan or branch that owns it there.
  Omit the heading entirely when nothing was deferred or handed off; never write it empty.
  This is separate from the resolution notes on purpose.
  A resolution note says what was decided; this says **where to go read it**, which is the thing that has repeatedly gone missing.
  The stamp itself is deleted with the planning doc when the plan closes out, so this list is also the checklist for that deletion: anything still open at that point needs a home outside the doc before it goes.

**Migrate any prior ad-hoc notes.** An older planning doc may record a review as a one-line note buried at the end of a phase section (e.g. `**Code-reviewed** (branch ..., base ...) — nothing correctness-breaking surfaced`).
When stamping, move any such note into the new section as a proper entry, keeping whatever facts it carries and leaving the rest of the fields off rather than inventing them.
Don't leave the two formats coexisting in one doc.

## Calibration — where the stakes come from

Proportionality needs to know what a failure in *this* codebase costs, and that differs enough between repos to invert a severity.
A retryable private backend service, a shipped mobile build that cannot be recalled, an identity service that owns access control, and an infrastructure stack that can destroy resources do not share a failure model.
The same unguarded write is a Low in one and a High in another.

**The source is the repo's `.ai/review-calibration.md`**, which answers five questions: blast radius, failure mode, irreversible surfaces, what is out of scope, and any severity guidance specific to the repo.
Generation copies it **verbatim** into every reviewer's prompt and hands it to the merge stage.

**Calibration outranks the doctrine below wherever the two conflict — but only the specific test it contradicts, and nothing else.**
A calibration may contradict one of the tests below — the common case is the plausible-edit test, in a repo where some predicate is a security or correctness boundary rather than a method doing what its name says.
An override lifts that one test.
The writer-trace test and "is the fix smaller than the problem" still apply to every finding, security findings included — **"legitimate to file" is not "blocking to merge."** Severity is still judged on who can actually reach the defect and what it costs: an allowlisted address on a domain the team owns, a key that expires in days, a no-role account are still Low or dead on arrival even under an override that makes the finding class legitimate.
Across one audit's 338 findings, security findings landed as filed 1 time in 12 and half were killed outright — 4 of 5 rejections were the writer-trace or fix-bigger-than-problem test, neither of which the override touched.
When a calibration position is what decided a finding, the finding says so.

**Calibration files are committed in shared repos and written for any reader**, so they state the repo's position in plain terms rather than citing this skill, its tests, or the reviewer agent by name — none of which resolve for a teammate or another tool.
Match on substance.
A calibration that says "a missing test on a role predicate is a legitimate finding here" is overriding the plausible-edit test whether or not it knows the test exists.

### When the file is missing

Most repos do not have one yet, and the skill must not degrade when it is absent.

**Never fall back to a default calibration.**
Silently assuming a low-stakes retryable backend is the specific failure this section exists to prevent — that assumption is wrong in every client, infrastructure, and identity repo, and it is wrong in the permissive direction, so nothing in the review surfaces the mistake.

Instead:

1. **Derive one** — generation's context stage does — from the repo's agent context, its deployment shape, and what the diff touches, answering the same five questions.
2. **Write it to `.ai/review-calibration.md` before spawning any reviewer**, carrying a provenance line saying it was derived by this review and not yet confirmed.
   Writing it up front — rather than holding it in the conversation and offering to save it at the end — means the review runs against the file a later review will read, and the derivation survives a session that ends early.
3. **Use it** for the review: passed verbatim to every reviewer, named in the findings-file lead as written-by-this-review, and kept out of the reviewed file set.
4. **Note in the stamp that the calibration was derived by this review** — the findings file is deleted, and a later reader needs to know the review's severities rested on an inferred failure model.
5. **Commit it with the review**, in generation's closing commit, alongside the findings file and the stamp.
   Where it lands is not a question to put to the user — it goes in this branch's commit, and once it lands the derivation never runs again in that repo.
6. **Quote the derived block at report-back** so the failure model itself can be corrected on the spot.
   This is a question about the content, not about the file's home.

**The provenance line is what keeps this honest.** A derived calibration that is committed and then read as canonical has silently promoted an inferred failure model to a stated one — the same permissive failure as defaulting, arriving by a slower route.
It comes out only when the failure model itself is confirmed — which is why you ask about the model alone and never about where the file lives: a reply about routing reads as a confirmation, and the line then disappears without anyone having read the calibration.
A later review that still finds it unconfirmed re-asks.

**When a review in an uncalibrated repo comes back oddly shaped, check the derived calibration before blaming the findings.**
The findings-file lead names it; a wrong inferred failure model skews every severity at once, so correct it first.

## Proportionality — what earns a finding

**The stakes are not fixed; they come from the calibration above.**
Read it before judging any finding's severity.

What *is* fixed is the cost of getting proportionality wrong in the permissive direction.
A review that treats every `await` as a partial-failure hazard produces defensive plumbing in production code and failure-injection matrices in tests that cost more to maintain than the incidents they prevent.
That is not hypothetical: it has already happened across both, and unwinding it became its own work.
Where the calibration says failures are cheap and retryable, that is the failure mode to guard against; where it says otherwise, press harder.
The tests below govern *finding quality* under every calibration.

**"Edge case" means business-logic and boundary edge cases** — the empty list, the single item, the tie, the off-by-one at a page boundary, the optional field the domain genuinely allows to be absent, the duplicate submit, the day boundary, the ordering that ties.
**Where the calibration says failures are cheap and retryable**, it does **not** mean infrastructure failure modes: a query that fails, a cache that is down, a connection dropped mid-request, the third of seven reads throwing.
Those are answered once, architecturally — let it throw — not per call site.
Re-litigating that decision one finding at a time is exactly how the ratchet tightens, and a finding that wants to change it is a design-decision conversation, not a review item.

**Where the calibration says otherwise** — failures are silent, externally visible, or irreversible — that exclusion does not apply and partial-failure handling is legitimately in scope.
Say which way you read the calibration whenever it is what decides a finding.

### The carve-out — the hand-repair test

**If a mid-flight failure leaves state a human has to repair, atomicity is a business invariant, not an infrastructure concern.**
That is the dividing line, and it is the one place where "let it throw" stops being the whole answer:

- **Out of scope** — the request `500`s and the user retries into a clean state.
  Nothing is left behind.
  Don't file it, don't test it.
- **In scope, and often High** — a status flip lands without the related rows it is supposed to travel with; user-supplied data is dropped on a failure path; a state machine half-advances.
  Someone has to go fix rows by hand.
  That earns one transaction, one test, and a severity that reflects the repair, not the likelihood.

Read the out-of-scope list above through this lens: "a partial write midway through a multi-step job" is *not* on it, deliberately.
The question is never "could this fail?" but "what does it leave behind when it does?"

Two rules follow, and they are what keep the carve-out from re-inflating into the failure-injection matrices this section exists to prevent:

- **Prove the mechanism once, at the choke point.** Atomicity is a property of the transaction helper, not of each flow that calls it.
  Test the helper exhaustively — a fake query runner, forced failures, assert the rollback and the error propagation — and then per-flow tests assert business outcomes only.
  This converts an O(flows) burden into O(1), and it is what makes "don't build failure-injection matrices" affordable rather than reckless.
  The corollary is a real finding class: **a choke point whose own guarantee is unasserted is High**, however well covered its callers look.
  One real example — a transaction helper's borrowed-runner rollback was the single line every flow's atomicity rested on, and deleting it left all eight of the helper's existing tests green.
- **Optional dependency injection is where atomicity goes to die.** A `queryRunner?` that callers may or may not pass means each call site chooses, some choose wrong, and no one can tell by reading.
  Prefer a helper that *refuses* a borrowed runner with no open transaction over one that silently degrades to autocommit — and treat a helper that disables its own rollback under test as a finding, because it makes the invariant untestable everywhere at once.

### The tests, before a finding is written

Each one is a real rejection from a real review — in every case after the review had already validated the findings as "real."
They are named rather than numbered here so that adding one doesn't require rewriting this paragraph: the writer-trace, doomed-surface, pins-the-mechanism and degrade-versus-throw tests together caught 14 of 75 findings on one piece of work; the deliberate-out-of-scope test accounts for both rejections on a later 37-finding review; and the plausible-edit test took out four of the five findings in a single wave.

- **Trace the bad input back to a writer.** If no writer can produce it, there is no finding.
  A lenient reader guarding shape its own single writer cannot emit is guarding nothing: when the field has one writer and its value is an integer *by construction*, reaching the defensive branch takes hand-edited data or a bug in arithmetic the team owns — and in either incident, the defensive branch's symptom is not the interesting part.
  **The finding names the writer, in a clause.** A premise with no writer attached to it has skipped this test rather than passed it, and the write-up reads identically either way — which is why the clause is required output rather than an internal check.

- **Check whether the surface is on its way out.** Findings against code with a live replacement in flight cannot pay for themselves — not assertions, not doc corrections, not test relocations.
  **This was ten of those fourteen rejections**, all on one doomed module.
  A deletion date sharpens this from "eventually" to "no."
  **Docs are a doomed surface too, and that is where this test gets missed** — a planning doc, a findings file, a phase-scoped doc, or a README section describing in-flight work all die when the plan closes out, so a correction to one buys nothing.
  Doc corrections are cheap to write and read as obviously true, so they arrive as a cluster against exactly the surfaces that will not exist by the time anyone reads them.
  **A durable doc that runs ahead of its code is the mirror case, and also not a finding** when the code it describes is planned work in the same piece of work, in a repo whose docs are updated when the work starts rather than when it lands; it is filed only when no planned work makes it true or it contradicts the plan.
  This test is now run **once, up front** rather than per finding: generation's context stage builds the doomed-surface list and hands it to every reviewer as an exclusion set, so the files never get reviewed at all.
  What remains here is the backstop for a surface the list missed.

- **Ask whether a proposed test pins the promise or the mechanism.** A test reachable only by spying on a prototype and rejecting a specific call pins *how* a function retries, not *what* the endpoint promises.
  Refactor the mechanism and it goes red on working code — a tax on every future change to that region, in exchange for guarding a branch whose contract is already enforced structurally.
  Prefer the assertion that would survive the rewrite.

- **Ask whether degrading actually beats throwing.** Adding a fallback where something loud used to break can convert a findable failure into a silent one, which is worse.
  A hardcoded assumption with a CI tripwire announces itself the day it breaks; the same assumption derived-and-degraded fails quietly in one call site while every other consumer still assumes it holds.

- **Ask whether a behavior-neutral out-of-scope change was deliberate.** A diff shows what moved, never who asked for it.
  A deleted memory, a planning-doc status flip, a file move, a doc rewrite covering already-merged phases — none of these carry behavior, so "this doesn't belong in this commit" is indistinguishable from "this was requested before the branch existed."
  Both rejections on one real review were exactly this, and each spent a burn-down decision to un-file.
  Before filing one, read the planning doc's own status prose and its stamp; then apply the discriminator that separated those two — **does restoring it leave a *correct* state?** Reverting a deletion whose stated trigger genuinely has not fired does.
  Reverting checkboxes that describe merged work does not, and there is rarely a live branch to carry the re-flip, so the revert makes the repo wrong in order to make a diff smaller.

- **Trace the imagined defect back to a plausible edit.** This is the writer-trace test one level up — that one refuses inputs no writer can produce, this one refuses *defects no developer would introduce*.
  **"Delete the user predicate from `findByOwner` and the suite stays green" is not a finding.** It is a mutation-testing score dressed as a risk, and nobody removes the user filter from a method named after filtering by user, for any reason, ever.
  The question to ask is what the developer was *trying to do* when the defect appears: "refactor the borrowed-runner path", "add pagination to this query", "swap the query builder for raw SQL", "extend the key to three columns" are answers, and a finding built on one of those is real.
  "Delete a line" is not an answer, and a finding built on it is a saboteur, not a scenario.
  **The finding names the edit, in a clause** — same rule as the writer above, and for the same reason.
  This is the test that measurably went the wrong way: mutation-justified coverage findings kept arriving after the test was written, and were caught at burn-down instead, three at a time on one doc citing each other.
  A test you believe you applied and a test you can write the answer to are different things, and only the second survives to where it can be checked.

  This is the single fastest way to inflate a review, because the argument scales without limit: every predicate in the codebase has a mutation that no test catches, so the technique will manufacture as many Medium findings as you let it, each with a fluent failure story ("user A reads user B's invoices") attached to a cause that cannot occur.
  On the review that produced this rule it generated four findings across four suites — every one validated as "real", every one arguing that a correctly-named method might stop doing what its name says.

  **Corollary: "the suite stays green if I remove X" describes coverage, not risk.** Coverage is never the bar.
  Every codebase has unbounded amounts of it missing, and a review that reports the gap rather than a consequence has stopped reviewing and started measuring.
  File a missing-test finding when a *promise* someone relies on is unpinned **and** a change someone would plausibly make breaks it — both halves, not either.

  The one shape that still qualifies is the choke point already carved out above, and it qualifies for a reason this test respects rather than an exemption from it: a transaction helper's rollback is a **non-obvious mechanism** that gets refactored for ordinary reasons, and its callers cannot tell from the outside whether it still fires.
  That is a plausible edit.
  `findByOwner` filtering by user is not a mechanism, it is the method's name.

  **The repo's calibration may carve a second exception, and where it does it wins.** In a repo whose calibration says a predicate *is* a security or correctness boundary — an identity service's user scoping, a role check — "nobody would delete it" stops holding, because a refactor that widens the query is an ordinary edit with an unbounded consequence.
  That is a property of the repo, not of this test, which is exactly why it lives in the calibration file rather than here.
  **The exception lifts this test alone.** The writer-trace test and "is the fix smaller than the problem" still govern the same finding — a calibration that makes a predicate class legitimate to file is not a ruling on any individual finding's severity, which still turns on who can reach it and what it costs.

- **Don't file a merge or deploy order unless different people are known to own the two sides.** "This must deploy after that PR" is sequencing, and whoever ships both sides already knows it.
  When the same person is doing both, or nobody can tell who owns what, assume basic competence and cut the whole cluster.
  It earns a finding only when the cross-repo facts, the planning doc or the PR show the other side belongs to someone else, and then the finding is the handoff, not a fix in this diff.
  This governs the ordering alone: a contract defect is still filed, and its Effort still counts the consumers' changes.

### Two standing rules

- **Feasibility is not justification.** "We now have a precedent for this technique in the suite, so the test is cheap" is not an argument that the test is worth having.
  Availability of a technique was never the objection worth weighing.
- **Unwarranted defensiveness is itself a finding.** Where per-call result checking, redundant re-validation of what a schema validator or the type system already guarantees, or a failure-injection test matrix has already accreted, file it — with **deletion as the fix direction**.
  This is the one finding class whose fix makes the codebase smaller, and it is how the ratchet gets released rather than merely held.

**The governing question is not "is this real?" but "is the fix smaller than the problem?"** The merge stage's validation pass answers the first; these tests answer the second.
A finding that survives only the first is the failure mode this section exists to stop.

## Prefer fixes that make the bad state unrepresentable

Proportionality above decides *whether* something earns a finding.
This decides *what shape its fix takes* once it does — and the two compose: the cheapest way to delete unwarranted defensiveness is usually to make the state it defends against unsayable.

Where the codebase is statically typed, a large class of finding has a fix the *compiler* enforces, and it is worth more than a test asserting the bad state doesn't happen or a comment asking the next caller not to cause it.
In a dynamically typed repo, rung 1 is out of reach and rung 2 is the top.
When several fixes exist, rank them:

1. **Impossible** — the type, schema, or signature cannot express the bad state.
   A field the caller cannot send.
   A return type that already carries what the caller needs.
   A parameter that cannot be forgotten.
   A union with no fourth case.
2. **Refused** — the state is expressible but rejected at one boundary: a schema refinement, a guard, a DB constraint.
3. **Detected** — a test or assertion fires when the state occurs.
4. **Documented** — a comment or doc says not to do it.

**A finding whose only proposed fix is 3 or 4 when 1 is reachable is under-fixed** — say so in the finding, and name the type-level option as the fix direction even when it is the larger change.
This applies to the *review's own* recommendations, not just to the code under review: the failure mode to avoid is proposing a test that pins an invariant, or a comment that asserts one, where a signature could have carried it.

Where the rungs genuinely differ in cost, say what the type-level fix costs (wider blast radius, more call sites, test churn) and let the user trade it off.
A late-in-branch patch beating a signature change is a legitimate outcome; reaching only for the patch because it was the first thing you thought of is not — and that has already happened, on a finding where the two options presented were both call-site patches and the signature fix only surfaced because the user asked for it.

**Guardrails — this is not a mandate to over-engineer, and the proportionality rule still governs:**

- The bar is *a competent teammate reads the signature and cannot get it wrong*, not provable correctness.
  Don't propose type gymnastics (phantom types, deep conditional types, tag towers) the team won't maintain.
  A plain required field, a narrower union, or a non-optional parameter clears this bar most of the time.
- **Types don't replace validation at real boundaries.** HTTP bodies, DB rows, and external API responses arrive untyped — parse there and carry the narrowed type inward.
  The finding is when that narrowing is *thrown away* afterwards (re-widened to `string`, re-made optional, re-looked-up through a nullable accessor), not that the boundary check exists.
- **Tests still earn their place for behavior.** What's demoted is specifically a test whose only job is to guard an invariant a type could carry.
  A test of what an endpoint or job *promises* is not competing with this at all.
- Raise an unenforced-invariant finding only when the invariant is load-bearing **and** the type-level expression is reachable without contortion.
  Not every `!`, cast, or defensive branch is a finding — that is the ratchet this skill exists to keep loose.

## The Decision field — the fast lane and its gate

Every finding carries a **Decision** line alongside Severity, Effort, and Status:

- `- **Decision:** None needed — <the single fix, one clause>`
- `- **Decision:** <the fork someone has to settle, one clause>`

The field exists because burn-down's expensive half is deciding, not editing, and a large share of findings have nothing to decide — a name spelled two ways across two surfaces, a doc that contradicts the code it describes, a dead export.
Making those cost a round of options-and-tradeoffs each is the single biggest waste in a burn-down sitting.
Findings marked `None needed` are batched into the **first wave of their group** (the merge stage lays out the waves), so the settled work clears before the forks start rather than being scattered through them.

**The gate — all five, or it is a fork:**

1. **Exactly one sane fix.** No option worth the user's time weighing.
2. **Already at the right rung.** Impossible beats refused beats detected beats documented — a call-site patch offered where a signature change is reachable *is* the fork, not a settled fix.
   See the section above.
3. **Every instance is enumerated in the Where line.** The reviewer swept for the defect's siblings and listed all of them.
   A finding naming two sites when nine exist is never `None needed`, and this criterion does the most work of the four generation itself can check: widening a fix by hand, mid-edit, after the reviewer stopped looking, is the most common way a correct finding still costs a rewrite.
4. **No cost-of-delay question.** Nothing about it turns on which side of the merge bar it lands.
5. **Verified against the code, not the write-up.** After the merge writes the findings file, a `finding-sweeper` subagent re-reads the cited lines of every finding and votes on its premise (CONFIRMED / PLAUSIBLE / REFUTED); on a `None needed` finding it also labels the fix `Settled` or `Fork` — whether it is the single sane fix, at the right rung.
   Only a CONFIRMED premise with a `Settled` label and a Where line the sweep didn't widen keeps `None needed`; the fold demotes the rest to forks.
   **15 of 140 `None needed` findings across one corpus failed on exactly this** — one review's own wave header: "labelling a finding `None needed` on the strength of its own write-up, without re-reading the code it describes, is what put them here."

**When in doubt it is a fork.** The asymmetry is not close: a fork wrongly marked `None needed` skips a decision that had to be made and buries it inside a batch, while a settled fix wrongly marked a fork costs exactly one turn.

**The fast lane batches presentation, never acceptance.** A settled wave is presented as one block — every finding in it restated in a single turn, each carrying its own accept/reject label — rather than as one turn per finding; each is still answered individually and each can still be rejected.
See [`BURN-DOWN.md`](BURN-DOWN.md).
If presenting one turns up a fork after all, the label was wrong: present the options and work it as a fork.

## The Lint rule line — fixing the class, not the instance

A finding whose defect has a shape a linter can match — a banned API, an import shape, a fixed pattern, a file location — may carry one more line after **Decision**:

- `- **Lint rule:** <the rule — an existing one to enable, or a custom one> — <why it earns one, one clause>`

**Matching is not enough; the rule has to earn it** on severity or recurrence.
A slip that is High under the repo's calibration earns a rule even when it is rare; a Low one earns it only when it will plainly come back — a pattern easy to copy, an API in common use, code that changes often.
A trivial one-off gets its point fix and no line, so that an automatable edit is not by itself a push toward more lint config.

The merge stage sets it, with the calibration and every area's findings in view.
**It is an add-on, never a fork**: it does not count against the Decision gate, so a `None needed` finding keeps the fast lane, and burn-down asks the rule as its own yes beside the fix.

An accepted rule rides the review's branch, beside the fix that justified it.
The finding's Where line is the list of existing violations, and the yes also picks how they are handled:

- the rule covers new code only (added lines, changed files),
- the cleanup ships with it,
- or the non-trivial ones get explicit ignores (`eslint-disable` and the like), kept greppable as a backlog to burn down.

A rule that belongs in a lint config another repo publishes is a hand-off to that repo.
The branch is only the default offer: when a rule would bloat the PR, the user asks for it to go somewhere else instead.
