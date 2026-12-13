---
name: planning
description: Planning docs for in-flight work — where a plan lives, the folder shape it takes, and closing it out. Use when starting a plan for a piece of work, a ticket or an epic; creating or editing anything under a `planning/` directory; folding a shipped phase; working a plan's open questions; starting a child of parent work that was pre-planned; laying out work across several repos as work items; migrating a flat planning file to a folder; drafting a requested manual verification checklist; or closing a plan out when its work lands.
---

# Planning docs

A planning doc tracks in-flight work: the live plan, the decisions taken along the way, and how it landed.
It is committed, and it is scaffolding — deleted once the work lands.

**The repo's own context wins.** Before choosing a home or a shape, check the repo's agent context (`AGENTS.md`, `CLAUDE.md` and what they import) for anything it says about planning, such as where cross-repo plans live or which tracker owns what.
Where it speaks, follow it over this skill.

## Where it lives

Pick the home by the work's scope, not by where you happen to be working:

| Scope                                                    | Home                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| One repo                                                 | that repo's top-level `planning/`                                                                    |
| Several repos                                            | the home the repo's context names; without one, `planning/` in the repo that owns most of the work   |
| Considered-and-rejected research, with no work in flight | a decision record where the repo keeps them, such as an ADR folder or an agent-context doc, not here |
| Assignment, priority, due dates                          | the issue tracker; with no tracker, nowhere                                                          |

A plan for one change rides along on the feature branch with the pull request it describes.

## Naming

**Use the work's tracker ID when it has one.**
The folder is `<ID>-<slug>` (`ABC-142-survey-authoring-ui/`), the ID spelled as the tracker spells it, minus any character a path can't carry (`#142` becomes `142-…`).
Without an ID it is `<slug>` alone (`survey-authoring-ui/`).
Take the ID from what the user said, the branch name or a linked issue; never invent one, and ask only when an ID seems likely but none is in sight.
Keep the full slug either way: `ABC-142-survey-authoring-ui/`, not `ABC-142/`.

Where there is an ID, lean on it: the README links it, a child names its parent's, and work items can be named by it — see [`PLAN-README.md`](PLAN-README.md).

## The folder

Every plan is a folder, however small:

```text
planning/<ID>-<slug>/
  README.md     # the live plan — the only file re-read every session
  phases/       # one file per phase, named for what it builds, never numbered
  decisions/    # NNNN-<summary>.md — decisions a person made; append-only
  LOG.md        # folded-phase detail and anything worth keeping that isn't a decision
  reviews/      # code-review findings files, one per review
```

Create `phases/`, `decisions/`, `LOG.md` and `reviews/` when the first thing lands in each, not up front.
A small piece of work is a folder whose README is the whole plan.

**Why a folder:** a single planning file does three jobs with three lifetimes — the live plan (small, mutable, re-read every session), decisions (durable), and history (append-only).
Nothing ever harvests the append-only parts, so a flat file grows without bound, and every session that opens it pays for all of it.

## Starting a plan

1. If parent work already pre-planned this piece at `planning/<parent>/<child>/`, hoist that folder instead of starting fresh — see [`PARENT-WORK.md`](PARENT-WORK.md).
2. Otherwise create the folder in the home above, with a README built from [`PLAN-README.md`](PLAN-README.md).
3. Parent work — an epic, or any effort split into children — follows [`PARENT-WORK.md`](PARENT-WORK.md) from the start: its README is a routing table, never a work log.
4. Commit it.

## Committing as you go

**Commit planning changes as they happen**, not at the end: a new plan, a folded phase, a decision, a settled question.
A plan that sits uncommitted for days is invisible to anyone else and one stray reset from gone.

- **Where the repo exempts planning-only changes from review**, such as a branch-protection rule scoped to `planning/`, land them that way rather than holding them for the next code review.
  A change that touches code as well takes the usual review.
- **Remind the person, briefly.** When a session leaves planning changes uncommitted, say so in one line at the end — the person may prefer to commit them, and the reminder is what helps.

## Keeping the README lean

The README holds the live plan and nothing else: header, summary, what's known and blocked, the phase index, open questions, and the decisions index.
**Done when** no shipped phase has more than its index line, every pull request sits on its phase's line, and Status is a few words (`In flight`, `Blocked on <what>`) — never a history.

Entries in the decisions index are load triggers ("read when …"), not summaries of what the file says.

## Phases

- **Each phase that needs more than its index line gets a file**, `phases/<name>.md`, named for what it builds (`phases/import-job.md`, not `phases/03-import.md`).
  A phase file is a spec: what gets built, what done looks like, what is deliberately left out, and the questions the phase has to answer.
  A thin file is worse than none — write the phase on its index line until it has a spec's worth to say.
- **Phases are numbered in the index, never in filenames**, so reordering is an edit, not a rename.
  Split a phase as `2a`, `2b`; conventions in [`PLAN-README.md`](PLAN-README.md#phases-and-sub-phases).
- **A phase ships** → *fold* it: its index line becomes a one-line stub with the pull request link, its decisions go to `decisions/`, anything else worth keeping goes to `LOG.md`, and its phase file is deleted.
- **Work spread across several repos** can be laid out as work items with explicit dependencies instead of phases; the dependency graph and ready lists are generated, never drawn by hand — see [`WORK-ITEMS.md`](WORK-ITEMS.md).

## Decisions

- **A decision a person made** → a new `decisions/NNNN-<summary>.md`, numbered in order, never reused, and one "read when …" line in the README's index.
  Write the decision and why; no ADR ceremony.
- **A choice an agent makes while building** (a column name, an edge-case rule) goes in `LOG.md` instead.
  A numbered decision reads as settled, so an agent's choice stays open to revisiting at review until someone confirms it.
- **Superseding one** keeps the old file with `> Superseded by NNNN` at its top and collapses its index line.

## Open questions

- **They are plain, unlabeled bullets.** Refer to one by its theme ("the storage-layout question"), never "Q2" or "B": labels churn as questions resolve and the list reorders.
  In an inherited doc that already labels them, delete the resolved item and leave the gap rather than renumbering.
- **Work them one at a time.** Lay out the options with a recommendation and their tradeoffs, then wait for the person to decide.
  A lean the doc already has is context for the recommendation, not permission to decide.
  Settle only what was actually discussed, never undiscussed questions to shorten the list.
  Options offered in chat for a single decision may be lettered, since nothing points at them afterwards.
- **When one is decided**, fold the decision where it belongs — what we know, a phase, `decisions/` — and delete the question.
  Leave no "resolved" list and no pointer-bullets saying where each answer went.
  An area with nothing left open collapses to one line: "No open questions remain."

## Rules that hold everywhere

- **No time estimates or delivery dates.**
  Ordering, dependencies, blockers and what done looks like are plannable; scheduling, where there is any, lives in the tracker.
- **Phase scaffolding stays in `planning/`.**
  Phase numbers and titles never appear in commit messages, branch names, code, or docs outside `planning/`: "Phase 3" means nothing once the plan is deleted, while "Migrate vote routes to the repository" still does.
- **A deferral needs a home outside the folder** — the tracker, a roadmap, the repo's agent context — before the folder is deleted, or it is deleted with it.
- **A requested manual verification checklist** follows [`PLAN-README.md`](PLAN-README.md#manual-verification).

## Closing out

The folder is deleted when the work lands, and that deletion is the one moment knowledge is lost for good.
Work through every step; the repoint is the one that gets skipped.

1. **Harvest.** Read `decisions/` and `LOG.md`, judging each item against what actually shipped rather than what was planned.
2. **Place.** Code is the first source of truth, so most items need no new home: a decision the code already enforces is done.
   Promote only what the code doesn't readily reveal — the reason behind a choice, a rejected alternative worth not re-litigating, a constraint no config confesses — into the repo's agent context or its docs.
   Give every open deferral its home too.
3. **Repoint.** Run the repo's link check if it has one, then search the repo for the folder's path (`grep -rn '<folder-path>' .`, skipping dependency and build folders) for what a link check can't see: prose mentions and code comments.
   Fix or remove each one.
4. **Stamp.** Mark the work done wherever it is tracked: close or update the tracker item, move a roadmap entry to Done, or flip the parent's routing-table entry if this was a child.
5. **Delete** the folder, once step 3 comes back clean, and commit.

## A roadmap, if the repo wants one

`planning/ROADMAP.md` is optional: a durable parking lot for work not yet started, and the one planning doc that is never deleted.
Offer it when a repo has no tracker and ideas keep surfacing mid-task; never create one unasked.

- Its sections are In progress, Up next, Later and Done.
  Entries are bullets with a bold lead-in, never numbered.
- An entry in progress links its planning folder.
- A finished entry moves to Done with a `(shipped YYYY-MM-DD)` stamp, and is trimmed once it is a few months old and anything durable from it has a home.

## Migrating a flat planning file

Only for an in-flight doc the user chooses to migrate; new work starts as a folder.
See [`MIGRATING.md`](MIGRATING.md).
