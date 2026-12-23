# Cleaning up archived sessions

Asked to clean up archived or dead sessions, work the queue one session at a time: survey, judge each candidate's work, propose a disposition, and stop or reap only what the person approves.
Nothing here runs unattended; the point of doing it on request is that a person is present for the judgement calls.

**Split every candidate into two independent decisions.** They have different risks, and conflating them is how work gets lost:

- **The session** is a pure leak.
  Archiving made it unreachable from Desktop and Remote Control, so it normally does no more useful work.
  But `archived` is read from the last disconnect the session recorded, and a session can reconnect without recording that, so confirm with the person that they are done with each one before stopping it.
  The exception is `busy`: a session archived mid-task keeps executing, and `stop` rightly refuses it without `--force`.
  Leave those alone and say so; they are the residue this flow cannot close.
- **The worktree** is where judgement is needed, and only `reap` touches it.
  Stop the session first and the worktree keeps waiting; there is no hurry.

A primary session has only the first decision: `stop --dir` it, which also takes the folder off the roster, so say that when proposing it.

## Surveying

```bash
sessions list --disconnected
```

Then for each worktree candidate, from its path (`sessions list --json` carries every one), establish what the work is worth:

```bash
gh pr list --head <branch> --state all --json number,state,mergedAt
git -C <worktree> status --porcelain                      # uncommitted or untracked work
git -C <worktree> log --oneline origin/<default>..HEAD     # commits not on the default branch
git -C <worktree> rev-parse --verify origin/<branch>       # was it ever pushed
sessions reap --label <label> -n                           # what each guard would say
```

Use `git -C`, never `cd`: a `cd` moves the calling session's own working directory, and a later format or lint run then lands on the wrong repo.

Without `gh` installed and logged in, the PR line is unknown rather than "no PR": say so, and judge by the git lines alone.
`reap` uses `gh` too, for a merged PR's branch, and without it keeps a branch it cannot judge, reporting `gh pr list failed`.

## Dispositions

Match each candidate to one, and say which and why before touching anything:

- **PR merged, worktree clean** — `reap --label <label>`: session, worktree and branch, reporting `deleted branch <b> (PR merged)`.
  Every GitHub merge method lands new commits, so the branch's own commits are not on main; `reap` then asks `gh` for a merged PR on that head and force-deletes only if the PR's merged head is the branch tip, or the branch matches a freshly fetched `origin/<default>` over every path it touched.
  A branch kept anyway says which check failed — most often `commits after the merge differ`, real post-merge work to look at, or a later edit on main to the same files, a safe false keep.
- **PR open** — `stop` the session, keep the worktree; the work is in review.
- **A `-review` branch** — the worktree goes by the rules above, but the branch always stays local; `reap` keeps any branch ending in `-review` and says so.
- **Commits not pushed anywhere** — `stop`, keep the worktree, and flag it.
  `reap` would keep the branch, or a detached worktree whose commit nothing holds, but that is a backstop, not the plan: git itself removes a clean worktree whatever its commits.
- **Pushed, no PR, and the person is done with it** — `reap`.
  The session and worktree go; the branch is `KEPT` as unmerged, since a pushed copy may since have been deleted or rewritten.
  `reap -n` says whether it is on origin at the same commit; pass that on and ask once whether the local branch should go too, then add `--delete-branch` on a yes.
- **Abandoned, commits and all** — `reap --delete-branch`, once the person has said yes to losing them.
  The output names the branch's last commit, which brings it back while git still has it.
- **Uncommitted or untracked work** — `stop`, keep the worktree, and surface what is sitting there.
  The brief `start` copied in does not count.
  The usual leftovers that do are a lockfile that `--install` wrote in a repo that commits none, and what the person's `worktree-created` hook laid down where the repo does not ignore it, such as an `.env`.
  `reap -n` names the paths; with the person's yes, delete those, then `reap`.
  Ignored files are not work: `reap` removes them with the worktree, an `.env` the hook laid down and the session then edited included.
- **Nothing to keep** — a probe, or a session that never committed.
  `reap` it.
  Its branch goes even when the main checkout is on another branch or a stale `main`: `reap` checks that checkout's HEAD and a freshly fetched `origin/<default>`, reporting `origin/<default> holds every commit`.

Report residue plainly.
A worktree deliberately kept is not a failure of the cleanup, and `reap` reports what it declined to destroy as `KEPT`, with the reason.

**The app's session list is a third layer, and it clears by itself.** Archiving a session removes its entry, and so does killing one that had registered, archived or not ([fact 13](environment-facts.md)).
So never tell the person to archive an entry afterwards; the report ends at what was removed and what was kept.
Only a session killed before it registered can leave an entry behind, which nothing on disk can clear ([fact 6](environment-facts.md)); say so once in that case.

## Blind spots to name, not paper over

- **`REMOTE` `active` means "connected at launch, no terminal failure since", not "reachable right now".** A connection stuck mid-reconnect writes nothing.
  Fine for a cleanup survey, not proof a phone can reach it.
- **`archived?` sessions are left out of `--disconnected`.** A prompt came in after the archive, so someone may be using them.
  Name them, and stop one only when the person says it is finished.
- **`?` sessions were not evaluated.** Usually registered too recently for Claude to list them.
  Name them as unverified rather than healthy.
- **A banner cleared by `/remote-control` or `/login` with no connect record after it reads as `?`.** Neither command records its own outcome.
- **`failed` is not necessarily garbage.** It lost its connection for a reason other than an archive and may hold work.
  Treat it as "look at this", never "reap this".
