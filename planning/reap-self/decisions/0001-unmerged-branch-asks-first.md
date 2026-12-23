# An unmerged branch asks first, then goes too

The session runs `reap --self -n` first.
When the branch isn't merged, it says so, says whether the branch exists locally, on the remote or both, and asks once whether to reap and delete the local branch.

- **Yes** reaps the session, the worktree and the local branch, unmerged commits included.
- **No** leaves everything as it was.
- **Yes, but keep the branch** is honoured too: the CLI has to be able to do either.

Without that confirmation passed as a flag, `reap --self` stops at an unmerged branch with nothing killed.
A `-review` branch is never merged and `reap` always keeps it, so it passes without asking.

Plain `reap` gets the same flag and the same question.
Without the flag it keeps an unmerged branch, as it does today.

**Why:** the skill's goal is to do what is asked, and it should never force someone into their own terminal to run a trivial git command.
Most of these requests are deliberate ("we are abandoning this work"), so refusing is silly; a few are a slip ("we are done here, right?"), and a quick confirm is the right approach for a destructive action we are unsure about.
Keeping the branch without asking is a quiet failure.
Plain `reap` having no way to do this was a gap, not a choice: it had not come up in practice yet.
