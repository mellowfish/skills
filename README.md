# skills

A collection of AI agent skills, plugins and small tools.

Each skill lives in its own folder under [`skills/`](skills/), in the cross-agent `SKILL.md` format, so any agent that reads that format can use a folder as is.

## Skills

| Skill                                              | What it does                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`writing-for-agents`](skills/writing-for-agents/) | Reference for writing anything an agent reads: skills, agent definitions, `AGENTS.md` / `CLAUDE.md`, memory and context files. Adapted from [Matt Pocock's skill of the same name](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents); see its [differences from upstream](skills/writing-for-agents/UPSTREAM.md). |

## Installing in Claude Code

```text
/plugin install agent-docs --marketplace mellowfish/skills
```

## License

[MIT No Attribution](LICENSE): use, copy, modify and redistribute anything here, with or without credit.

The exception is a skill adapted from someone else's work: its folder's `CREDITS.md` names the source and carries that work's license, which applies to the skill as well.
