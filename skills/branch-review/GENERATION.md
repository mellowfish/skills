# Generation — running the review and writing the findings file

Phase 1 of the `branch-review` skill: review the branch, write the findings file, open the stamp.
Read this alongside [`SKILL.md`](SKILL.md), which holds the shared contract — what the review produces, the committing rules, the stamp spec, and the conventions.
For working the findings down afterwards, see [`BURN-DOWN.md`](BURN-DOWN.md).

**You are the dispatcher, not the reviewer.**
Scripts do the deterministic prep, subagents do every judgment, and they hand off to each other through files in a run directory.
What reaches your context is each script's printed line, each agent's one-line return, and at the end `outcome.txt`.
Keeping it that way is the point of the pipeline: the review's expensive half — the diffs, the raw findings, the validation reads, the cuts — happens in contexts that are thrown away.

```text
1  orchestrator   commit the branch's own work in
2  prepare        script  → <run>/manifest.md, changed-files.txt, context/calibration.md, context/prior/
   fence          probe   → <run>/fence-probe.md, then check-fence finds fence-armed
3  context        agent   → context/doomed.md, settled.md, plan-notes.md, cross-repo-requests.md, areas.md (+ a derived calibration)
   fetch          script  → context/cross-repo/
   assemble       script  → areas/<area>.diff, prompts/<area>.md
   review:<area>  agent×N → raw/<area>.txt
   merge          agent   → the findings file, merge-notes.txt, sweep/plan.md
   sweep:<batch>  agent×M → sweep/<batch>.txt
   fold           agent   → the findings file updated, outcome.txt
4  orchestrator   stamp from outcome.txt
5  orchestrator   commit, report
```

Every script runs as `node <skill-dir>/scripts/branch-review.ts <subcommand>`, from inside the reviewed repo, where `<skill-dir>` is this skill's folder.
**The session itself must be running in the reviewed repo** (or its worktree), not just pointing its scripts there: the write fence resolves the repo root from the session's working directory, so a session started elsewhere has every agent's writes refused.
When it isn't, hand the review to a session started there rather than running it from here.
It must also stay there, never `cd`-ing out; see [`SKILL.md`](SKILL.md) → "What both phases share".
`<run>` below is the repo-relative run directory `prepare` prints, under `.branch-review/` at the repo root, which ignores itself.

## A light review — the same pipeline, one area

A light review is for a "quick review", or a diff that is one coherent area (one module, roughly a couple hundred changed lines).
It runs every stage; "light" means only that `areas.md` has one area and `sweep/plan.md` has one batch.
Say so in the context agent's spawn line (`Light review: one area.`) so it doesn't split the diff.

The merger skips the waves below roughly a dozen findings and says the file is one sitting; burn-down still presents it in batches of up to four, never one finding per turn — see [`BURN-DOWN.md`](BURN-DOWN.md).

When the user asks for burn-down in the same session and it resolves every finding with nothing deferred or handed off, the deletion gate is already clear, so the user may ask for the findings file to be deleted in burn-down's own commit; the stamp's resolution notes carry the record where the stamp lives in a planning doc, and when it lived in the findings file the record goes with it.

**Never review the diff inline instead.** Quick reviews that skipped the reviewer or the sweeper produced most of the findings their burn-downs dismissed as noise, and one inline review missed a fix the user then had to point out; the gates are what a light review keeps.

## 1. Get the branch committed

**The review runs against committed state only** — [`SKILL.md`](SKILL.md) → "What both phases share" has the why.
`prepare` diffs `<base>..<head sha>` whatever the tree holds, so uncommitted work is not reviewed — it is silently left out.
The first act is therefore to make the branch reviewable.

**On a teammate's PR, skip this step entirely** — their branch is never committed to.
[`TEAMMATE-PR.md`](TEAMMATE-PR.md) replaces it, and step 5, with a local-only review branch.

```bash
git status --short                                       # is the tree dirty?
git --no-pager log --oneline "$(git merge-base origin/HEAD HEAD)"..HEAD
```

The base is the remote's default branch unless told otherwise.
If the branch was cut from another feature branch (check `git log` and the planning doc), that parent is the base — pass it to `prepare` as `--base`.

**If the tree carries the branch's own work, commit it before reviewing** — explicit paths, as a new commit or an amend by the rule in [`SKILL.md`](SKILL.md) → "When it commits".

- **Stage explicit paths, and only the branch's work.** Scratch files, local agent output, another agent's work in progress and editor droppings stay untracked and stay out of the review.
  Say at report-back what you swept in and what you left behind.
- **Untracked files that are plainly part of the changeset get committed in** — everything the reviewers see is in the diff.
  A file whose membership is genuinely ambiguous is the place to ask rather than guess.
- **A branch with no commits ahead of the base** is the one stop-and-ask case.
  Creating a branch's first commit is a different act from adding to one that has work on it.

**Then rebase onto the current base when the branch is behind it** (`git fetch origin` and `git rebase origin/<default>`, or the parent branch's remote ref).
`prepare` refuses a branch that is behind, because the review and the stamp's base should both describe the code as it would merge today.
A rebase that conflicts is a stop-and-ask: resolving it is the branch author's work, not the review's.
On a branch that was already pushed, the rebase means its next push is a force-push; say so at report-back, and push only by the rule in "When it commits".

## 2. Prepare the run

```bash
node <skill-dir>/scripts/branch-review.ts prepare [--base <ref>] [--output <repo-relative path>] [--pr <n>]
```

It prints `run: <run>` and one summary line: mode, branch, the base and head short shas with the ref the base came from, the file count, how the planning doc was found, the findings-file path, whether a calibration is filed, and how many earlier passes it collected.
It also prunes runs older than 90 days.

- **`--output`** names the findings file when the derived name is wrong: a phased plan's `<ID>-phase-N-code-review.md`, or a re-review's `-second-pass` suffix.
  A plan with a `## Phases` section is refused without it, so read the plan for the phase this branch covers before running `prepare`.
  The name rules are in [`SKILL.md`](SKILL.md) → "What it produces".
  It must sit under a `planning/` folder and end `-code-review….md`, since that is the only place the merge stage can write.
- **A refusal is a sentence telling you what to pass** — an output that already exists (a re-review is its own file), no commits ahead of the base, a detached HEAD, a branch name with nothing usable to name the file for.
  Fix the cause and re-run; nothing was written.
- **The planning doc is found by the tracker ID in the branch name — a folder or file named for it — or, with no ID, by a plan folder named exactly as the branch; `none` means the work has no plan.** Never point the review at some other plan the branch touches or the repo holds; review without one.
- **`--pr <n>`** is teammate-PR mode — see [`TEAMMATE-PR.md`](TEAMMATE-PR.md).
- **`--brief <file>`** hands the run what the person knows; see "The run brief" below.
- **`--calibration-ref <ref>`** reviews against the `.ai/review-calibration.md` at another ref, such as an unmerged branch that updates it, in place of the working tree's.
  The manifest records the ref, and nothing in the repo changes.

### The run brief

When the person brings context to a review — a brief file, a counterpart pull request, points already handled elsewhere, defects they suspect or another agent's pass turned up — **write it as a run brief and pass it with `--brief`**, rather than patching a run's files or adding lines to an agent's spawn prompt.
Write it outside the tracked tree, such as in the session's scratch directory; a brief the person already wrote is passed as it is.

```markdown
# Brief

## Settled
- The logging difference is handled on the counterpart PR; no comment here.

## Counterpart
- other-client PR #123 at head abc1234, checkout ~/code/other-client: compare the two and file each divergence against the side that is wrong.

## Leads
1. Retrying a webhook batch redelivers only the last event: each per-event call replaces the single pending retry.
```

- **Everything but `## Leads` goes to the context agent**, as `context/brief.md`, which turns it into settled decisions, cross-repo requests at the refs it names, and area steers.
  Any headings work; the context agent reads it as prose.
  The one exception is a heading that reads as leads: it must be exactly `## Leads`, and `prepare` refuses a near miss such as `## Leads:` or `# Leads`, which would otherwise hand the leads to the context agent.
- **`## Leads` is withheld from every reviewer** and goes only to the merge stage, as `leads.md`, once the reviews are in.
  The merger checks each lead against the merged findings and files a lead the reviewers missed when the code bears it out, so a suspected defect neither steers the review nor goes missing from it.
  Each lead is its own list item.
- **A calibration change named in the brief becomes `--calibration-ref`**, since only the script can read a file at a ref.

### Arm the fence

The agents may write only inside the run directory, plus the one repo file each owns, and the plugin's hook is what holds them to it.
A hook that never fires blocks nothing and says nothing, so prove it fires before any agent is spawned:

1. Write `<run>/fence-probe.md` with the Write tool, any content.
   The hook sees the write and leaves `fence-armed` beside it.
2. Run `node <skill-dir>/scripts/branch-review.ts check-fence <run>`.
   It prints `fence armed` and logs the stage; `assemble` refuses to run without it.

**A refusal saying the hook did not fire stops the review.** The `review` plugin is not enabled in this session, or its hook is not loading, so the agents would write unfenced, and some would not exist under their `review:` names.
Spawn none, and tell the user what the refusal said; never write `fence-armed` yourself.

## 3. Run the stages

**After every stage, log it** — the log is what lets a failed run resume ([below](#resuming-a-run)):

```bash
node <skill-dir>/scripts/branch-review.ts log <run> <stage> done|failed <the agent's return line, or the script's>
```

Stage names are `context`, `fetch`, `assemble`, `review:<area>`, `merge`, `sweep:<batch>`, `fold`; a fanned-out stage logs one line per agent.
The `fence` stage is logged by `check-fence`, never by hand.

Spawn every agent with the exact one-line prompt below and nothing else.
**Their doctrine lives in their definitions, and their inputs are on disk** — a spawn prompt that restates either drifts from the definition and quietly overrides it.

1. **Context.** Spawn `review:review-context`: `Run directory: <run>` (plus `Light review: one area.` when it is one).
   It writes doomed surfaces, settled decisions, the cross-repo requests and the area grouping, and — when no calibration is filed — derives one into the repo's `.ai/review-calibration.md`.
2. **Fetch.** `branch-review.ts fetch <run>` reads the requested sibling-repo facts at the ref the agent named, so no reviewer reads a sibling checkout sitting on whatever branch it happens to be on.
   `nothing to fetch` exits zero and counts as done.
   A request it cannot read exits non-zero, and `assemble` then refuses rather than hand reviewers a fact block with a repo missing.
   Log `fetch` failed; when the error is in the request — a wrong checkout path, a ref that doesn't exist — re-run the context stage, which owns the request file.
3. **Assemble.** `branch-review.ts assemble <run>` writes each area's diff and its reviewer prompt.
   It refuses unless every changed file lands in exactly one area; a refusal means `areas.md` is wrong, so re-run the context stage rather than editing the file yourself.
4. **Review.** Spawn one `review:code-reviewer` per area in the assemble line, **all in one message**: `Read <run>/prompts/<area>.md and follow it`.
5. **Merge.** Once every review has returned `wrote`, spawn `review:review-merger`: `Run directory: <run>. Job: merge`.
6. **Sweep.** The merge's return names the batch count.
   Spawn one `review:finding-sweeper` per batch, all in one message: `Run directory: <run>. Batch: <n>`.
   A count of zero skips the sweep; the fold still runs.
7. **Fold.** Spawn a **fresh** `review:review-merger`: `Run directory: <run>. Job: fold` — never a continuation of the merge's agent; it works only from the files.

**Don't read what the stages write** — not the raw findings, not the prompts, not the findings file between the merge and the fold.
The one stage output you read is `outcome.txt`, after the fold; when the stamp goes in the findings file, read that file's headings and its last section too, to place the stamp after it.
The exception is a derived calibration, which step 5 quotes from the repo's `.ai/review-calibration.md`.

**A `failed:` return stops the run.** Log it, then deal with its cause: re-spawn the stage once when the reason is transient, otherwise report the reason to the user.
A refusal reading `Subagents should return findings as text, not write report files` is never transient — Claude Code judged the file's name a report, and a re-spawn is refused the same way; report it, since the fix is a name in the skill.
A `wrote` return whose file is missing is a failed stage too — above all a fold with no `outcome.txt`, which has already edited the findings file, so re-spawning it would fold twice: report it instead.
Never do a failed stage's work yourself, and never write its file from what its return said, and never dispatch a later stage around a missing one — the merger refuses to merge around a missing area, and the fold around a missing batch.

### Resuming a run

```bash
node <skill-dir>/scripts/branch-review.ts status <run>
```

It prints `next:` with the stage, or the set of fanned-out agents, still to dispatch, and the reason for the last failed attempt at each.
A later session asked to "resume the review" runs `status` against the newest run under `.branch-review/` and dispatches from there, arming the fence again first when `status` names it.
The log, not the files on disk, says what finished: an agent that died mid-write leaves a partial file and no `done` line.

## 4. Stamp the review

**Always open a stamp.** Its host is the manifest's `stamp-host` — the planning doc, or `findings-file` for the findings file's own last section:

```bash
grep -E '^- (stamp-host|findings-file):' <run>/manifest.md
cat <run>/outcome.txt
date "+%Y-%m-%d %H:%M"
```

See [`SKILL.md`](SKILL.md) → "Where the stamp lives"; never create a planning doc to hold one.
Open it in the **same turn** as the run finishes, before reporting back, so a session that ends early still leaves the record behind.
The full spec is in [`SKILL.md`](SKILL.md) → "The stamp".
At generation you write the label, the `Ran against` line (base and head from `prepare`'s line, the findings file's name, the clock), and the finding summary — `outcome.txt`'s `tally` and `about`.

**When `outcome.txt` says `calibration: derived — unconfirmed`**, say so in the finding-summary line ("… — calibration derived and filed by this review, unconfirmed").
The findings file is deleted eventually, so this is the only durable record that the review's severities rested on an inferred failure model.

## 5. Commit, report

**Do this without being asked.** The mechanics and the reasoning are in [`SKILL.md`](SKILL.md) → "When it commits"; what follows is only what is specific to generation.

**Format those paths first** — the findings file, the stamp's host, and `.ai/review-calibration.md` when this review derived it.
The agents have no shell, so nothing upstream ran the formatter.

Stage those same paths and commit them, as a new commit or an amend by the repo's rule; push only when the repo's context or the person says to.

- **The derived calibration goes in this same commit.** It is not a separate routing question.
- **Nothing else gets staged** — the run directory ignores itself, and step 1 already committed the branch's work.

Then report: the findings-file path, `outcome.txt`'s tally, its settled-versus-forks count, its merge bar, its `cuts` digest, its `plan-questions` line, its `leads` line when the run had leads, naming each lead not filed and why, the ref the calibration came from when `--calibration-ref` named one, whether the planning doc was stamped or the stamp went in the findings file, and the commit — with the pull request's URL when the branch was pushed and has one.
Don't paste the file back.
**The report ends the turn, never with an offer to begin.**
Burn-down starts when the user asks for it, and goes best in a fresh session, since generation leaves too little context for it.
So close the report with one line naming the next step, not asking about it: to work these findings down, start a fresh session (`/clear` in Claude Code) and ask to work through the review findings.

**When the calibration was derived by this review, quote `.ai/review-calibration.md` in that same report** so the failure model can be corrected on the spot.
This is a question about the content, not about where the file lives — the file is already committed.
Only a confirmation of the content removes the provenance line; if it doesn't come, leave the line and let the next review that reads an unconfirmed calibration re-ask.
