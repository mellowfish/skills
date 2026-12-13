# One skill for both planning styles

The public `planning` skill reconciles two earlier styles of planning doc.
Where they differ, it takes:

- **One named file per phase under `phases/`**, not the current phase's detail inline in the README.
- **`ROADMAP.md` as an optional approach**, offered as a durable parking lot, never required.
- **The full close-out**: harvest, place, repoint, stamp, delete.
  The deletion is where durable knowledge is lost for good, so this step is not optional.
- **Decisions are a possible source of agent context, not its default destination.**
  Code is king: agent context holds only what the code doesn't readily reveal, and many decisions end up as plain code-level constraints that need no doc at all.
  At close-out, a decision the code already enforces is done, not promoted.
- **A gentle push to commit planning docs early and often**, and to use a branch-protection exemption for planning-only changes where the repo has one.
  A plan that sits uncommitted for days, or waits behind a code review it doesn't need, is an easy trap.
  The push is aimed at the person as much as the agent: the skill reminds them to commit planning changes while work is in flight, gently, since a reminder that nags gets tuned out.
