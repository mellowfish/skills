# planning

A skill that keeps an agent's plans for in-flight work in one predictable shape: a folder per piece of work, committed beside the code it describes, and deleted once that work lands.

## What it does

Ask your agent to plan a piece of work, fold a shipped phase, settle an open question or close a plan out, and this skill tells it where the plan lives and what shape it takes.
To change the skill or its generator, read [`MAINTAINING.md`](MAINTAINING.md).

- **Every plan is a folder** under the repo's top-level `planning/`, named for the work's tracker ID when it has one (`ABC-142-survey-authoring-ui/`) and for a slug when it doesn't.
  Its `README.md` is the live plan, and the only file re-read every session; `phases/`, `decisions/`, `LOG.md` and `reviews/` appear as the first thing lands in each.
  A single planning file does three jobs with three lifetimes — the live plan, durable decisions and an append-only history — so it grows without bound, and every session that opens it pays for all of it.
- **The README stays lean**: a few words of status, what is known and what is blocked, a phase index, open questions, and an index of decisions.
  A shipped phase shrinks to one line linking the pull request where it landed.
- **Decisions are a person's.** Each one gets a numbered file holding the decision and its reason, in the person's words; a choice the agent makes while building goes to `LOG.md` instead, where it stays open to revisiting.
- **Open questions are worked one at a time**: options, a recommendation and the tradeoffs, then the person decides.
- **Closing out is a sequence**, because deleting the folder is the one moment knowledge is lost for good: commit what is pending, harvest the decisions and the log, place what the code does not already show, repoint every link to the folder, stamp the work done, then delete it.
- **Parent work**, such as an epic split into children, gets a routing table rather than a work log; see [`PARENT-WORK.md`](PARENT-WORK.md).
- **Work spread over several repos** can be laid out as work items with dependencies instead of phases, with the dependency graph and the ready lists generated from a table by [`scripts/workItems.ts`](scripts/workItems.ts); see [`WORK-ITEMS.md`](WORK-ITEMS.md).
- **An optional roadmap**, `planning/ROADMAP.md`, is a durable parking lot for work not yet started, offered when a repo has no tracker.
- **Migrating an older flat planning file** into a folder is covered in [`MIGRATING.md`](MIGRATING.md).

It names no team's conventions.
Where cross-repo plans live and which tracker owns what come from your repo's own agent context, and where that speaks, it wins over the skill.

The agent reads [`SKILL.md`](SKILL.md) when the skill fires, and [`PLAN-README.md`](PLAN-README.md) for the plan's template.

## Installing

In [Claude Code](https://claude.com/product/claude-code), it comes with the `workflow` plugin from this repo's [marketplace](../../.claude-plugin/marketplace.json):

```text
/plugin marketplace add mellowfish/skills
/plugin install workflow@mellowfish
```

Or copy this folder into your own skills directory, such as `~/.claude/skills/planning/`.
It is in the cross-agent [`SKILL.md` format](https://agentskills.io), so another agent that reads that format can use the folder as is.

## What it needs

- A git repository; the skill commits planning changes as they happen.
- [Node](https://nodejs.org) 22.18 or later, only for the work-items generator, which runs on Node's built-in TypeScript support with no dependencies to install.

## Works with

- [`branch-review`](../branch-review/) writes its findings files into a plan's `reviews/` folder and records each review in the plan's README.
