# Burn-down — working through the findings

Phase 2 of the `branch-review` skill.
Read this alongside [`SKILL.md`](SKILL.md), which holds the shared contract — the findings file's lifecycle, the stamp spec this phase completes, and the conventions.
For how the file and its waves were produced, see [`GENERATION.md`](GENERATION.md); you rarely need it during a burn-down sitting.

Generation is only step one.
The findings then get **worked down**, usually across several later sessions — this is the real work, and it runs like working a plan's open questions: deliberate, one item at a time, with the user deciding.

Triggered by "work through the review findings", "next finding", "burn down the review", or just picking up the file again.

**If the findings file reviews a teammate's PR**, read [`TEAMMATE-PR.md`](TEAMMATE-PR.md) first: the loop below still sets the pace, but each decision is comment-or-drop, the fix is an approved draft on the pending review, and nothing is committed to their branch or pushed.

**Start from the wave plan.** If the file has a `## Burn-down waves` section, a sitting takes **one wave**, and the wave's own two halves set the shape: walk its **Decide** list first, collecting answers without editing anything, then work its **Then edit** batch.
**Propose the next unfinished wave in group order** — pre-merge blockers before post-merge cleanup before optional enhancements — rather than asking cold which wave to take.
The choice is still the user's and they reorder freely; the difference is that the default offer is the priority order instead of an open question.
When the merge bar is still unmet, say so as part of the offer — and when it is met with waves still open, don't present that as done: the default is to finish the file, and the bar is the escape hatch for a branch that has to ship early — never report a met bar as a finished burn-down.
A finding may be promoted across the bar in a Decide block, but never silently demoted: moving one after the bar is a deferral, recorded as one.
The per-finding loop below still governs each item inside the wave — the wave sets the agenda for the sitting, not the decisions.

**A settled-fix wave has no Decide half, so the whole wave is presented as one block.** Restate every finding in it in a single turn — a line or two each, carrying its own accept/reject label — and collect the answers together, the same shape a Decide half uses.
It leads its group because it is the cheapest work there and it clears the trivia out from under the decisions that follow.

**Present findings in batches of up to four per message — never more, and never one at a time.** More than four is too much to weigh at once, even inside a wave, so a larger wave goes out in batches of up to four, in the wave's order.
A file with no waves (under roughly a dozen findings) is batched the same way, in finding order or by file cluster where that keeps related findings together.
One finding per turn only when one is left, or when its answer would change the options of the next.

**Batching the presentation is the whole point; batching the acceptance is not.** Each finding is still answered on its own and any of them can still be rejected, so a batch of four settled fixes is four acceptances typed as `A1, B1, C2, D1` — one message, four answers.
Walking them as four separate turns is the failure mode this replaces: it spends a round trip per item to ask a question the `None needed` label already says has one sane answer, and burn-down sittings are often driven from a phone where each round trip is the expensive part.
Step 3 below still governs what each restatement contains.
If a group's settled batch was split for size, take its parts in order before moving to that group's first Decide wave.

**The loop, per finding:**

1. **Each finding goes through this loop on its own**: in wave order when a wave is in progress, otherwise most-severe-first (the user may reorder either way).
   Presentation is batched (see above); the decisions and edits are not, so each finding still gets its own label and its own answer.
   When the user answers only part of a batch, edit the answered findings and ask again about the rest — the ones left open are usually the ones that need more discussion, and a finding whose answer would change another's options is already presented on its own.

2. **Re-check the premise, then restate it plainly** — what's wrong and the failure mode — so the decision has context without re-reading the whole file.
   Before presenting, re-read what the finding cites as it stands now — the code, and above all any doc in another repo, which moves while the findings file waits between sittings — and the answers already given in this sitting, since one can make a later finding moot.
   If the defect is already gone, present it as a one-line close with its own label in the current block, not a fork.
   On one real burn-down, two findings about a sibling repo's plan were worked as forks after that plan had been brought into line an hour earlier, and both were noise.
   **Plain means observable**: who does what, what they see, and what goes wrong, in the words of the product rather than the review.
   Spell out anything the user would have to look up — the term the findings file coined, a reviewer's shorthand (`kick`, `the !`, `floor raising`), a symbol with no context — and give each finding its own restatement, never one summary melded across several.
   About fourteen sessions stalled on a restatement the user could not parse ("I have no idea what you mean for 1/B… 4/D again"), and each cost a round trip to re-explain.

3. **Where the finding's `Decision` line reads `None needed`, don't manufacture options.** Restate the fix in a line or two and ask for a straight yes — for a settled wave, every one of them in the same block.
   That is the whole saving the fast lane buys — it removes the round of options-and-tradeoffs, not the confirmation, and it does not make the item any less rejectable.
   Two things still hold: the proportionality tests apply exactly as they do to anything else (a settled fix can still fail one, and then the answer is "this isn't a finding"), and **if restating it turns up a fork, the label was wrong** — say so and work it as a fork from there.
   That correction is expected and costs a turn; the alternative, quietly picking one side of a fork inside a batch, is the failure the rule that every finding gets its own decision exists to prevent.

   **Otherwise, if there's more than one viable fix, present the options** with a recommendation and the tradeoffs — each option carrying a short label (see "Label every option" below) — then **stop**.
   Do **not** pick the approach yourself, and do **not** start editing.
   **Always include the make-it-impossible option when one exists, and default to recommending it.** If every option you've drafted is a call-site patch, a guard, a test, or a comment, you haven't found the option the user will ask for — go look for the type-level one before presenting.
   This has already cost a turn: on a finding about an over-defensive `undefined` filter, both offered options patched the call site, and the fix that removed the whole class of problem — a lossy signature returning keys instead of the objects — surfaced only because the user asked whether types could do it.
   Name honestly what the type-level option costs (call sites touched, shared code reopened, test churn) and what the cheaper patch leaves reachable; the cost may still win the trade, but it has to be an actual trade rather than an option the user had to prompt for.
   See [`SKILL.md`](SKILL.md) → "Prefer fixes that make the bad state unrepresentable."
   **Ask why the defect is possible before drafting patches.** When it follows from a design choice — steps that must be called in a set order, a flow that doesn't wait for what it depends on, editing allowed while a replacement is pending — the option that changes the design belongs in the set, even when it reverses a plan decision; say that it does.
   About thirteen sessions surfaced the option that was taken only after the user asked why ("it should not be a house of cards"; "Why are we not awaiting something?").
   **Two more options belong whenever they apply:** deleting the code the finding hardens, where the finding is about defensive code; and doing what the repo already does elsewhere, cited by where.
   Users asked for both by hand ("can we just remove that fallback?"; "some basic comparison of existing standards in the repo").
   **Never write an option that enumerates a set the code already owns** — a count of packages, a list of callers, a hand-copied category list.
   Point at the source, or name the rule that selects them, so the next addition cannot make the text stale.

4. **The user decides: fix (and which approach), defer, or reject.** Only after they decide do you do the work.
   **A finding with a `Lint rule` line gets one more label**, for adding the rule beside the fix — in a settled wave too, where it is the only extra label the finding carries.
   Accepting it also picks how the Where line's existing violations are handled; the three ways are in [`SKILL.md`](SKILL.md) → "The Lint rule line".
   **Reject is a first-class outcome, not a failure of the review** — on one real piece of work 14 of 75 findings were rejected, and the reasons repeat: the premise didn't hold once traced to the writer, the surface has a replacement in flight, the only available test would pin the mechanism rather than the promise, the "out-of-scope" change it objects to was something the user asked for, or the whole argument for a test was that deleting a line leaves the suite green.
   Those are the tests in [`SKILL.md`](SKILL.md) → "Proportionality" firing late, and a finding failing one here should be offered as a rejection rather than worked.
   **When you can see it fails one, say so as part of restating the finding** — don't present a fix-or-defer choice on an item whose real answer is "this isn't a finding."
   **Check the calibration before offering a rejection on one of those tests.** The findings file's lead names the calibration the review ran under, and a calibration may carve an explicit exception to a test and win over it — an identity repo exempting user-scoping predicates from the plausible-edit test is the standard case.
   A finding the calibration deliberately allowed did not fail a test, and rejecting it here undoes at burn-down exactly what the calibration was written to protect.
   Where the reviewer said it was applying an exception, that is the signal: treat the test as satisfied, not failed.

5. **Keep the fix proportional to the finding.** Implement the smallest change that addresses the stated defect.
   If the fix starts growing guards for infrastructure failures the finding never claimed — a `try`/`catch` around a read, a result check the error handler makes redundant, a test that injects a fault to reach a branch — **stop and re-present**, because the finding has outgrown itself and that is how the over-engineering this skill guards against gets in.
   A finding about a wrong ordering rule is fixed by correcting the ordering, not by hardening everything the function touches.

6. **Record the decision in the doc** (see status handling below), then surface the next finding.

**Label every option, so the answer is short enough to type on a phone.** Burn-down sittings are often driven from a phone, and an unlabeled option list forces the user to retype a summary phrase per decision just to say which one they want.
Every option therefore gets a **bolded label at the head of its line**: one letter per decision, one digit per option under it — `**A1**`, `**A2**`, `**B1**` — so a whole wave's Decide block is answerable as `A1, B2, C1, D3`.

- **Letters are allocated sequentially across the session, and never reused within it.** If a wave's Decide block used A–D, the next block in the same sitting starts at E.
  Reusing `A` for a second decision makes a scroll-back answer ambiguous, which is the one failure mode this is protecting against.
- **The labels are session-local and mean nothing outside the conversation.** They deliberately do not line up with wave letters, finding numbers, or anything in the findings file — a decision on finding 24 inside wave C may well be labeled `A`.
  Don't try to reconcile them, and don't renumber a block to make them match.
- **Never write the labels into the findings file or the planning doc.** They are addressing for one conversation; the doc records the decision in prose.
  A `Resolution: chose B2` note is meaningless a week later.
- **Give "defer" and "reject" their own labels** wherever they're live options, so declining is as cheap to type as accepting.
- **Mark the recommendation on its label line** (`**A1** *(recommended)*`) rather than only in the prose below it — on a small screen the labels are often all that gets read.
- **When a block runs past roughly four decisions, close it with a one-line answer key** listing just the labels and a two-or-three-word gloss each, so answering doesn't require scrolling back through the tradeoffs.

**Grouping carve-out.** Findings that are genuinely **one point** — the same defect at several sites, several trivial identical fixes — may be proposed as one decision in a single turn; say why they are one point, and break them back apart if the user asks.
**Related is not one point**: findings that touch the same flow, or where one's answer shapes another's, each keep their own decision and, on a teammate PR, their own comment and anchor, so the author can resolve each separately.
Offering a fold for merely related findings is the failure here — on one wave nearly every decision carried one, none made sense, and the user said "stop offering to group stuff".
Linking one to another ("see the resume-branch comment") is always fine.
Distinct findings go strictly one at a time; never offer to sweep the whole list.

A wave is **not** a licence to widen that carve-out.
Presenting a wave's Decide list — or a settled wave's fixes — as one block is exactly what the wave is for; applying its edits is still per-finding, and a wave of eight findings is eight acceptances, not one.

**Status handling (keep everything — the file is the audit trail until deleted).** Findings are never removed as they're resolved; only their **Status** changes.
When the user decides:

- **Fix:** do the work, then set `- **Status:** Fixed` and add a short **Resolution:** note at the top of the finding — what changed and where (link the fix), plus any lint rule added and how its existing violations were handled — leaving the original write-up beneath it for traceability.
- **Defer:** set `- **Status:** Deferred` and add a one-line reason (`Deferred: <why>` — e.g. "out of scope for this branch; tracked in ABC-150").
  This is why deferred items stay in the doc: so the decision isn't re-litigated on the next pass.
  **A deferral names its durable home in the same breath, or it is not a deferral.** The tell is a reason that argues the finding *doesn't hold* — the premise fails a writer trace, the only test would pin a mechanism, the fix is bigger than the problem — dressed up with a soft "revisit if X" and no phase, plan, or decision record to revisit it from.
  That is a rejection, and it should be offered as one: it needs no home, it gates nothing, and its reasoning is what stops the next review re-filing it.
  Recording it as a deferral instead manufactures deletion-gate burden that protects something nobody intends to come back to.
  A genuine deferral looks different and says where it went — "carried into Phase 8", "recorded in the plan's rollout section", "relocated to `test-harness-debt.md`, which outlives this file."
- **Hand off:** set `- **Status:** Handed off — <repo or plan it went to>` and add a one-line **Resolution:** note.
  Use this, not Defer, when the finding holds but its fix belongs to another repo, another branch's plan, or another owner — distinct from a deferral (a later phase of *this* work) and from a rejection (the finding holds, so there's nothing to argue away).
  Until the receiving side carries it as its own work item, it is gated exactly like a deferral — see "The deletion gate" below.
- **Reject:** set `- **Status:** Rejected` and add a **Resolution:** note stating *why the finding doesn't hold*, leaving the original write-up beneath it.
  Record the reasoning, not just the verdict — "the premise doesn't hold: `metadata.import_progress` has one writer and its `percent` is an integer by construction" is what stops the same finding being re-filed by the next review of the same code.
  Unlike a deferral, a rejection needs no durable home and does not gate the deletion (see "The deletion gate"): nothing was left undone.
  Rejections are also the raw material for tuning the review, and they route two ways.
  When several cluster on a reason that would hold in **any** repo, that reason is a candidate test for [`SKILL.md`](SKILL.md) → "Proportionality", which is where the existing ones came from; tell the user, since the skill is shared and changing it is their call.
  When the cluster is about **this** repo — what its failures cost, what is irreversible in it, which predicate is a real boundary — it belongs in that repo's `.ai/review-calibration.md` instead, as severity guidance or an explicit exception.
  Routing a repo-specific reason into `SKILL.md` promotes it to universal doctrine it was never meant to be, and every other repo then inherits it silently.

**Plan questions take the same statuses, with Answered in place of Fixed.** A question is worked in its wave like a finding, and it closes one of these ways:

- **Answered:** set `- **Status:** Answered` and a **Resolution:** linking where the answer now lives — the code or plan text it changed, or a decision in the plan's `decisions/`.
  An answer written only into the findings file dies with it, so it is not yet answered.
- **Deferred** or **Handed off:** the question stays open but moves to a named phase, plan, or tracker item that owns it as work — gated exactly like a deferred finding.
- **Rejected:** the question needs no answer, and the Resolution says why.

## Items raised during burn-down

**Anything new a sitting turns up goes into the file before the sitting closes** — a defect as the next finding number, an unsettled question as the next `Q`, each with `Status: Open` and the usual fields.
Append; never renumber existing items, which later sittings and the stamp already cite.
Place it in a wave: the current one when it is being worked now, otherwise the wave in its group whose file or question it shares, or a new wave at the end of that group.
An item left in chat resurfaces as a "by the way" at close-out, or not at all.

## Completing the stamp (the last step of burn-down)

Once every finding and plan question is Fixed or Answered, Rejected, Deferred, or Handed off, go back to the stamp's `## Local Branch Reviews` entry and fill in the `Resolved at` line, the `Resolution notes` sub-bullets, and the `Deferrals and hand-offs, and where they live now` list.
The field rules are in [`SKILL.md`](SKILL.md) under "The stamp".
Do this **before** telling the user the list is done, because the stamp is what answers whether burn-down finished.

**The stamp may live in the findings file rather than a planning doc** — that is its official home when the work has no plan (see [`SKILL.md`](SKILL.md) → "Where the stamp lives"), and it gets completed there exactly the same way.
Complete it even though the file is deleted eventually: the `Resolved at` line and the notes are what tell the next reader burn-down *finished* rather than stalled, which is otherwise only answerable by reconciling every finding's Status by hand.

Read the clock for the resolution timestamp (`date "+%Y-%m-%d %H:%M"`) — the point of the pair of timestamps is the elapsed span between them, so a reused or guessed one defeats it.

Write the notes from the resolved statuses: one sub-bullet per finding or plan question that produced a code change, an answer, or an explicit deferral, each naming its number and — for deferrals — carrying the reason forward, since the deferral rationale exists to stop the question being re-litigated and it dies with the file otherwise.
**Don't name a commit** — see the `Resolved at` field rule; the notes are the record, not a sha.

**Then commit, without being asked.** Format and stage the explicit paths this phase touched — the fixed code and its tests, the findings file with its updated statuses, and the stamp's host file — and commit them by the rule in [`SKILL.md`](SKILL.md) → "When it commits", pushing only where the repo's context or the person says to.
This is one of the two moments that section names, and it is not a question to put to the user.

Close any sitting that ended with fixes on disk the same way, even when findings remain open.
The reason is the same one, plus a second: generation step 1 refuses to review uncommitted work, so fixes left in the tree are either swept into the next review's commit without being looked at, or they block it.

The user deletes the whole file when its plan closes out, along with the plan folder — or, for work with no plan, when its branch merges.
A burned-down file still carries its deferrals for the phases they were deferred to.
Don't delete it (or individual items) yourself.
The one exception is the user asking, after a light review's single sitting cleared the deletion gate — see [`GENERATION.md`](GENERATION.md) → "A light review".

## The deletion gate

**A findings file may not be deleted while any deferral or hand-off in it — finding or plan question — lacks a durable home.** This is a blocker, not a reminder.
When the plan closes out, walk the deferrals and hand-offs first; if any has nowhere to go, relocating it is the work that has to happen before the delete, and saying so is the right answer even when the delete was the ask.

Fixed and rejected findings need nothing — their reasoning is in the code that changed and its tests, which is the standing rule and it works.
**Deferrals and hand-offs are the entire leak**, and it has fired repeatedly on one piece of work: three separate reviews' deferrals survived only because someone later went looking for them, and one review's three deferrals were recovered from a session transcript because no file had existed for a week.

A home is durable when a reader who does not know it exists will still find it:

- **Good:** the planning doc's own section for the phase it was deferred to; a decision record; the repo's agent context; a tracker issue, where one is genuinely being filed.
  **For a hand-off, good means the receiving side carries it as its own work item** — a phase bullet, a decision, or an open question in the receiving repo's plan, or it has already landed there — not that the receiving plan merely mentions it.

  **Reach for a doc that already exists before reaching for the tracker.** Most deferrals belong in one, and writing "file a ticket" as the home converts "this needs somewhere to live" into "go open the tracker" — a heavier ask, usually not the one that was meant, and the reason a deferral then sits homeless.
  Say the thread needs a **home**, not a filing, and name the doc.

- **Not good enough:** a doc comment on the symbol in question, or a paragraph in another piece of work's plan.
  Both are *correct* placements and both have failed in practice — the reader has to already suspect the finding exists to look there, which is exactly what they don't know.
  **For a hand-off this is the same failure in a sharper form: a mention is not ownership.** A paragraph describing the issue in another plan is exactly this "not good enough" shape, even though it names the right repo — the gate needs the receiving plan to own it as work, not just refer to it.

- **Never:** a chat message, or the assumption that the next phase's session will have read this file.

**Doing the migration is not the same as it working.** On the work that produced this rule, all three of one review's deferrals were migrated thoughtfully, to defensible homes, and all three still went unread through four subsequent phases.
So: prefer *one* durable home over several well-placed ones, record it in the stamp's deferral list, and when in doubt put it where the next reader is already going to be looking rather than where it topically belongs.
