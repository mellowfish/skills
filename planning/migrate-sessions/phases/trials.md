# Trials

Run the skill the way a stranger would, per `.ai/workflow.md`.

## What gets built

Fixes for whatever the trials find.

## How

- A fresh agent given only `skills/spawn/` and a scratch home, in two scratch repos — one empty, one with existing content — scripting the person's answers and reporting every place it had to guess: first-run setup with and without roots, a worktree split off with a brief, a reboot recovery, and a cleanup of an archived session.
- The environment facts rechecked against the current Claude Code build, each one either confirmed or updated with the build it was checked on.
- The `Bash(sessions:*)` allow rule checked against current Claude Code (0001).

## Done when

What the trials find is edge cases, not gaps in the flow.
