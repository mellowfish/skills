# 0010 — A `worktree-created` hook of the user's own

Before the first session it launches in a worktree, the tool runs `~/.config/sessions/hooks/worktree-created` if it exists and is executable: on `start` for one it creates, and on `resume` or `restart` for one made any other way.
It runs once per worktree, marked in the worktree's git dir; this first said on creation only, revised in the phases 1 to 6 review (finding 22).
It gets the worktree and the main checkout as arguments, and the account, root (when there is one), label, branch and harness in its environment.
A failure is reported as a warning and the launch goes ahead.

It replaces the source's call to a hook script of the author's own, which laid down gitignored local context before Claude resolved `CLAUDE.md` imports; on the author's machine, the new hook runs that script.

## Why

A fresh worktree lacks everything git ignores — local config, symlinks, `.env` files — and filling those in is a need every user has in some form, while what fills them is each user's own.
Running the repo's own Claude `SessionStart` hooks instead was rejected: they expect Claude's input and session, and would tie a general need to one harness.

**Per-repo, per-account or per-root behaviour is the hook's to decide**, from the context it is given, so the tool carries no per-target configuration yet.
If that stops being enough, the extension is a local `git config sessions.worktreeCreated <script>`, as `sessions.account` and `sessions.branchPrefix` already work — never a hook file committed in a repo, which would run code from any clone on worktree creation.

## Consequences

- The include approval stays, as the Claude Code harness's pre-launch preparation (0009): a worktree needs its own approval before `CLAUDE.md` imports from outside it load, and it is explained in those terms, without reference to any one setup.
- `--install` stays a separate flag, since installing dependencies is common enough to want one.
