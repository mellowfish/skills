# 0001 — A linked `sessions` command, with the launcher by path until it is linked

People get a `sessions` command from a launcher in `scripts/` that they link onto their `PATH` once, through `setup` (0005).
The agent uses that same command once it is linked, and runs the launcher by path, `bash <skill-dir>/scripts/sessions <verb>`, only before then — in practice, during first-run setup.
The launcher checks the Node floor, and a first install is where Node is most likely too old; `node` on `sessions.ts` directly, the way `planning` and `branch-review` run their scripts, would fail there with a loader error instead (finding 15 of the phases 1 to 6 review).

## Why

A command on `PATH` is worth keeping for people: after a reboot, `sessions resume --all` is typed by hand, before any agent is running.

A plugin's `bin/` folder was considered and dropped.
Claude Code puts it on the Bash tool's `PATH` only, never the user's shell or tmux, so it would serve the agent alone, which has `node` already.
And every plugin here has the repo root as its source, so a `bin/` there would hand the command to every plugin's users, not only this one's.

The agent prefers the linked command because an allow rule matches the start of a command, and `<skill-dir>` sits in a plugin cache path that changes with every update; only a stable command name gives a rule something to match.

## Consequences

- The launcher runs `node` on `sessions.ts`, with no `tsx` and no `node_modules`, so it needs nothing installed beyond Node itself.
- The skill mentions `Bash(sessions:*)` as an optional allow rule, the person's to add, with its rule that session state changes only when the person asked as the guard either way.
  The rule's syntax is checked against current Claude Code during the trials.
