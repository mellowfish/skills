# migrate-branch-review — Code Review

Review of the committed work on `migrate-branch-review` (base `55c24bb`, from `origin/main`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Sibling to [README.md](../README.md).

**Calibrated against:** `.ai/review-calibration.md` — a public repo of skills installed by strangers: steering text and cross-file contracts fail silently, scripts fail loudly and are rerun, the write-fence hook can fail open or closed, installed copies are never recalled, and leaks or unpermitted irreversible actions are High.

Each item carries a **Severity** (impact), an **Effort** (size of the fix), and a **Decision** line.
Severity and Effort are bucketed, spelled-out labels — no numbers, no time estimates.
`Decision: None needed` means the fix is settled and there is nothing to weigh; anything else states the fork someone has to answer.
A **Lint rule** line, where present, proposes a rule that removes the defect's whole class; it is asked as its own yes beside the fix and never makes the finding a fork.
Decide them individually — accept or reject each on its own, settled or not.
A **Where** line records the code as it stood when the finding was filed and is not updated on a fix; the **Resolution** line names where the fix landed.

Severity scale: **High** (correctness/data risk), **Medium** (real gap, bounded blast radius), **Low** (contained business edge case or brittleness).
Every finding names the plausible scenario that reaches it and what that costs; "technically possible" is not a severity.
Whether infrastructure failure modes are out of scope is set by the calibration above, not assumed.
Effort scale is relative sizing for prioritization, not a time estimate: **Extra-small** (one spot), **Small** (contained, single-spot change), **Medium** (a few coordinated changes or new tests), **Large** (cross-cutting, touches several modules).

Nothing High survived: no leak of personal or workplace detail, and no path to a push or a post without the installer's word.
The findings are a write fence whose allowances and tool boundary are wider than their tests pin, contract gaps between the scripts and the text that drives them, and steering text that contradicts itself.

---

## Burn-down waves

The numbered findings below are in severity order.
**This section regroups them into waves for burn-down** — batches that share a file, a decision, or both.

Each wave runs in two halves: **every decision in the wave gets made before any edit in the wave is started.**
Waves run in group order by default; within a group they can be taken in any order, in separate sessions.
A wave is batching, not bulk acceptance — any finding can still be rejected or deferred on its own.

**Each group leads with its settled fixes** — the findings whose `Decision` line reads `None needed`.
Those waves have no Decide half; they are still decided individually and can still be rejected.
The pre-merge group has none: every pre-merge finding is a fork.

**The merge bar: everything through [Wave 4](#wave-4--the-filed-calibration) lands before this merges.**
Installed copies are never recalled, so the fence's boundary, the misplaced-output path and the steering every findings file copies have to be right in the first published version.
Later waves may still land in the initial PR; the bar is what must, not what may.

### Pre-merge blockers

#### Wave 1 — the write fence and the findings path

Findings [1](#1-the-fences-write-globs-cross-folder-boundaries), [2](#2-nothing-pins-that-a-fenced-agent-writes-only-through-write-or-edit-or-ships-in-one-plugin), [3](#3-an-absolute-output-path-loses-its-leading-slash-and-passes-every-check).
All three sit on `FINDINGS_PATTERN`, the fence's allowlists, or the check `prepare` runs against them; the calibration makes the fence a boundary.

**Decide:**

- **The fence's allowances (1)** — narrow the globs so `*` stops crossing `/` where it shouldn't (the findings basename must match `*-code-review*.md` under a segment equal to `planning`), or scope each agent to its own run directory and the merger to the run manifest's `findings-file`, which also stops it overwriting an earlier pass's file or another run's files, at the cost of the fence reading a manifest.
  Either way, add refusal cases and retire the test that pins `*` crossing `/` as intended; neither option closes 3, whose prefix is a path above `planning/`.
- **The tool boundary (2)** — pin it in `bin/review-plugin.test.ts` (every listed agent has a `tools:` line within `Read, Grep, Glob` plus the matcher's tools, and no other plugin lists a `skills/branch-review/agents/` path, which `check-marketplace.ts` would also need to refuse), or also add `disallowedTools` to the agents' frontmatter.
- **An absolute `--output` (3)** — refuse any absolute or `..`-bearing output, or rewrite one under the repo root to repo-relative and refuse the rest.

**Then edit:** `fence.ts` and its tests for 1, then `cli.ts` and `prepare.ts` for 3, since 1 changes the glob `prepare` checks against; 2 is test-and-lint only and independent.

#### Wave 2 — contracts between the scripts and the text that drives them

Findings [4](#4-earlier-passes-are-matched-by-a-raw-name-prefix), [6](#6-teammate-follow-up-rounds-rebase-onto-the-head-branch-name-which-is-the-wrong-code-for-a-fork), [7](#7-the-context-agent-is-never-told-a-cross-repo-section-name-must-be-a-safe-file-name).
Each is a place where a script and the text or agent feeding it disagree about a name or a ref, and the run goes on with the wrong one or stalls.

**Decide:**

- **Prior-pass matching (4)** — key the prefix on the work's identity (the ticket with a digit boundary, else the plan folder or branch slug) followed by `-`, or keep the stem-from-output and add only the ticket boundary, leaving the ticketless second-pass miss.
- **Follow-up rounds on a fork PR (6)** — key the rebase and the ancestry check on `headRefOid` after `git fetch origin pull/<n>/head`, or keep the branch name and stop to ask when the PR is cross-repository.
- **The cross-repo section name (7)** — state the `[A-Za-z0-9._-]+` rule in the context agent's output 4, or have `fetch` accept `owner/repo` and derive the file name from its last segment.

**Then edit:** any order; the three touch different files.

#### Wave 3 — the burn-down pacing text

Finding [5](#5-one-at-a-time-still-steers-burn-down-in-six-places), here on the cost-after-live rule: every findings file written before the fix carries the old template lead until it is deleted.

**Decide:**

- **How the six lines change (5)** — reword each in place to say each finding is decided on its own while presentation is batched, or replace each restatement with a pointer to `BURN-DOWN.md`'s batching rule so the rule has one home.
  The pointer leaves fewer copies to drift; the template lead in `FINDINGS-FILE.md` still needs a sentence of its own, since it is copied into files read without the skill.

**Then edit:** the `FINDINGS-FILE.md` template line first, since the merger copies it into every findings file.

#### Wave 4 — the filed calibration

**Decide:**

- **[Q1](#q1-should-this-branch-commit-the-filed-calibration)** — commit `.ai/review-calibration.md` on this branch, or leave it out of the repo.
  Recommend committing it here: the review ran against it, and nothing in the pipeline commits a calibration it didn't derive.

**Then edit:** stage the file by explicit path in the branch's commit, after a leak read.

### Post-merge cleanup

#### Wave 5 — settled fixes

No decisions in this wave.

- [10](#10-the-merger-has-no-empty-form-for-the-sweep-plan) — say the sweep plan is always written, with only its title when nothing survived.
- [13](#13-a-run-with-a-calibration-ref-names-the-working-trees-calibration) — have the calibration line name the manifest's `calibration-ref`, in the template and the merger.

**Then edit:** 13 touches `FINDINGS-FILE.md` and `review-merger.md`, which 10 also edits; do them together.

#### Wave 6 — what reaches the context agent and the reviewers, and the light-review record

Findings [8](#8-leads-under-any-heading-but-exactly-leads-reach-the-context-agent), [11](#11-merge-only-notes-land-in-every-reviewers-settled-and-doomed-lists), [12](#12-the-context-agent-is-told-the-planning-doc-is-found-by-ticket-alone), [14](#14-a-light-reviews-same-session-delete-leaves-no-committed-resolved-stamp).
8, 11 and 12 are text that reaches the context agent or the reviewers wrongly — meant for the merger, or describing the manifest inexactly; 14 is a record the text promises and does not produce.

**Decide:**

- **Near-miss leads headings (8)** — refuse a heading that starts with "lead" but isn't exactly `## Leads`, or widen the match to accept a trailing colon or qualifier.
- **The merge-only notes (11)** — move them to a file only the merger reads, or keep them in `settled.md` and `doomed.md` and tell reviewers the marked lines are merge notes, not decisions.
- **The planning-doc line (12)** — reword it to match how `findPlanningDoc` actually works, or drop the rule and tell the agent to trust the manifest's `planning-doc`.
  Both edit `review-context.md`, as 11 does.
- **The light-review delete (14)** — commit the completed stamp before the delete lands, or drop the "`git log` does" clause in both places and accept that the record goes.

**Then edit:** 11 and 12 together in `review-context.md`; 8 and 14 in any order.

Raised during this wave's burn-down: [16](#16-a-stray-doc-comment-sits-above-deriveoutputpath), a settled fix.

#### Wave 7 — the best-effort fetches and the repo's own context

Findings [9](#9-the-best-effort-fetches-in-prepare-can-stall-on-a-credential-prompt), [15](#15-the-repos-own-agent-context-still-describes-the-marketplace-before-review-shipped).
Two small, unrelated forks, each between a point fix and one shared home.

**Decide:**

- **The fetch guard (9)** — copy `GIT_TERMINAL_PROMPT=0` onto both `prepare` fetches, or extract a shared best-effort fetch helper for `fetch.ts` and both `prepare` sites, optionally also setting `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`.
- **The stale context lines (15)** — reword each line in place, or point `project.md`'s lint line at `workflow.md`'s table so the check is described once.

**Then edit:** any order.

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. Should this branch commit the filed calibration

- **Status:** Answered
- **Resolution:** Committed — the brief for this review said to commit the filed calibration in the review's own commit, and [.ai/review-calibration.md](../../../.ai/review-calibration.md) landed there.
- **Bears on:** phase 7, landing the branch on `main`

`.ai/review-calibration.md` is untracked in this worktree, so it is not in the reviewed diff and will not reach `main` with the branch.
`prepare` read it from the working tree and recorded it as `filed`, so generation's closing commit, which commits a calibration only when the review derived it, leaves it out too.
Committing it makes every later review of this repo run against the same failure model; leaving it out means the next review on a clean checkout derives one afresh.
The plan does not say which is intended.

---

## 1. The fence's write globs cross folder boundaries

- **Severity:** Medium
- **Effort:** Small
- **Decision:** Narrow the globs so the findings basename must match `*-code-review*.md` under a segment equal to `planning`, plus refusal tests — or scope each agent to its own run directory and the merger to the run manifest's `findings-file`, which also closes overwriting an earlier pass's file or another run's.
- **Status:** Fixed
- **Resolution:** Narrowed the globs (the cheaper option: overwriting an earlier findings file has never happened in long use of the original skill, so manifest-scoping was not worth the fence reading manifests).
  In [fence.ts](../../../skills/branch-review/scripts/lib/fence.ts) `*` now stays inside one path segment and `**/` stands for whole segments; the findings pattern is `**/planning/**/*-code-review*.md` and the run-directory entry is `.branch-review/*/**`, which no longer reaches `.branch-review/.gitignore`.
  The test pinning `*` across `/` is replaced, with refusal cases for a nested file under a `-code-review` folder, a `replanning/` prefix, `.planning/` and the run directory's `.gitignore`.
  Earlier findings files and other runs' files stay writable, by choice.
- **Where:** [fence.ts](../../../skills/branch-review/scripts/lib/fence.ts) — `FINDINGS_PATTERN` (line 15), the doc comment on `FENCED` (lines 17–18), `FENCED`, the `${RUNS_DIR}/*` entry for all four agents and the merger's findings entry (lines 22–25), `globMatch` (line 41); [fence.test.ts](../../../skills/branch-review/scripts/test/fence.test.ts) — "matches the whole string, with \* crossing /" (lines 19–27), "denies everything else" (line 62); [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) — `plan`, the `globMatch(FINDINGS_PATTERN, output)` check (line 271), which shares the pattern; [README.md](../../../skills/branch-review/README.md) — "the findings path `prepare` accepts is the one the merger may write" (line 58)

`*planning/*-code-review*.md` compiles to `^.*planning/.*-code-review.*\.md$`, and `*` crosses `/`.
So the merger may write `planning/improve-code-review/README.md` (every `.md` under a plan folder whose name contains `-code-review`), anything under a segment that merely ends in `planning` (`replanning/`, `.planning/`), and every earlier findings file in the repo, including one still holding deferrals, which the calibration rates High to lose.
The same stateless `${RUNS_DIR}/*` entry lets any fenced agent overwrite another run's `manifest.md` or `fence-probe.md`, or `.branch-review/.gitignore`, whose `*` keeps run files out of git.
The refusal tests pin only `planning/README.md` for the merger, and a test pins the crossing as intended.

Plausible edit: someone adds a segment-aware wildcard to `globMatch`, or relaxes the pattern so plans under `docs/plans/` are supported; nothing on the refusal side would notice.
The calibration makes a missing test on what the fence allows a legitimate finding here.

Fix direction: match the basename against `*-code-review*.md` separately and require a directory segment equal to `planning`, then add refusal cases for a nested file under a `-code-review` folder and a `replanning/` prefix.
A stateless glob still cannot tell this run's findings file from an earlier pass's, or this run's directory from another's; scoping each agent to the manifest would, at the cost of the fence reading one.

---

## 2. Nothing pins that a fenced agent writes only through Write or Edit, or ships in one plugin

- **Severity:** Medium
- **Effort:** Small
- **Decision:** Extend `bin/review-plugin.test.ts` to assert every listed agent has a `tools:` line within `Read, Grep, Glob` plus the matcher's tools, and have the marketplace lint refuse an agent file listed by more than one plugin — or also add `disallowedTools` frontmatter to the agents.
- **Status:** Fixed
- **Resolution:** [review-plugin.test.ts](../../../bin/review-plugin.test.ts) now asserts every listed agent has a `tools: [...]` line within `Read, Grep, Glob` plus the fence matcher's tools, read from the matcher itself; [check-marketplace.ts](../../../bin/check-marketplace.ts) refuses an agent file listed by two plugins.
  `disallowedTools` was not added: it matters only when `tools:` is missing, which the test now refuses.
- **Where:** [review-plugin.test.ts](../../../bin/review-plugin.test.ts) — "lists exactly the agents the fence covers" (line 27); [check-marketplace.ts](../../../bin/check-marketplace.ts) — the unlisted-agent check, which requires "at least one plugin" (lines 13, 112–117); [fence.ts](../../../skills/branch-review/scripts/lib/fence.ts) — `judge`, which passes any `<other>:<agent>` unfenced (line 98); [marketplace.json](../../../.claude-plugin/marketplace.json) — the `review` entry's `hooks.PreToolUse[0].matcher` (line 39); `tools:` (line 4) in [review-context.md](../../../skills/branch-review/agents/review-context.md), [code-reviewer.md](../../../skills/branch-review/agents/code-reviewer.md), [review-merger.md](../../../skills/branch-review/agents/review-merger.md) and [finding-sweeper.md](../../../skills/branch-review/agents/finding-sweeper.md); [README.md](../../../skills/branch-review/README.md) — "Every review agent is shell-less" (line 46) and "a repo test ties the two lists together" (line 59), neither enforced beyond names

The fence is three parts: the `Write|Edit` matcher, the `review:` prefix, and the agent names.
The test pins the matcher and the names, but not that a fenced agent can write only through the matched tools.
Today every agent's `tools:` is within `Read, Grep, Glob, Write` (plus `Edit` for the merger), but an agent given `Bash` or `NotebookEdit`, or with its `tools:` line dropped so it inherits every tool, writes outside the matcher with no error; the marker check proves only that the hook fires for `Write`.
Likewise an agent file listed by a second plugin comes up as `<other>:code-reviewer`, which `judge` lets through by design, and `check-marketplace.ts` allows one agent file in several plugins.

Plausible edit: giving `review-context` `Bash` back so it can run `git log`, which the skill's README records as considered and rejected; or listing `code-reviewer` in a second plugin when the "other kinds of review" or an all-skills plugin arrives.
The calibration rates an agent shipping unfenced High; this is Medium because today's lists are correct.

---

## 3. An absolute output path loses its leading slash and passes every check

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** Refuse an absolute or `..`-bearing `--output` — or rewrite one under the repo root to repo-relative and refuse the rest.
- **Status:** Fixed
- **Resolution:** [cli.ts](../../../skills/branch-review/scripts/lib/cli.ts) strips only a leading `./`; `repoRelativeOutput` in [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) converts an absolute `--output` inside the repo to repo-relative with a warning on stderr, and refuses one outside it or any `.` or `..` segment.
  Tested through the CLI's `run` in [prepare.test.ts](../../../skills/branch-review/scripts/test/prepare.test.ts).
- **Where:** [cli.ts](../../../skills/branch-review/scripts/lib/cli.ts) — HELP, `--output <repo-relative path>` (line 9), and `parsePrepare`, `out.output = v.replace(/^\.?\//, "")` (line 38); [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) — `plan`, the glob and existence checks (lines 271–283); [prepare.test.ts](../../../skills/branch-review/scripts/test/prepare.test.ts) — "refuses an --output the merger's write fence would refuse" (line 332); every test calls `prepare()` directly, so the strip in `parsePrepare` is never exercised

The regex strips a bare leading `/` as well as `./`, so `--output /home/alice/acme/planning/x-code-review.md` becomes `home/alice/acme/planning/x-code-review.md`.
That passes the glob (the leading `*` matches `home/alice/acme/`) and the existence check, lands in the manifest as `findings-file`, and the merger writes `<repo>/home/alice/acme/planning/x-code-review.md`, which the fence allows.
Generation step 5 then formats, stages and commits a findings file under a directory tree spelling out the person's home path.
A `../planning/…` output also passes `prepare` and fails only at the merge, after every reviewer has run, which is what the comment above the glob check says it exists to prevent.

Writer: the orchestrating agent passes `--output`; GENERATION says repo-relative, but agents habitually pass absolute paths.

Fix direction: stop stripping a bare `/`; in `plan`, make an absolute path under the repo relative and refuse any other absolute path or `..` segment; add a case beside the existing refusal test, through `parsePrepare` so the CLI path is covered.

---

## 4. Earlier passes are matched by a raw name prefix

- **Severity:** Medium
- **Effort:** Small
- **Decision:** Key the prefix on the work's identity — the ticket with a digit boundary, else the plan folder or branch slug `deriveOutputPath` used — followed by `-`; or keep the stem-from-output and add only the ticket boundary, leaving the ticketless second-pass miss.
- **Status:** Fixed
- **Resolution:** `priorPasses` in [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) now takes the work's identity — `workIdentity` in [planning.ts](../../../skills/branch-review/scripts/lib/planning.ts), the ticket, else the plan folder or flat doc stem, else the branch slug, which `deriveOutputPath` now names files for too — and matches with `isFindingsFileFor`, which requires a `-` after it.
  Falls back to the output's stem only when no identity exists.
  Tests: an `ABC-90` file no longer joins `ABC-9`'s passes, and a ticketless second pass finds `work-code-review.md` but not `workflow-code-review.md`.
- **Where:** [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) — `priorPasses`, `stem`/`prefix`/`wanted` (lines 85–94), and the refusal message naming `-second-pass` and `-phase-N-` forms (line 281); [planning.ts](../../../skills/branch-review/scripts/lib/planning.ts) — `startsWithTicket` (line 21), the boundary check to share; [prepare.test.ts](../../../skills/branch-review/scripts/test/prepare.test.ts) — "collects prior passes from tracked files and deleted history" (line 434, ticket path only)

Two failures in the same lines:

- **No ticket boundary.** With ticket `ABC-1`, `startsWith("abc-1")` also accepts `ABC-12-code-review.md` and `ABC-100-phase-2-code-review.md`, tracked or deleted anywhere in `git log --all`.
  `planning.ts` already guards this case for planning docs.
- **A ticketless stem comes from the output name, not the work.** A re-review named `work-code-review-second-pass.md`, as `SKILL.md` and `prepare`'s own refusal message prescribe, gives the stem `work-code-review-second-pass`, which the first pass `work-code-review.md` does not start with; a ticketless phased plan's `x-phase-2-code-review.md` never sees `x-phase-1-code-review.md`.
  The other way, branch `work` collects `workflow-code-review.md`.

Writer: `prepare` derives the prefix itself, from the ticket or the `--output` names the skill text prescribes.
The context agent turns each prior file into settled lines ("a finding that re-files it with no new evidence is not filed"), so another ticket's rejections silently suppress real findings, and a missed first pass lets the second re-file everything its burn-down rejected; the manifest's count is the only trace.

Fix direction: derive the prefix from the work identity and require a `-` or the ticket's digit boundary after it, pinned by a unit test on a pure predicate.

---

## 5. One at a time still steers burn-down in six places

- **Severity:** Medium
- **Effort:** Small
- **Decision:** Reword each line in place to say each finding is decided on its own while presentation is batched up to four — or replace each restatement with a pointer to `BURN-DOWN.md`'s batching rule (line 24), so the rule has one home.
- **Status:** Rejected
- **Resolution:** The premise does not hold: read in context, each line means that every finding gets its own decision and fixes are applied in sequence, which is what the batching rule keeps — it batches presentation, never acceptance.
  `FINDINGS-FILE.md` line 26 is about working the fixes in sequence, line 48 about settled fixes still being accepted one by one, `BURN-DOWN.md` line 93 about not folding distinct findings into one decision, and `TEAMMATE-PR.md` line 64 already names block presentation beside it.
  The one line naming a rule that no longer goes by that name, `BURN-DOWN.md` line 48's "the whole one-at-a-time rule", now reads "the rule that every finding gets its own decision".
- **Where:** [FINDINGS-FILE.md](../../../skills/branch-review/FINDINGS-FILE.md) — template lead "Work them one at a time" (line 26), waves preamble "still worked one at a time" (line 48); [BURN-DOWN.md](../../../skills/branch-review/BURN-DOWN.md) — intro "one item at a time" (line 8), step 3 of the per-finding loop, "the failure the whole one-at-a-time rule exists to prevent" (line 48), grouping carve-out "Distinct findings go strictly one at a time" (line 93); [TEAMMATE-PR.md](../../../skills/branch-review/TEAMMATE-PR.md) — "one finding at a time, waves as the agenda" (line 64)

`BURN-DOWN.md` line 24 makes batches of up to four the rule, "never one at a time", and GENERATION line 39 repeats it; six other lines still say "one at a time" unqualified.
The two `FINDINGS-FILE.md` lines matter most: the merger copies the template lead into every findings file, which a burn-down session re-reads at each sitting, so the instruction it meets most often is the one the batching rule replaced.
An agent following it falls back to one finding per turn, recoverable but paid every sitting.

Escalated pre-merge: installed copies are not recalled, and every findings file written before the fix carries the old lead line until it is deleted.

---

## 6. Teammate follow-up rounds rebase onto the head branch name, which is the wrong code for a fork

- **Severity:** Medium
- **Effort:** Small
- **Decision:** Key the follow-up on `headRefOid` after `git fetch origin pull/<n>/head`, for the rebase and the ancestry check — or keep the branch-name form and stop to ask when the PR is cross-repository.
- **Status:** Fixed
- **Resolution:** [TEAMMATE-PR.md](../../../skills/branch-review/TEAMMATE-PR.md)'s follow-up round now fetches `pull/<n>/head` and rebases onto the PR's `headRefOid`, and the second-pass ancestry check runs against that sha, so a pull request from a fork works the same as one from a branch on `origin`.
- **Where:** [TEAMMATE-PR.md](../../../skills/branch-review/TEAMMATE-PR.md) — "Follow-up rounds" step 1, `git fetch origin <headRefName>` and `git rebase --onto origin/<headRefName> HEAD~1` (lines 165–166), and "This works the same whether the author stacked a commit or force-pushed an amend" (line 169); the second-pass step 3, `git merge-base --is-ancestor <last-reviewed-head> origin/<headRefName>` (line 209)

For a PR from a fork, `headRefName` names a branch in the fork, not on `origin`.
`git fetch origin <headRefName>` then fails loudly, or, for the common fork PR opened from the fork's `main`, fetches upstream `main`, and the rebase puts the review commit on it with no error.
Step 3's checks then read upstream code rather than the author's push, so threads are marked Not attempted or Regressed against fixes that did land, and replies to a colleague are drafted on that basis; the second-pass ancestry check runs against the same wrong ref and quietly forces a full re-review, while `prepare --pr` still diffs the true `headRefOid`.

Writer: GitHub sets `headRefName` to the head repository's branch name; generation's `gh pr checkout` and `prepare` (line 185, which tells you to `git fetch origin pull/<n>/head`) both handle forks, so the follow-up is the odd one out.
Posting is approval-gated, which keeps this Medium.

---

## 7. The context agent is never told a cross-repo section name must be a safe file name

- **Severity:** Medium
- **Effort:** Small
- **Decision:** State in the context agent's output 4 that the `## <repo>` name must match `[A-Za-z0-9._-]+`, a bare repo name — or have `fetch` accept `owner/repo` and derive the file name from its last segment, so the common form never fails.
- **Status:** Fixed
- **Resolution:** `fetch` accepts `owner/repo`: `factsName` in [requests.ts](../../../skills/branch-review/scripts/lib/requests.ts) names the facts file for the last segment, used by both `fetch` and `assemble`, and `fetch` refuses two sections whose names end alike.
  [review-context.md](../../../skills/branch-review/agents/review-context.md) output 4 says either form works and why two may not share a last segment.
- **Where:** [review-context.md](../../../skills/branch-review/agents/review-context.md) — output 4, the fixed format and "One `## <repo>` section per repo" (lines 110–125); [fetch.ts](../../../skills/branch-review/scripts/lib/fetch.ts) — `fetchCrossRepo`, the safe-name check (line 46)

`fetch` refuses a section whose name fails `^[A-Za-z0-9._-]+$`, and `assemble` then refuses because `context/cross-repo/<repo>.md` is missing.
GENERATION's recovery is to re-run the context stage, but the re-spawned agent gets the same one-line prompt and its definition says nothing of the rule, so it writes the same `owner/repo` heading again and the run stalls until the person diagnoses it.

Writer: the context agent, naming a sibling by its GitHub `owner/repo`, which is how siblings are commonly named.

Fix direction: the sentence output 5 already has for area slugs is the documented fix; accepting `owner/repo` in `fetch` removes the failure instead, at the cost of one more parsing rule.

---

## 8. Leads under any heading but exactly Leads reach the context agent

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** Refuse a heading whose text starts with "lead" but isn't exactly `## Leads` — or widen `LEADS_HEADING` to accept a trailing colon or qualifier.
- **Status:** Fixed
- **Resolution:** [brief.ts](../../../skills/branch-review/scripts/lib/brief.ts) refuses any heading of any level that reads as a leads section but isn't exactly `## Leads`, naming the heading to rename; [prepare.test.ts](../../../skills/branch-review/scripts/test/prepare.test.ts) pins four near misses, and [GENERATION.md](../../../skills/branch-review/GENERATION.md) names the exception beside "Any headings work".
- **Where:** [brief.ts](../../../skills/branch-review/scripts/lib/brief.ts) — `LEADS_HEADING` (line 16) and `splitBrief`

`## Leads:`, `## Leads (from the parity pass)` and `# Leads` all fall through to the context half: `splitBrief` returns no leads, `prepare` writes them into `context/brief.md`, and the manifest says `leads: none`.
The context agent then turns them into steers — the steering decision 0009 exists to prevent — and the merger never checks them; nothing errors.

Writer: the person, or the orchestrator transcribing them; GENERATION says a brief the person already wrote is passed as it is.

---

## 9. The best-effort fetches in prepare can stall on a credential prompt

- **Severity:** Low
- **Effort:** Small
- **Decision:** Pass `env: { GIT_TERMINAL_PROMPT: "0" }` on both `git fetch` calls in `plan`, as `fetchCrossRepo` already does — or extract a shared best-effort fetch helper used by `fetch.ts` and both `prepare` sites, optionally also setting `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` for SSH prompts.
- **Status:** Fixed
- **Resolution:** Higher than either offered rung: the scripts' one command wrapper, `realExec` in [types.ts](../../../skills/branch-review/scripts/lib/types.ts), sets `GIT_TERMINAL_PROMPT=0` on every call, and `fetchCrossRepo`'s own copy in [fetch.ts](../../../skills/branch-review/scripts/lib/fetch.ts) is gone, so no git call the scripts make — a later fetch included — can wait on a credential prompt.
  SSH's `BatchMode` was left out: setting `GIT_SSH_COMMAND` would override an installer's own SSH command.
- **Where:** [prepare.ts](../../../skills/branch-review/scripts/lib/prepare.ts) — `plan`, the comment "Best-effort refresh, like fetch's per-checkout fetch" (line 192), the teammate-mode fetch (line 193) and the own-mode fetch (line 213); sibling: [fetch.ts](../../../skills/branch-review/scripts/lib/fetch.ts) — `fetchCrossRepo` (line 61), which sets it

Both fetches are commented as best-effort, the existing ref standing when offline, and the comment claims parity with the sibling call that this one lacks.
On an HTTPS remote with no cached credentials and a controlling terminal, git may prompt instead of failing fast, and the run stalls inside `prepare` before anything is written.
This adds no error handling; it makes the stated best-effort intent hold.
Copying the env onto two more call sites leaves the next fetch free to skip it; a shared helper is the higher rung, at the cost of touching `fetch.ts` too.

---

## 10. The merger has no empty form for the sweep plan

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — say in the merger's step 8 that `sweep/plan.md` is always written, with only its `# Sweep plan` title when no findings survive, and the return then reads `sweep plan 0 batches`.
- **Status:** Fixed
- **Resolution:** [review-merger.md](../../../skills/branch-review/agents/review-merger.md) step 8 says the sweep plan is written even with no findings, as its title alone, returning `sweep plan 0 batches`.
- **Where:** [review-merger.md](../../../skills/branch-review/agents/review-merger.md) — step 8 (line 135), the sweep-plan paragraph (line 168), and the fold's inputs (line 190); [stages.ts](../../../skills/branch-review/scripts/lib/stages.ts) — `status` (lines 96–98)

GENERATION says a count of zero skips the sweep and the fold still runs, and the plan's own trial reviewed a slice into zero findings.
Every other pipeline output states its empty form; the sweep plan's text says only that it batches "every finding number".
A merger reading it literally writes no plan, and then `status` throws "sweep/plan.md is missing" on any resume, and the fold may return `failed:` for a missing input; both are loud, so Low.

---

## 11. Merge-only notes land in every reviewer's settled and doomed lists

- **Severity:** Low
- **Effort:** Small
- **Decision:** Move the merge-only notes to their own file only the merger reads — or keep them in `settled.md` and `doomed.md` and tell reviewers the marked lines are merge notes, not decisions.
- **Status:** Fixed
- **Resolution:** The notes moved to a sixth context output, `context/plan-notes.md`, which `assemble` requires but never pastes into a reviewer prompt — [review-context.md](../../../skills/branch-review/agents/review-context.md) output 6 (with an exact empty body), its outputs 1 and 2 now pointing there, the merger's inputs and plan-question sources in [review-merger.md](../../../skills/branch-review/agents/review-merger.md), [assemble.ts](../../../skills/branch-review/scripts/lib/assemble.ts) and the [GENERATION.md](../../../skills/branch-review/GENERATION.md) stage table.
- **Where:** [review-context.md](../../../skills/branch-review/agents/review-context.md) — output 1, "say what looks wrong in `settled.md`'s last line" (line 46), output 2, "When the branch is building something durable on top of a doomed surface, add a line saying so" (line 64), and output 3's exact empty body (line 92); [review-merger.md](../../../skills/branch-review/agents/review-merger.md) — step 7's plan-question sources; [assemble.ts](../../../skills/branch-review/scripts/lib/assemble.ts) — the doomed-surfaces prompt section (line 177) and the `## Settled decisions` prompt section (lines 179–180)

`assemble` pastes `settled.md` byte for byte into every reviewer's prompt as positions not to reverse, and `doomed.md` as surfaces to file nothing against.
Two notes routed through them are neither: the context agent's unconfirmed opinion that a filed calibration is wrong, sent to `settled.md`'s last line, and its note that the branch builds on a doomed surface, sent to `doomed.md`; both are there so the merger can raise a plan question.
In front of reviewers the first tilts the dial the calibration sets, against the agent's own rule to leave the filed calibration alone, and a run with nothing settled but a calibration doubt has no exact empty body.
This run's settled block ends with a merge-only remark of the same shape.

---

## 12. The context agent is told the planning doc is found by ticket alone

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** Reword to match `findPlanningDoc` — found by the tracker ID in the branch name, or with no ID by a plan folder named after the branch's last segment, ignoring case; `none` means no plan — or drop the rule and tell the agent to trust the manifest's `planning-doc`, since it never searches for the doc itself.
- **Status:** Fixed
- **Resolution:** [review-context.md](../../../skills/branch-review/agents/review-context.md)'s manifest bullet no longer describes how the doc is found; it tells the agent to trust `planning-doc` whatever `ticket` says, so the line cannot go stale when the search changes.
- **Where:** [review-context.md](../../../skills/branch-review/agents/review-context.md) — Inputs, the `manifest.md` bullet (line 19); [prepare.test.ts](../../../skills/branch-review/scripts/test/prepare.test.ts) — the test named "finds no planning doc unless one is named for the ticket" (line 369), whose no-ticket cases test file naming, not branch-folder discovery

`findPlanningDoc` returns `source: "branch-folder"` for a branch with no ticket, which the settled decisions name as deliberate and which this run is.
The agent then reads `ticket: none` beside a real `planning-doc` while its definition says the doc is found by ticket alone; the instruction that matters still holds, so the cost is an agent second-guessing a correct manifest.
Copying GENERATION step 2's "named exactly as the branch" would not be exact either: `planning.ts` compares the branch's last path segment without case.

---

## 13. A run with a calibration ref names the working tree's calibration

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — the findings file's calibration line names the ref when the manifest carries `calibration-ref`, in the `FINDINGS-FILE.md` template line and the matching instruction in the merger's step 7.
- **Status:** Fixed
- **Resolution:** The calibration line names the ref when the manifest carries `calibration-ref` — in the [FINDINGS-FILE.md](../../../skills/branch-review/FINDINGS-FILE.md) template and in [review-merger.md](../../../skills/branch-review/agents/review-merger.md) step 7.
- **Where:** [FINDINGS-FILE.md](../../../skills/branch-review/FINDINGS-FILE.md) — the `**Calibrated against:**` template lines (lines 19–20); [review-merger.md](../../../skills/branch-review/agents/review-merger.md) — step 7, "The calibration line" (line 113)

`prepare --calibration-ref` copies the calibration from that ref and writes `calibration: filed`; the merger reads only `calibration` and writes "Calibrated against: `.ai/review-calibration.md`", which in the working tree is the version the person deliberately replaced.
`BURN-DOWN.md` step 4 has the burn-down session check the calibration the lead names before offering a rejection, so an exception that exists only at the ref reads as missing, and the session offers to reject exactly what the calibration was written to allow.
The report-back names the ref, but burn-down runs in a fresh session with only the file.

---

## 14. A light review's same-session delete leaves no committed resolved stamp

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** Commit the completed stamp before the delete lands — or drop the "`git log` does" clause in both places and accept that the record goes.
- **Status:** Fixed
- **Resolution:** The promise was dropped rather than made to hold: the path is rare, and when the user asks for that delete they want the record gone with it.
  [GENERATION.md](../../../skills/branch-review/GENERATION.md) "A light review" now says the record goes with the file when the stamp lived there, and [SKILL.md](../../../skills/branch-review/SKILL.md) names the same exception to `git log` being the durable record.
- **Where:** [GENERATION.md](../../../skills/branch-review/GENERATION.md) — "A light review", "or `git log` does when the stamp lived in the file" (line 41); [BURN-DOWN.md](../../../skills/branch-review/BURN-DOWN.md) — the exception pointing at it (line 156); [SKILL.md](../../../skills/branch-review/SKILL.md) — "`git log` is the durable record from then on — as it is for a stamp in the findings file itself" (line 142)

When the stamp lives in the findings file, as it always does with no plan and in teammate mode, the completed stamp is written into the file and the file deleted in the same burn-down commit, so no commit ever holds the `Resolved at` line.
On a repo whose context says branches carry one amended commit, the generation commit is amended in turn, and the review leaves no trace in the branch's history at all.
The text promises a durable record this path does not produce, and `SKILL.md` makes the same promise for the stamp-in-file case.

---

## 15. The repo's own agent context still describes the marketplace before review shipped

- **Severity:** Low
- **Effort:** Small
- **Decision:** Reword each stale line in place, noting the `branch-review` exception and the lint's agent and hook checks — or point `project.md`'s lint line at `workflow.md`'s table so the check is described once, rewording only the copying lines.
- **Status:** Fixed
- **Resolution:** The copying lines name the exception in place — [README.md](../../../README.md)'s opening line and [project.md](../../../.ai/project.md)'s Layout and plugin-as-a-whole bullets: a skill that relies on its plugin's subagents or hooks works only through that plugin.
  `project.md`'s lint line now points at [workflow.md](../../../.ai/workflow.md)'s checks table, whose `lint:marketplace` row covers the agent and hook checks, so the lint is described once.
- **Where:** [project.md](../../../.ai/project.md) — Layout bullet "so agents other than Claude Code can use a folder as is" (line 21), "`npm run lint:marketplace` confirms every entry's path exists and every skill folder is listed" (line 34), "copies its folder into their own skills directory" (line 37); [workflow.md](../../../.ai/workflow.md) — the `lint:marketplace` row (line 14); [README.md](../../../README.md) — the opening line "any agent that reads that format can use a folder as is" (line 5)

This branch adds a plugin entry carrying `agents` and `hooks`, extends `lint:marketplace` to check agent paths and names, unlisted agent files and hook script paths, and ships the first skill that does not work as a copied folder.
The public `README.md` says so further down, but its opening line and the repo's own agent context still say every skill folder works as is, that copying a folder is how to take one skill, and that the lint checks only skill paths.
An agent reading `project.md` before adding the next plugin, or answering how to use just `branch-review`, gets the old rule.

---

## 16. A stray doc comment sits above deriveOutputPath

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — delete the orphaned one-line comment, leaving the function's own doc comment.
- **Status:** Fixed
- **Resolution:** Deleted from [planning.ts](../../../skills/branch-review/scripts/lib/planning.ts).
- **Where:** [planning.ts](../../../skills/branch-review/scripts/lib/planning.ts) — the comment "Repo-relative findings-file path, or null when it cannot be derived (the caller refuses)." (line 70), directly above `deriveOutputPath`'s own doc comment

Raised during Wave 6's burn-down.
Two doc comments stack on one function, and an editor shows only the second, so the first is dead text describing a return contract in words the function's own comment does not use.
