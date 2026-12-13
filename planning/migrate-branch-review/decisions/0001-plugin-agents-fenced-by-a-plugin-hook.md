# Plugin agents, fenced by one plugin-wide hook

The review's subagents ship as agents in the plugin, and their write fence is one `PreToolUse` hook declared by the plugin rather than a `hooks` block in each agent's frontmatter, which a plugin's agents ignore.

- **The hook keys on `agent_type`.** It reads the calling agent's namespaced name (`<plugin>:<agent>`) from the hook input, applies that agent's allowed paths, and lets the main session through, since its calls carry no `agent_type`.
- **Its command finds the script through `${CLAUDE_PLUGIN_ROOT}`**, so no install path is hard-coded.
- **A hook that doesn't fire must not pass silently.** The fence fails open if it never runs, so the skill checks for a marker the hook leaves and refuses to start a run without it.
- **The first marketplace install confirms the hook still fires**; both probes loaded the plugin with `--plugin-dir`.

Chosen because it keeps installing to one step and keeps the fence in force, where the alternatives cost either a setup step that copies agents to user scope and drifts from the plugin, or giving up the fence and trusting the agents' own compliance.
If the hook turns out not to fire from a marketplace install, the fallback is that setup step.
