# Migrate `branch-review`

- **Status:** Phase 6 done; phase 7, landing and the switchover, next

## Summary

Bring the two-phase branch review into this repo as `skills/branch-review/`, with the subagents it fans out to, rewritten generic.
Generation reviews a branch's committed work into a numbered findings file in its plan's `reviews/` folder; burn-down works those findings in later sessions, the person deciding fix or defer on each.
It is the repo's flagship: sharing it is why the repo exists, so it gets the most care, and the repo's README leads with it once it lands.

## What we know

- **The source has four parts**: the skill itself (`SKILL.md`, four reference files and maintainer notes), a TypeScript CLI that prepares a run, assembles each reviewer's prompt and fetches facts from sibling repos, a write-fence hook script, and four subagents — a context agent, a per-area reviewer, a merger and a sweeper.
- **The CLI is rewritten to the skill-script rules in `.ai/stack.md`**: the original runs under `tsx` with its own `package.json`, so here it moves to erasable TypeScript with no dependencies, and its tests join the repo's Vitest suite.
- **Test fixtures and examples are rewritten with placeholders**; the originals are drawn from real repos and tickets.
- **Audit data from past reviews stays behind.** It is evidence the doctrine was tuned against, not part of the skill; only the conclusions already written into the doctrine come over.
- **A plugin's agents ignore `hooks` frontmatter**, so the write fence can't ride on agent frontmatter if the agents ship in a plugin.
  Checked on Claude Code 2.1.346 with `--plugin-dir`: the same fenced agent was blocked from a project's `.claude/agents/` and wrote freely from a plugin, with the hook command spelled as an absolute path and as `${CLAUDE_PLUGIN_ROOT}`.
  A project's agent hooks are also skipped in a folder that was never trusted, while a user-scope agent's still fire there.
- **A plugin-wide hook does fence a plugin's agents.**
  Checked the same way: a `PreToolUse` hook in the plugin's `hooks/hooks.json`, matching `Write|Edit`, fired for the main session with no `agent_type` and for the plugin's agent with `agent_type` set to its namespaced name (`<plugin>:<agent>`), and blocked the agent's write on exit 2.
  It fired in a trusted folder and in one never trusted, and `${CLAUDE_PLUGIN_ROOT}` resolved in its command.
- **The stamp section and the calibration file keep their names**: `## Local Branch Reviews`, where "Local" sets a review run with the agents apart from a pull-request review, and `.ai/review-calibration.md`, the path `setup-agent-context` already names.
  The stamp's example entry is rewritten with placeholders.
- **The maintainer notes stay beside the skill**, first as its `README.md` and now as `MAINTAINING.md`, once the README became the page for people adopting the skill, with a one-line pointer from `.ai/skill-design-calls.md`, so they travel with every copy; they gain a note on the plugin-wide fence and its marker check, and their per-repo calibration example is rewritten generic.
- **It ships in a new `review` plugin**, so it reads as `review:branch-review`: its own plugin because the fence hook runs on every write wherever the plugin is enabled, which `workflow` users shouldn't get unasked, and a theme with room for other kinds of review later, such as quality audits or security reviews.
- **The planning skill gets its link**: its `reviews/` folder names no review skill until one lands here, and once this does, it points to it.
- **Trial before shipping**: replays of real past reviews from the author's working repos, run blind beside the original and scored against how their burn-downs settled (0008); one scratch repo with no `planning/`, no calibration and no tracker ID, for the path a stranger takes; and a scratch GitHub repo with a pull request for teammate mode (0004).
  Then a run in the author's own working repos, to confirm the skill amends and pushes where their context says to; see 0003.

## Phases

1. **Scripts and fence** — the CLI on erasable TypeScript with no dependencies and `.ts` imports, its tests in the repo's Vitest with placeholder fixtures, the run directory at `.branch-review/` (0002), and the fence as one plugin-wide hook keyed on `agent_type` that leaves the marker the skill checks for (0001).
   The fence moves to Node (0007).
   Built: the marker check is a `fence` stage after `prepare` — the main session writes `fence-probe.md` into the run directory, the hook writes `fence-armed` beside it, and `check-fence` logs the stage, which `assemble` requires; and a branch with no ticket now finds a plan folder named exactly as the branch, as the planning skill names them.
   Phase 3's skill text has to walk both.
2. **Agents and plugin** — the four agents rewritten generic, without `hooks` frontmatter and spawned by their namespaced names, and a `review` plugin entry listing the skill, the agents and the hook, with `lint:marketplace` checking the new paths.
   Built: the agents sit in `skills/branch-review/agents/`, so they travel with a copy of the folder and the sweeper reaches the reviewer's rung doctrine through the manifest's `skill-dir`; the entry declares them and the fence hook inline, and a local-marketplace install recorded both and cached the repo at the plugin root, though no live session has yet seen the hook fire from it.
   `lint:marketplace` now checks agent paths and names, unlisted agent files and hook script paths, and a test ties the fence's agent list and plugin name to the entry, since an agent the fence doesn't name writes unfenced.
   `SKILL.md` is a placeholder with the real frontmatter until phase 3 writes it, and phase 3 spawns the agents as `review:<agent>`.
3. **Skill text** — `SKILL.md`, its reference files and the maintainer `README.md`, rewritten generic: committing per 0003, teammate mode marked GitHub-only (0004), the teammate-PR triggers kept in the description (0005), placeholder examples throughout; plus the planning skill's link to it and the pointer from `.ai/skill-design-calls.md`.
   Built: the phase files sit beside `SKILL.md` as `GENERATION.md`, `BURN-DOWN.md`, `FINDINGS-FILE.md` and `TEAMMATE-PR.md`, matching the repo's other skills rather than the original's `references/` folder, with the merger and `prepare` repointed; the skill says it needs the `review` plugin, and generation walks the fence stage.
   Teammate mode carries the comment prefixes itself, as a default a repo's own context overrides, since the original read them from a team's context.
   The README's notes gained what ships where and which file names are load-bearing.
4. **Trials** — in a new session.
   - **Replays (0008):** shortlist recent findings files from the author's working repos and agree two or three with the person, together covering a phased plan with a sibling-repo lookup, a light review, and one whose burn-down rejected many findings.
     Rebuild each blind, run the original and this skill on it, and score both against the burn-down's outcomes.
   - **Stranger path:** one scratch repo with no `planning/`, no calibration and no tracker ID in the branch name.
   - **Teammate mode:** a pull request in a scratch GitHub repo, created only once the person agrees.
     Fix and rerun until what's left is edge cases.
   - **Replays run:** three, each a single run per skill, so a gap of a finding or two is within run-to-run noise; two runs of the original on the light replay disagreed with each other by that much.
     Scored against the burn-down's outcomes (fixed or rejected), counting a finding at the same defect as a hit:
     - *Phased plan, 9 findings:* the migrated skill hit 3 of the 7 fixed and both rejected, the original 1 or 2 of the 7 fixed and both rejected; neither caught the four Low duplication and drift findings.
     - *Plan in a sibling repo, 7 findings:* the original hit 5 of the 6 fixed, the migrated skill 3; both reproduced the one rejected finding, and the migrated one also asked the plan question the burn-down answered.
     - *Light, 2 findings:* both hit one and came close on the other.
       No doctrine gap shows; both skills file findings the key doesn't hold, and those are unscored, since a replay can't tell a new true finding from noise, and reading sibling repos as they stand today rather than at review time adds a few.
   - **What the replays fixed:** `--plugin-dir` at the repo root loads it as one plugin with no `review:` agents, so trials use a shim plugin made from the entry, now in the README; the shim confirmed the plugin-wide fence fires and refuses a reviewer's stray write.
     One migrated run stacked a new commit where the repo's context, in a memory file only an index line named, says to amend; the skill now greps for the rule before the first commit.
   - **Stranger path run:** a scratch repo with no agent context, no `planning/`, no calibration and no ticket, on a branch with six planted defects; both runs found all six, plus idle-key eviction.
     The first run's two gaps are fixed: `prepare` refused to name the findings file on such a branch, where every run had answered the refusal the same way, so it now names it for the branch's last segment; and the derived calibration rated in a Critical level the findings file lacks, so the context agent is told the scale.
     The second run left only edge cases: the stamp's label, and running a small diff as one area.
   - **Teammate mode, round one:** a pull request in a private scratch repo, reviewed from a separate clone: generation kept the findings and the derived calibration on a local review branch that refuses to push, and burn-down settled every item into an approved draft and the verdict without submitting.
     Posting never ran unattended: an ask rule on `gh api` in the user's settings outranks auto mode and any allow rule, and the skill stopped each time rather than route around it.
     It had completed the stamp with nothing posted, so an unposted draft now stays Open under an **Approved:** line and the stamp stays open.
     Posting and the follow-up round then ran in an interactive session, its `gh api` prompts answered by hand: seven drafts landed on a pending review at the intended lines, and after the author pushed fixes and replied, the round sorted every thread into fixed, partial, answered or not attempted and drafted one reply, without submitting.
     Its two gaps are fixed: how to open a pending review for a reply when none is open, and that a later round's verdict counts only the `🚫` still open.
5. **Working-repo trial** — the skill run from this checkout in the author's own working repos, confirming it amends and pushes where their context says to (0003); needs the person at the machine where the original is installed.
   - **First run:** a work branch's session, restarted with the shim plugin, reviewed one slice into zero findings, every agent spawned under its `review:` name; it amended the branch's one commit as the work context says, and left the push, since the push rule it found named only draft pull requests and the open one was ready for review.
     Its gaps are fixed: finding the amend rule by grep drowned in notes that mention amending, so the skill reads the commit and git index lines first; a push rule whose condition the branch misses now means no push and a line in the report; `prepare`'s refusal of an existing file name now offers a slice suffix; a sweep of zero batches is skipped and the fold still runs; and a `cd` out of the repo mid-run is warned against, since the fence reads the session's working directory.
     Still unseen: a push where the context says to, and a run with findings to commit.
   - **Teammate run:** a colleague's real pull request, reviewed from its own worktree on a `no-push` review branch, into six findings committed locally.
     Its gaps are fixed: the formatter runs on the commit's paths where it takes paths, since a repo-wide run followed symlinks into another repo; `nothing to fetch` counts as done; and teammate mode skips the search for an amend rule.
     Left as they are: the commit message's tag shape, which is the repo's call, and two skills and two sets of agents with the same names, which ends when the original is retired.
   - **Own-branch run with findings:** a draft pull request's branch reviewed into six findings, the stamp in its plan; it amended the branch's one commit and force-pushed with lease, as the work context says, which passes 0003.
     Its gaps are fixed: `prepare` named a phased plan's findings file as a whole-plan review, so it now refuses a plan with a `## Phases` section unless `--output` names the phase; and the search for the commit rule now says a developer's imported local tier counts, read by absolute path.
     Left as is: whether a rebase should stash dirt that isn't the branch's, which the existing ask-when-ambiguous rule already covers.
   - **Burn-downs:** the own-branch review's burn-down amended and force-pushed its fixes several times as the context says, and the teammate review's posted its approved drafts to a pending review on the colleague's pull request and now waits on the author's fixes.
6. **Run brief (0009)** — `prepare --brief` splits a person's brief into the context agent's `context/brief.md` and the merger's `leads.md`, and `--calibration-ref` reads the calibration at another ref; the context agent turns the brief into settled decisions, cross-repo requests and steers, and the merger checks each lead after the reviews and files the ones the code bears out.
   - **Trial:** the colleague's pull request replayed headless in a scratch clone, with a brief carrying its counterpart pull request in a sibling repo at its head, a point needing no comment, the calibration from `origin/main`, and the three suspected divergences of an earlier parity pass as leads.
     No lead text reached a reviewer's prompt or the context files; the point needing no comment was filed nowhere; and all three leads matched findings the reviewers filed blind, including the one the first run missed.
     It surfaced a bug from before this phase: `fetch` ran `git grep` in basic regex, so every alternation the context agent wrote matched a literal `|` and came back empty, leaving parity questions open that the facts would have answered; it now runs extended.
     Its other gaps are fixed: the report names the plan questions and a calibration's ref, and the orchestrator may read the findings file's tail to place a stamp there.
7. **Land and switch over** — the repo's README leads with it, the branch lands on `main`, the first marketplace install confirms the hook still fires (0001), the original is retired (0006), and the plan closes out.
   - **README and leak read done:** the README leads with the skill, lists every skill by plugin and gives the CLI's `plugin@marketplace` install form; a read of the whole branch diff swapped examples lifted from the trials and the original's sources for placeholders.
   - **Retiring the original waits** on the teammate review still in burn-down; the other has merged.

## Decisions

- [0001 — Plugin agents, fenced by one plugin-wide hook](decisions/0001-plugin-agents-fenced-by-a-plugin-hook.md) — read when changing how the subagents ship, how they are fenced, or what the hook allows each one to write.
- [0002 — The run directory is `.branch-review/` at the repo root](decisions/0002-run-directory-at-repo-root.md) — read when changing where a review's working files go or how they stay out of git.
- [0003 — Commit by default, push only when told](decisions/0003-commit-by-default-push-when-told.md) — read when changing what the skill commits, amends or pushes, or before calling the migration done.
- [0004 — Teammate pull-request mode ships with the first version](decisions/0004-teammate-pr-mode-ships-now.md) — read when scoping what the first version covers, or planning its trials.
- [0005 — One skill, still named `branch-review`](decisions/0005-one-skill-named-branch-review.md) — read when renaming the skill, splitting it, or editing its description's triggers.
- [0006 — Retire the original once the working-repo trial passes](decisions/0006-retire-the-original-after-the-trial.md) — read when the trials are done, or when deciding what happens to the original.
- [0007 — The write fence runs on Node, not bash and `jq`](decisions/0007-fence-in-node.md) — read when changing the fence script or what it costs on every write.
- [0008 — Trial on blind replays of real past reviews](decisions/0008-trial-on-blind-replays.md) — read when setting up or scoring phase 4's trials, or reporting what they found.
- [0009 — A run brief, with its leads withheld from the reviewers](decisions/0009-run-brief-with-withheld-leads.md) — read when changing what a review takes from the person, or what the reviewers, the context agent or the merger see of it.

## Local Branch Reviews

- **Whole-branch review** — branch `migrate-branch-review`
  - Ran against base `55c24bb` at 2026-12-15 12:03 (head was `75d4bf7`), findings in `migrate-branch-review-code-review.md`.
  - 0 High · 7 Medium · 8 Low — a write fence whose allowances and tool boundary are wider than their tests pin, contract gaps between the scripts and the text that drives them, and self-contradicting steering text.
  - Resolved at 2026-12-15 14:02.
  - Resolution notes:
    - Committed the filed calibration in the review's commit (Q1).
    - Narrowed the fence's write globs so `*` no longer crosses folder boundaries (finding 1).
    - Pinned every review agent's tool list to the fence matcher's reach, and made the marketplace lint refuse an agent listed by two plugins (finding 2).
    - An absolute `--output` inside the repo becomes repo-relative; one outside it, or with `.` or `..` segments, is refused (finding 3).
    - Earlier passes are matched on the work's identity with a boundary, not a raw name prefix (finding 4).
    - Rejected the one-at-a-time wording finding — each line already meant one decision per finding — and reworded the one line naming a rule by an old name (finding 5).
    - Teammate follow-up rounds rebase onto the PR's head sha, so fork PRs work (finding 6).
    - `fetch` accepts `owner/repo` and files facts under the last segment (finding 7).
    - `prepare` refuses a brief heading that reads as leads but isn't exactly `## Leads` (finding 8).
    - The scripts' command wrapper sets `GIT_TERMINAL_PROMPT=0` on every call, so no fetch can stall on a credential prompt (finding 9).
    - The merger always writes a sweep plan, title-only when nothing survived (finding 10).
    - The context agent's notes for the merger moved to their own `context/plan-notes.md`, which no reviewer sees (finding 11).
    - The context agent trusts the manifest's planning doc instead of a description of how it was found (finding 12).
    - The findings file's calibration line names a `calibration-ref` when the run used one (finding 13).
    - Dropped the promise that `git log` keeps a light review's record when its file is deleted in the same commit (finding 14).
    - The repo's README and agent context name the plugin-only exception, and describe the marketplace lint once, in `workflow.md` (finding 15).
    - Deleted a stray doc comment in `planning.ts` (finding 16, raised during burn-down).
