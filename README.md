# skills

A collection of AI agent skills, plugins and small tools.

Each skill lives in its own folder under [`skills/`](skills/), in the cross-agent [`SKILL.md` format](https://agentskills.io), so any agent that reads that format can use a folder as is — except a skill whose plugin also ships its subagents or hooks, such as [`branch-review`](skills/branch-review/), which needs that plugin.

## branch-review

[`branch-review`](skills/branch-review/) is a code review that leaves a worklist behind instead of a wall of chat.

- **Generation** fans subagents out over the branch's committed diff, one per area of the code, then merges, deduplicates and votes on what they found, and writes the survivors to a numbered findings file beside the work's plan.
  Each finding has to earn its place: problems only, sized against the repo's own [calibration](skills/branch-review/README.md#calibrating-it-for-your-repo) of what matters, with the fix that makes the bad state unrepresentable preferred over the one that patches an instance.
- **Burn-down** works that file in later sessions, a few findings at a time, with you deciding fix or defer on each, and stamps the plan with a record that the review happened and how it resolved.
- **Teammate mode** reviews someone else's GitHub pull request the same way, turning findings into draft comments on a pending review that you approve before anything is posted, and checks a later push against them.

It needs [Claude Code](https://claude.com/product/claude-code) with the `review` plugin, which carries the four subagents and a hook that fences what each may write, plus [Node](https://nodejs.org) 22.18 or later and [`git`](https://git-scm.com); teammate mode also needs [`gh`](https://cli.github.com).

## Skills

| Plugin       | Skill                                                | What it does                                                                                                                                                                                                                                                                                                                                           |
| ------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `review`     | [`branch-review`](skills/branch-review/)             | Reviews a branch or a teammate's pull request with subagents into a findings file, then works it down over later sessions.                                                                                                                                                                                                                             |
| `workflow`   | [`planning`](skills/planning/)                       | Planning docs for in-flight work: where a plan lives, the folder shape it takes, and closing it out.                                                                                                                                                                                                                                                   |
| `sessions`   | [`spawn`](skills/spawn/)                             | Runs durable Claude Code sessions in tmux, reachable by Remote Control: one per project folder, or one per git worktree for a task split off on its own, with reboot recovery and guarded cleanup.                                                                                                                                                     |
| `agent-docs` | [`setup-agent-context`](skills/setup-agent-context/) | Sets up a repo's agent context: [`AGENTS.md`](skills/setup-agent-context/template/AGENTS.md) and [`CLAUDE.md`](skills/setup-agent-context/template/CLAUDE.md), an [`.ai/`](skills/setup-agent-context/template/.ai/) spine with a memory index, and gitignored local context.                                                                          |
| `agent-docs` | [`writing-for-agents`](skills/writing-for-agents/)   | Reference for writing anything an agent reads: skills, agent definitions, `AGENTS.md` / `CLAUDE.md`, memory and context files. Adapted from [Matt Pocock's skill of the same name](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents); see its [differences from upstream](skills/writing-for-agents/UPSTREAM.md). |

## Installing in Claude Code

Add the [marketplace](.claude-plugin/marketplace.json) once, then install the plugins you want:

```text
/plugin marketplace add mellowfish/skills
/plugin install review@mellowfish
/plugin install sessions@mellowfish
```

A plugin installs as a whole, so to take a single skill without the rest of its plugin, copy its folder into your own skills directory.
`branch-review` is the exception: its subagents and write fence come only from the `review` plugin.

## License

[MIT No Attribution](LICENSE): use, copy, modify and redistribute anything here, with or without credit.

The exception is a skill adapted from someone else's work: its folder's `CREDITS.md` names the source and carries that work's license, which applies to the skill as well.
