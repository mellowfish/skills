# branch-review — maintainer notes

For whoever is changing this skill or its agents, not for a session running a review; what the skill does and how to adopt it are in the [README](README.md).
Only [`SKILL.md`](SKILL.md) loads when the skill fires; this file is read by hand.

## What ships where

The skill is this folder: `SKILL.md`, the phase files, [`scripts/`](scripts/) and [`agents/`](agents/).
It runs only from the `review` plugin in the repo's [marketplace](../../.claude-plugin/marketplace.json), which lists the skill, the four agents and the write-fence hook.
[Claude Code](https://claude.com/product/claude-code) names the agents `review:<agent>`, and the skill spawns them by those names.

Some file names are load-bearing:

- [`agents/review-merger.md`](agents/review-merger.md) reads `SKILL.md` whole, then [`FINDINGS-FILE.md`](FINDINGS-FILE.md), and [`TEAMMATE-PR.md`](TEAMMATE-PR.md) in teammate mode, by those names, and leans on `SKILL.md`'s section headings for Calibration, Proportionality, the rung ladder, the Decision field and the Lint rule line.
- [`agents/finding-sweeper.md`](agents/finding-sweeper.md) reads the rung doctrine from [`agents/code-reviewer.md`](agents/code-reviewer.md), reached through the manifest's `skill-dir`.
- `prepare`'s refusal on a teammate PR names `TEAMMATE-PR.md`.
- A run brief's `## Leads` heading is what `prepare` splits on: the leads go to `leads.md`, outside `context/`, and [`agents/review-context.md`](agents/review-context.md) is told never to read it, so the reviewers run blind to them.
  Renaming either file means editing `prepare` and both agents together.

Renaming any of them, or retitling one of those sections, means editing its reader in the same change.

## The doctrine exists twice

The reviewer doctrine lives in two places: `SKILL.md`'s Proportionality section, which the merger reads at run time, and `agents/code-reviewer.md`, used per finding by each reviewer.
Agent definition bodies do not support `@`-imports — the body is taken literally — so it could not be factored into one shared file.
The merger reading `SKILL.md` instead of carrying a copy is what holds it at two; `finding-sweeper` and `review-context` carry only the slivers their jobs need.

The two copies serve different steps and are framed differently on purpose: the agent's is per-finding and operational ("apply these, discard on failure"), `SKILL.md`'s is merge-side and class-oriented ("cut this cluster in one move").
They still overlap, and they can drift; a stale count has already had to be fixed in both independently.
A rule change to one is a rule change to the other — check both.

**The escape hatch, if drift starts costing real time:** agent frontmatter accepts a `skills:` array that preloads named skills into the subagent at startup, so the shared part could become a small `review-doctrine` skill both consumers read.
Weigh three things first:

- It is unverified — documented behaviour, never confirmed by a live test.
  Test it before relying on it (see below; the test is cheap).
- It is not a clean dedup.
  The genuinely shared part is narrower than it looks, and one text serving both jobs may read worse for each.
- It creates a library skill that is only ever preloaded, never invoked — an odd shape among runnable skills.

Don't reach for it when a count or a typo drifts; two copies with an occasional sync are cheap.
The trigger is a substantive rule landing in one copy and not the other, with a review then behaving differently from what the doctrine says.

## The write fence, and why the agents have no shell

Every review agent is shell-less.
A reviewer holding general shell access is read-only only by its own compliance, and one had already network-installed a package through a stray `--version` probe.
Everything a reviewer used a shell for is now script work — `prepare` and `assemble` write the diffs, `fetch` reads sibling repos at the authoritative ref.

The agents hold `Write` instead, fenced to the run directory and, per agent, the one repo file it owns.
The fence is one plugin-wide [`PreToolUse` hook](https://code.claude.com/docs/en/hooks), [`scripts/writeFence.ts`](scripts/writeFence.ts), because a plugin's agents ignore `hooks` frontmatter.
It reads `agent_type` from the hook input, checks paths only for the four review agents, and lets every other caller through, the main session included.
It catches every error and exits 2, since an uncaught Node error exits 1, which Claude Code treats as non-blocking.
It was confirmed firing from a GitHub marketplace install on Claude Code 2.1.348, refusing a reviewer's write outside its run directory while the main session wrote freely.

Two alternatives were set aside.
A setup step that copies the agents to user scope, where frontmatter hooks do fire, adds an install step and drifts from the plugin; it stays the fallback if a plugin-wide hook ever stops firing from an install.
Dropping the fence and trusting the agents' own compliance is what the fence exists to avoid.

The fence runs on Node, like the rest of the scripts, rather than as a bash script reading its input with `jq`.
Node is already required, so `jq` would be the one thing a stranger installs for the fence alone, and without it a bash fence can't read `agent_type`, so as a plugin-wide hook it could only block every write or fence nothing.
It is its own small entry script, not a CLI subcommand, so the CLI's modules don't load on every write; the cost is a Node start-up, tens of milliseconds, on every write wherever the plugin is enabled.

**A hook that never fires fails open**, so the skill checks for it: the main session writes `fence-probe.md` into the run, the hook leaves `fence-armed` beside it, and `check-fence` logs the stage that `assemble` requires.
Keep that check whenever the fence changes; without it, a plugin whose hook stopped loading runs every agent unfenced and nothing says so.

The fence's allowlists live in [`scripts/run/fence.ts`](scripts/run/fence.ts), which `prepare` shares, so the findings path `prepare` accepts is the one the merger may write.
**An agent the fence doesn't name writes unfenced**, so a new agent needs an entry there as well as in the plugin; a repo test ties the two lists together.

Keeping `Bash` behind a hook allowlisting read-only git was considered and rejected: it fails open the same way, with no marker to catch it.
Reach for it only if reviewers ever genuinely need git history back.

## Where a run's files go

A run's working files go in `.branch-review/<run>/` at the repo root, and `prepare` writes a `.gitignore` holding `*` into `.branch-review/`, so the folder ignores itself and the repo's own `.gitignore` is never edited.
That works the same in any repo, whether or not it keeps agent context in an `.ai/` folder.
It stays inside the repo because the fence allows only paths under the repo root.
`.git/` and `.claude/` were ruled out: writes there may meet Claude Code's own protections, and `.claude/` is partly committed in many repos.

## How the scripts refuse

A refusal is an `Err` holding a reason and its details, never a thrown error.
Every reason and its message sit in one table, [`scripts/lib/refusal.ts`](scripts/lib/refusal.ts), and the `Refusal` type is derived from it, so a reason without a message does not compile.
Only [`scripts/commands/cli.ts`](scripts/commands/cli.ts) prints one and picks the exit code: 1 for a refusal, 2 for an unknown subcommand.
The write fence and `fetch` keep small tables of their own, for reasons that never reach the CLI as refusals.
What nobody can act on, such as an unreadable disk, still throws.

## What `prepare` decides, and why

`prepare` works everything out first, in [`scripts/prepare/plan.ts`](scripts/prepare/plan.ts), and writes only once nothing can refuse any more, so a refusal leaves no half-made run behind.

- **The base comes from `origin`**, refreshed first where the network allows.
  A local copy of the default branch is whatever was last pulled; a stale one moves the merge-base back and sweeps already-merged work into the review, which once doubled a review's file count.
- **A branch behind its base is refused, not rebased.** The stamp would record a base that is no longer current, and rewriting history is the session's call, not a script's.
- **The planning doc is never a guess.** A ticket's doc is one named for the ticket, a branch without a ticket finds only a plan folder with exactly its name, and anything else has none, however many plans the repo holds.
- **A phased plan needs an explicit `--output`**, since only the session knows which phase is under review, and the derived name would read as a review of the whole plan.
- **The output path is checked against the merger's fence up front**; otherwise the merge would be the first to fail, after every reviewer had run.
- **On a teammate's pull request, earlier passes are read from the local review branch**, because the pull request's head never holds them, and a second pass would lose every Dropped and Commented outcome.

## The `Result` module

[`scripts/shared/result.ts`](scripts/shared/result.ts) is the synchronous part of [neverthrow](https://github.com/supermacro/neverthrow) 8.2.0's interface: the same names, signatures and behaviour, so anyone who knows the package can already use it.

- **It is a copy because an installed skill has no `node_modules`**, and most of the package is for async code these scripts don't have.
- **Left out:** everything async, `andTee`, `orTee`, `andThrough`, `combineWithAllErrors`, `safeUnwrap`, the `_unsafeUnwrap` pair, and `Result.fromThrowable`, which is exported on its own.
- **A method neverthrow has is added under its name when it is needed; one it doesn't have is never added.**
- **Never edit it here.** Everything in [`scripts/shared/`](scripts/shared) is a copy, since a skill folder can be copied on its own.
  The original is in [`lib/skill-safe/`](../../lib/skill-safe), [`shared.json`](shared.json) lists what this skill takes, and `npm run sync` in the repo writes the copies.
  The tests beside the original fail when a signature stops matching neverthrow's.

Its types are adapted from neverthrow's, so that package's notice travels with it:

```text
MIT License

Copyright (c) 2019 Giorgio Delgado

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## It commits, and pushes only when told

At the end of generation and of burn-down the skill commits by explicit path without asking, as a new commit unless the repo's context says branches carry one amended commit.
It pushes or opens a pull request only when the repo's context or the person says so.
A stranger's remote must never take a force-push nobody agreed to, while the committed findings file is what lets burn-down span sessions and machines, so committing stays and pushing waits.
The risk is a pile of small commits nobody pushes, which is why the skill looks for the repo's own amend and push rules before its first commit.

## One skill, one name

Reviewing your own branch and reviewing a teammate's pull request are one skill, with teammate mode as [`TEAMMATE-PR.md`](TEAMMATE-PR.md) over the shared core, named `branch-review` even though the two uses are about equal.
People reach for it in plain words ("let's get a branch review") far more than by exact name, so the name has to be one a person would say, and the description, not the name, carries the teammate-PR triggers.
`findings` names nothing a person would ask for, and `deep-review` reads as a mode of Claude Code's built-in code review.
Splitting it into two skills over a shared core was set aside: the teammate overlay is a small slice, and a shared folder is structure the repo would have to design first.
Misfires between the two uses would be the reason to revisit that.

## Why the leads stay hidden from the reviewers

A run brief's leads reach only the merger, after every reviewer has run.
Handing them to the reviewers would catch a suspected defect sooner, but would aim every reviewer at the leads, so a review could no longer tell the person anything the leads hadn't already said, nor check another agent's pass independently.
`--calibration-ref` is a flag rather than part of the brief because only a script can read a file at a ref.

## Calibration is per-repo and never promotes to a shared tier

Moving a repo's [calibration file](README.md#calibrating-it-for-your-repo) up into context shared by several repos looks natural and is wrong.
One product can span a private backend service (throw, 500, retry) and a shipped mobile build that cannot be recalled, which need opposite calibrations.
It does not cluster by stack either: two services on the same framework can differ in exposure, and one of them can be the identity boundary.
What generalizes is the five-question vocabulary, not the answers.

## Iterating on an agent definition

A running session does not pick up a new or changed agent definition: a subagent spawned from it comes up on the definition as it was when the session started, and a new definition's name is rejected outright.

So test from a fresh headless session instead, which is still cheap: from a scratch repo, run `claude -p --plugin-dir <shim> --model haiku --permission-mode acceptEdits --allowedTools Agent` with the prompt on stdin (the variadic `--allowedTools` swallows a trailing prompt argument).

The shim is a folder holding `.claude-plugin/plugin.json`, made from the marketplace's `review` entry without `source` and `strict`, beside a copy of this folder at `skills/branch-review`.
Pointing `--plugin-dir` at the repo itself loads it as one plugin named after the folder, with every skill and none of the entry's agents or hook.
A symlink in place of the copy loads the skill but not the agents, so recopy after each edit.
The prompt tells it to spawn the agent by its `review:` name with a direct probe ("what tools do you have?", or a write the fence should refuse) and relay the report verbatim.
Do that before committing a change rather than reasoning about whether a frontmatter key is supported; the `tools:` array-versus-string ambiguity and the unverified `skills:` key both cost time that way.

## Trialling a change to the doctrine

A change that could weaken what reviews find is trialled on blind replays of real past reviews, not on fake branches.
A past findings file records how its burn-down settled every finding, so a replay has a known answer to score against, where a fake branch only shows that the flow runs.

- **A replay has to be blind.** `prepare` collects earlier passes from every ref's deleted `*-code-review*.md` files, so in an ordinary clone it hands the old review to the reviewers.
  Run each replay in a fresh local clone with no remote: one branch at the review's base, one commit carrying the reviewed code without its review files or stamp, every other ref deleted and the reflog expired.
- **The code is the stamp's head sha**, the commit as it stood when the review ran.
  If later amends have dropped it, a pull request's force-push timeline records every pushed head; the pull request's own head carries the burn-down's fixes and leaves nothing to find.
- **Each run gets its own clone**, since the skill commits its findings file and a second run would read the first's as an earlier pass.
- **Run the old and new skill on the same replay**, and count a finding at the same defect as a hit.
  A gap of a finding or two is within run-to-run noise; two runs of the same skill on one replay have disagreed by that much.
  Findings the key doesn't hold go unscored, since a replay can't tell a new true finding from noise.
- **Keep a scratch repo for the stranger's path**, with no `planning/`, no calibration and no ticket in the branch name, because a well-kept repo carries everything the skill looks for and hides the gaps a stranger meets.

## Subagents can't write report-shaped `.md` files

The harness refuses a subagent's `Write` to a markdown file it reads as a report — `summary-probe.md` came back `Subagents should return findings as text, not write report files`, and the agent's own system prompt says not to write "report/summary/findings/analysis .md files".
The first real run lost the fold's `summary.md` this way, which is why the fold writes `outcome.txt`.
The judgment reaches the whole name, not just a fixed word: on one run the context agent named two areas `report-facts` and `report-generation`, and both reviewers were refused `raw/report-*.md`, twice each, while two other areas in the same directory wrote fine.
So every agent output whose name the pipeline doesn't fix — `raw/<area>`, `sweep/<batch>` — is `.txt`, and `merge-notes.txt` with them, since no person reads these as rendered markdown.
The agent-written `.md` files left are fixed names that have written fine (`areas.md`, `context/*.md`, `sweep/plan.md`) and the findings file, `*-code-review*.md`.
Give any new agent-written file a `.txt` name unless markdown buys something, and probe it before relying on it.
