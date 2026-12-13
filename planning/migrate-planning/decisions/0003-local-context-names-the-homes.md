# Local context names the homes; the skill has a fallback

The skill names no team's homes.
Where a plan spanning several repos lives, and where tracker-owned fields such as assignment, priority and due dates go, come from whatever the repo supplies: its agent context, or a team skill layered over this one.
Without either, a cross-repo plan lives in the repo that owns most of the work, and tracker-owned fields stay out of the plan.

**How a team supplies its details is the team's call**: a section in its shared agent context, or a thin team skill that defers to this one and adds its homes.
The public skill reads the same either way, so the call doesn't block it.

**Not a config file:** a paragraph of context says the same with no format for the skill to parse.
