# The findings file — house format

The shape the merge stage writes and the fold edits.
The rules each field follows live in [`SKILL.md`](SKILL.md) (the Decision field, the Lint rule line, the conventions); this file is the layout.

Before finding 1, the file carries a lead, the calibration line, the `## Burn-down waves` section, and any plan questions as a `## Plan questions` section.
A plan question is a tracked item like a finding: it has a `Q` number, a Status, and a place in exactly one wave.
The `## Local Branch Reviews` stamp is not written here — the orchestrator opens it after the fold, in the planning doc or as the findings file's last section.

## Template

```markdown
# <ID or slug> — Code Review

Review of the committed work on `<branch>` (base `<short-base-sha>`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Sibling to [<planning-doc>.md](<planning-doc>.md).

**Calibrated against:** `.ai/review-calibration.md` — <one-line summary of the failure model>.
<Or, when this review wrote it: "**Calibrated against:** `.ai/review-calibration.md` — derived and filed by this review, unconfirmed — <one-line summary of the failure model>.">.
<When the manifest names a `calibration-ref`, the review read the file at that ref rather than the working tree's, so say so: "**Calibrated against:** `.ai/review-calibration.md` at `<ref>` — …".>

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

<One or two lines of framing — e.g. "Nothing here is correctness-breaking (High); the findings are fidelity gaps and consistency risks.">

---

## Burn-down waves

The numbered findings below are in severity order.
**This section regroups them into waves for burn-down** — batches that share a file, a decision, or both.

Each wave runs in two halves: **every decision in the wave gets made before any edit in the wave is started.**
Waves run in group order by default; within a group they can be taken in any order, in separate sessions.
A wave is batching, not bulk acceptance — any finding can still be rejected or deferred on its own.

**Each group leads with its settled fixes** — the findings whose `Decision` line reads `None needed`.
Those waves have no Decide half; they are still worked one at a time and can still be rejected.

**The merge bar: everything through [Wave N] lands before this merges.**
<One line on why that wave is the bar.>
Later waves may still land in the initial PR; the bar is what must, not what may.

### Pre-merge blockers

#### Wave 1 — settled fixes

No decisions in this wave.

- [3](#3-anchor) — <the single fix, one clause>.
- [8](#8-anchor) (High) — <the single fix, one clause>.
- [14](#14-anchor) — <the single fix, one clause>.

**Then edit:** <sequence, where one matters>.

#### Wave 2 — <what it is>

Findings [1](#1-anchor) (High), [5](#5-anchor), [19](#19-anchor).
<One line on what they share — the file cluster, the root cause, or the question.>
<Where a finding is here on the cost-after-live rule rather than on its own severity, say so and say what the later fix would cost.>

**Decide:**

- **<The fork>** — option A, or option B. <Recommendation and why.>
- **<The fork that closes two findings>** — if yes, finding N stops being reachable and closes with it.

- **[Q1](#q1-anchor)** — <the question, and what each answer changes>. <Recommendation, or why the answer belongs to a later phase.>

**Then edit:** <sequence, and why that order avoids rework>.

### Post-merge cleanup

#### Wave 3 — settled fixes

...

#### Wave 4 — <what it is>

...

### Optional enhancements

#### Wave N — <what it is>

...

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. <The question, as a title>

- **Status:** Open
- **Bears on:** [finding 2](#2-anchor)<, or the plan phase or tracker item whose work the answer changes>

<What is unsettled, why the review could not settle it, and what each answer would change.>

---

## 1. <Most-severe finding title>

- **Severity:** Medium
- **Effort:** Small
- **Decision:** <the fork, one clause — or `None needed — <the single fix>`>
- **Lint rule:** <only where earned — the rule, and why it earns one, one clause>
- **Status:** Open
- **Where:** [file.ts](../src/.../file.ts) — `symbolName`<, and every other location the defect occurs at>

<Crisp explanation: what's wrong, the failure mode (concrete input → wrong result), the plausible scenario that reaches it and what it costs, and the fix direction. No praise.>

---

## 2. <Next finding>

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — <the single fix, one clause>
- **Status:** Open
- **Where:** [file.ts](../src/.../file.ts) — `symbolName`

<Crisp explanation: what's wrong, the failure mode (concrete input → wrong result), the plausible scenario that reaches it and what it costs, and the fix direction. No praise.>

---

## 3. <Next finding>

...
```
