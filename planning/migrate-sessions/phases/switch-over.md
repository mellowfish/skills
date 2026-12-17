# Switch-over

Land the work and move the author's machine onto it; needs the person at the machine where the private copy is installed.

## What gets done

- The branch lands on `main` from its pull request, when the person asks, and the plugin installs from the marketplace.
- The author's state moves: the roster to its new path and format, wiki entries and `ps-wiki-` sessions renamed (0003), the account map moved (0008), roots registered, the launcher linked, the `worktree-created` hook pointing at the author's existing bootstrap script (0010).
  The old link has to be removed first, since `setup --link` refuses to replace a link to another launcher; the bootstrap script expects `CLAUDE_PROJECT_DIR`, so the hook sets it from its first argument.
- Each live worktree's remembered account renamed in its git dir, from `claude-session-account` to `sessions-account` (harness seam), or it resumes on the repo default.
- The author's private tools that read the roster or the account map updated in the same step.
- The private copy retired, and the plan closed out.

## Done when

- `sessions list` on the author's machine shows every session it showed before, under the new paths, and `resume --all` brings them back after a restart of tmux.
- The private copy is gone and nothing private points at it.
