# Commit by default, push only when told

At the end of generation and of burn-down, the skill commits the findings file and its other changes by explicit path, without asking.
It makes a new commit unless the repo's context says branches carry one amended commit, and it pushes or opens a pull request only when the repo's context or the person says to.
The original's force-push and draft pull request on every phase, and its reliance on its own workflow's rules, are not the default; a repo that wants them says so in its own context.

Chosen because a stranger's remote must not take a force-push nobody agreed to, while the committed findings file is what lets burn-down span sessions and machines, so committing stays.

The risk the person named is a pile of small commits that never get pushed.
So the skill is not done until it has been run in the author's own working repos, whose context says amend and push, and shown to amend the branch's one commit and push it there rather than stack new ones.
