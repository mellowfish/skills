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
The fence is one plugin-wide [`PreToolUse` hook](https://code.claude.com/docs/en/hooks), [`scripts/write-fence.ts`](scripts/write-fence.ts), because a plugin's agents ignore `hooks` frontmatter.
It reads `agent_type` from the hook input, checks paths only for the four review agents, and lets every other caller through, the main session included.
It catches every error and exits 2, since an uncaught Node error exits 1, which Claude Code treats as non-blocking.

**A hook that never fires fails open**, so the skill checks for it: the main session writes `fence-probe.md` into the run, the hook leaves `fence-armed` beside it, and `check-fence` logs the stage that `assemble` requires.
Keep that check whenever the fence changes; without it, a plugin whose hook stopped loading runs every agent unfenced and nothing says so.

The fence's allowlists live in [`scripts/lib/fence.ts`](scripts/lib/fence.ts), which `prepare` shares, so the findings path `prepare` accepts is the one the merger may write.
**An agent the fence doesn't name writes unfenced**, so a new agent needs an entry there as well as in the plugin; a repo test ties the two lists together.

Keeping `Bash` behind a hook allowlisting read-only git was considered and rejected: it fails open the same way, with no marker to catch it.
Reach for it only if reviewers ever genuinely need git history back.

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

## Subagents can't write report-shaped `.md` files

The harness refuses a subagent's `Write` to a markdown file it reads as a report — `summary-probe.md` came back `Subagents should return findings as text, not write report files`, and the agent's own system prompt says not to write "report/summary/findings/analysis .md files".
The first real run lost the fold's `summary.md` this way, which is why the fold writes `outcome.txt`.
The judgment reaches the whole name, not just a fixed word: on one run the context agent named two areas `report-facts` and `report-generation`, and both reviewers were refused `raw/report-*.md`, twice each, while two other areas in the same directory wrote fine.
So every agent output whose name the pipeline doesn't fix — `raw/<area>`, `sweep/<batch>` — is `.txt`, and `merge-notes.txt` with them, since no person reads these as rendered markdown.
The agent-written `.md` files left are fixed names that have written fine (`areas.md`, `context/*.md`, `sweep/plan.md`) and the findings file, `*-code-review*.md`.
Give any new agent-written file a `.txt` name unless markdown buys something, and probe it before relying on it.
