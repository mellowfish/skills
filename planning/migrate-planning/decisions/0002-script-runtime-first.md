# Settle the script runtime first, then ship work items whole

The work-items layout ships with its generator, so the skill keeps its rule that the dependency graph and ready lists are never maintained by hand.
That makes `planning` the first skill here to ship a script, so the open question in `.ai/stack.md` of how skill scripts run once installed is settled before this skill ships, not worked around.

**Why:** the question has to be answered anyway, and `branch-review`, the skill most wanted here, is also the most scripted; answering it on the smaller generator first costs less than shipping `planning` without work items and revisiting it.
