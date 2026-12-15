# branch-review

A code review that leaves a worklist behind instead of a wall of chat.

You ask an agent to review the branch you are on.
It fans subagents out over the branch's committed diff, keeps the findings that survive a vote, and writes them to a numbered findings file beside the work's plan.
In later sessions you work that file down a few findings at a time, deciding fix or defer on each.

This page is for deciding whether to adopt it and setting it up.
To change the skill itself, read [`MAINTAINING.md`](MAINTAINING.md).

## What a review does

- **Generation** reviews the committed diff against the branch's base, one subagent per area of the code, then merges and deduplicates what they found and has a second set of subagents vote on each finding against the code.
  The survivors go into a findings file under the repo's `planning/` folder: in the plan folder's `reviews/` subfolder when the work has a plan folder, as the [`planning`](../planning/) skill lays out, otherwise beside the plan, or straight under `planning/`.
  Each finding has to earn its place: problems only, sized against the repo's own calibration (below), with the fix that makes the bad state impossible preferred over one that patches a single instance.
- **Burn-down** works that file in later sessions, wave by wave, a batch of up to four findings at a time.
  You decide fix or defer on each, and a deferral has to land somewhere durable before the file can be deleted.
- **A stamp** in the plan records that the review happened, against which commits, and how it resolved, so the record outlives the findings file.
- **Teammate mode** reviews someone else's GitHub pull request the same way.
  Findings become draft comments on a pending review, which you approve before anything is posted, and a later round checks the author's push against them.
  Nothing is pushed to their branch.

It reviews committed work only, so commit what you want reviewed first.
It commits its own findings file and fixes, following your repo's agent instructions (`AGENTS.md`, `CLAUDE.md`) on how branches are committed, and pushes or opens a pull request only when those instructions or you say so.

## What it needs

- [Claude Code](https://claude.com/product/claude-code) with the `review` plugin from this repo's [marketplace](../../.claude-plugin/marketplace.json) enabled.
  The plugin carries the four subagents and a hook that limits where each of them may write; a copy of this folder alone has neither, and the skill refuses to start a review until it has seen the hook fire.
- [Node](https://nodejs.org) 22.18 or later and [`git`](https://git-scm.com), for the skill's [`scripts/`](scripts/), which have no dependencies to install.
- [`gh`](https://cli.github.com), signed in, for teammate mode only.

The hook runs on every file write in every session where the plugin is enabled, but checks only the review's own subagents and lets every other write through.

## Installing

```text
/plugin marketplace add mellowfish/skills
/plugin install review@mellowfish
```

## Using it

Ask in plain words, in the repo you want reviewed:

- "Review this branch", or "do a quick review" for a lighter pass with one reviewer.
- "Work through the review findings", or "next finding", to burn the file down.
- "Review PR #123" for teammate mode, and later "check the latest commits and comments" for a follow-up round.

It is a different thing from Claude Code's built-in `/code-review`, which prints its findings inline and keeps nothing.

## Calibrating it for your repo

The same unguarded write can be a minor issue in one repo and a serious one in another.
A private backend service that retries on failure, a mobile build that cannot be recalled once shipped, an identity service that owns access control and an infrastructure stack that can destroy resources do not share a failure model.
So the review sizes every finding against a calibration file in your repo, `.ai/review-calibration.md`, which answers five questions:

1. **Blast radius** — who and what a defect here reaches.
2. **Failure mode** — how failures show up: loudly and retried, or silently.
3. **Irreversible surfaces** — what cannot be taken back once it happens, such as published data, sent messages or destroyed resources.
4. **Out of scope** — what reviewers should leave alone here.
5. **Severity guidance** — anything specific to the repo, such as a check that is a security boundary even though it looks like an ordinary method.

Every reviewer gets the file word for word, and where it contradicts one of the review's general tests, the calibration wins for that test.
It sits among a repo's other agent docs in `.ai/`; the [`setup-agent-context`](../setup-agent-context/) README explains that layout as a whole.

<!-- doc-links: example -->

As a worked example, [this repo's own calibration](../../.ai/review-calibration.md) says: its skills are installed by strangers and act in their repos with their permissions; its instruction text fails silently while its scripts fail loudly and are rerun; publishing anything here, and any push or posted comment a skill makes in someone else's repo, cannot be taken back; and personal or workplace detail in a committed file is serious wherever it appears.

**Write it in plain terms, for any reader.** It is committed, and a teammate or another tool reads it too, so it states the repo's position rather than naming this skill or its tests.

**Keep it per repo.** It is tempting to share one calibration across related repos, but one product can span a retryable backend and an unrecallable mobile build, and two services on the same framework can differ in what they expose.
What carries across repos is the five questions, not the answers.

**Without one, the review writes one.** It never falls back to a default, because assuming low stakes is wrong in exactly the repos where it matters.
It derives answers from your repo's agent instructions, how the code is deployed and what the diff touches, writes them to `.ai/review-calibration.md` with a line marking them as derived and unconfirmed, commits that with the review, and quotes them back to you.
Correct anything it got wrong, then remove the unconfirmed line; until you do, later reviews keep asking.
If a review's severities look off, check the calibration first.

## The files

- [`SKILL.md`](SKILL.md) is what the agent loads when the skill fires; [`GENERATION.md`](GENERATION.md), [`BURN-DOWN.md`](BURN-DOWN.md) and [`TEAMMATE-PR.md`](TEAMMATE-PR.md) are the steps for each phase, and [`FINDINGS-FILE.md`](FINDINGS-FILE.md) is the findings file's format.
- [`agents/`](agents/) holds the four subagent definitions, which the `review` plugin registers.
- [`scripts/`](scripts/) holds the command-line stages the skill runs and the write-limiting hook.
