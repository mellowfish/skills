# migrate-sessions — Code Review

Review of the committed work on `migrate-sessions` (base `bc06b06`, `origin/main`).
Problems only (bugs, inconsistencies, fidelity gaps, latent traps) — no praise, no style nits.
Sibling to [README.md](../README.md).

**Calibrated against:** `.ai/review-calibration.md` — a public repo of steering text and small scripts installed by strangers; steering contradictions fail silently, scripts fail loudly and are rerun, and leaks, unpermitted actions on the installer's remote and state a person repairs by hand are High.

Each item carries a **Severity** (impact), an **Effort** (size of the fix), and a **Decision** line.
Severity and Effort are bucketed, spelled-out labels — no numbers, no time estimates.
`Decision: None needed` means the fix is settled and there is nothing to weigh; anything else states the fork someone has to answer.
A **Lint rule** line, where present, proposes a rule that removes the defect's whole class; it is asked as its own yes beside the fix and never makes the finding a fork.
Work them one at a time; accept or reject each on its own, settled or not.
A **Where** line records the code as it stood when the finding was filed and is not updated on a fix; the **Resolution** line names where the fix landed.

Severity scale: **High** (correctness/data risk), **Medium** (real gap, bounded blast radius), **Low** (contained business edge case or brittleness).
Every finding names the plausible scenario that reaches it and what that costs; "technically possible" is not a severity.
Whether infrastructure failure modes are out of scope is set by the calibration above, not assumed.
Effort scale is relative sizing for prioritization, not a time estimate: **Extra-small** (one spot), **Small** (contained, single-spot change), **Medium** (a few coordinated changes or new tests), **Large** (cross-cutting, touches several modules).

Nothing was filed High; [Q1](#q1-does-the-calibration-cover-what-spawn-can-destroy)'s answer later raised [finding 3](#3-reap-deletes-a-branch-on-a-stale-upstream-and-reports-the-remote-still-holds-it).
The Mediums are guards on the verbs that kill sessions and remove worktrees or branches, which act on the wrong target or trust stale state in reachable cases, plus two places where the port kept behaviour tuned to the source's setup.
The calibration was written around `branch-review` and does not say what `spawn` destroying a session, a roster entry or a branch costs; [Q1](#q1-does-the-calibration-cover-what-spawn-can-destroy) asks, and its answer could lift findings 1 to 3.

---

## Burn-down waves

The numbered findings below are in severity order.
**This section regroups them into waves for burn-down** — batches that share a file, a decision, or both.

Each wave runs in two halves: **every decision in the wave gets made before any edit in the wave is started.**
Waves run in group order by default; within a group they can be taken in any order, in separate sessions.
A wave is batching, not bulk acceptance — any finding can still be rejected or deferred on its own.

**Each group leads with its settled fixes** — the findings whose `Decision` line reads `None needed`.
Those waves have no Decide half; they are still worked one at a time and can still be rejected.

**The merge bar: everything through Wave 3, and Wave 6, lands before this merges.**
Waves 1, 2 and 6 are the guards on the verbs that kill and delete, and Wave 3 is what the public repo would otherwise ship tuned to one person's setup; neither is recalled from an installed copy once it lands.
Later waves may still land in the initial PR; the bar is what must, not what may.

### Pre-merge blockers

#### Wave 1 — settled fixes

No decisions in this wave.

- [2](#2-reap-of-a-worktree-with-a-live-session-skips-the-occupancy-check) — in `reapWorktrees`' with-session branch, refuse when another session occupies the worktree, whatever `--force` says, as the no-session branch already does.

**Then edit:** one change in `reap.ts` and one case in `reap.test.ts`.

#### Wave 2 — the kill and delete guards

Findings [1](#1-stop-or-restart-of-a-never-started-folder-acts-on-another-folders-session), [3](#3-reap-deletes-a-branch-on-a-stale-upstream-and-reports-the-remote-still-holds-it), [4](#4-occupancy-checks-compare-a-cwd-to-a-folder-by-raw-string), [7](#7-stop-falls-back-past-an-ambiguous-name-and-stops-by-session-name).
Each is a check in front of a kill or a removal that resolves the wrong target or trusts stale state: 1 and 7 share `primary.ts`'s stop path, 3 is `reap.ts`'s branch gate, and 4 feeds the occupancy checks that [2](#2-reap-of-a-worktree-with-a-live-session-skips-the-occupancy-check) and `list` rely on.

**Decide:**

- **[Q1](#q1-does-the-calibration-cover-what-spawn-can-destroy)** — whether a killed session, a lost roster entry and a deleted branch are High here, and the calibration says so.
  Answer it first: it sets the severity of 1 and 3, and whether the type-level rung is worth its cost on 1.
- **[Q2](#q2-does-let-it-throw-hold-for-spawns-multi-target-passes)** — whether "let it throw" holds for `resume --all`, `restart --all` and `reap` over several targets.
  Bears on no finding here; an answer of "no" opens new work.
- **[Q3](#q3-should-reap-count-ignored-files-as-work)** — whether ignored files, such as a hook-laid `.env` the session edited, keep a worktree from `reap`.
- **Finding 1** — patch `resolveTarget` to treat a bare name another folder holds as "no session here", or make `Target.session` absent for a folder never started, so a kill cannot be planned against a name the folder does not own.
  Recommend the type change: it closes the restart path too, where the patch needs a second check.
- **Finding 7** — give `resolveFolder` a not-found error the caller can tell apart and fall back only on it, or document that `stop` resolves an ambiguous name by session.
  Recommend the first; decision 0006 says an ambiguous name is never guessed.
- **Finding 3** — refresh the upstream before `-d` and treat a vanished remote branch as no upstream, or judge a branch with an upstream through the `onDefault` and merged-PR gates only.
- **Finding 4** — normalise `Agent.cwd` and pane paths once where the registry and pane table are read, or patch each comparison with `norm()`.
  Recommend the read boundary, so no later comparison can be written wrong.

**Then edit:** `primary.ts` first (1, then 7, which touch the same function), then `registry.ts` and `tmux.ts` (4), then `reap.ts` (3), whose tests sit beside Wave 1's.

#### Wave 3 — what ships to strangers

Findings [5](#5-the-org-prefix-strip-ships-to-strangers), [6](#6-the-skill-steers-the-install-flag-at-any-node-repo-but-it-always-runs-npm-install).
Both are behaviour or steering the port kept from the source's own setup, which the plan said must become a placeholder, a setting or a cut.

**Decide:**

- **[Q4](#q4-are-web-app-and-the-general-cli-names-real)** — whether `web-app` and the `General (CLI)` session names are real names from the source machine.
  If yes, they are leaks, High, and are replaced in this wave.
- **Finding 5** — cut the prefix list and keep `sessions.shortName` as the only override, or make the prefixes a user setting.
  Recommend the cut.
- **Finding 6** — narrow `SKILL.md` to npm repos and point other package managers at the `worktree-created` hook, or have `--install` pick the package manager from the lockfile.

**Then edit:** `worktree-support.ts`, `usage.ts` and the `--pr` test fixtures together for 5; `SKILL.md` (and `worktree.ts` if detecting) for 6.

#### Wave 6 — folders that are gone

No decisions in this wave.

- [19](#19-restart-of-a-folder-that-is-gone-relaunches-the-session-in-the-home-directory) — refuse a primary restart whose folder is gone, before the kill.
- [20](#20-stop-by-path-cannot-take-a-deleted-folder-off-the-roster) — look a path up on the roster before refusing it as missing.

**Then edit:** `primary.ts` for 19 and `folders.ts` for 20, with their cases together in `primary.test.ts`.

### Post-merge cleanup

#### Wave 4 — settled fixes

No decisions in this wave.

- [9](#9-the-entry-point-can-cut-off-piped-output-on-macos) — set `process.exitCode` instead of calling `process.exit`.
- [13](#13-the-helps-state-legend-omits-held) — add `held` to the help's `STATE` legend.
- [16](#16-the-readme-makes-a-windows-claim-against-decision-0011) — drop the README's Windows claim.

**Then edit:** any order; no two share a file.

#### Wave 5 — small forks

Findings [8](#8-an-empty-account-name-falls-through-to-the-default-account), [10](#10-a-flag-value-starting-with-a-dash-is-refused-as-missing), [11](#11-a-failing-hooks-stdout-is-dropped), [12](#12-include-approval-replaces-a-symlinked-claudejson-with-a-plain-file), [14](#14-the-dry-run-flag-is-claimed-for-every-verb-that-writes-but-setup-and-roots-lack-it), [15](#15-a-first-run-on-too-old-a-node-fails-with-a-loader-error-the-skill-does-not-explain), [17](#17-formatmd-hands-remark-tracked-files-deleted-from-the-working-tree), [18](#18-decision-0011s-platform-stance-is-not-the-one-intended).
Each one small question with a cheap answer either way; 8 and 10 are both decisions about `parseArgs`' string-flag values, so settle them together.

**Decide:**

- **Finding 8** — refuse an empty value for every string flag in `parseArgs`, or patch `resolveAccount` alone with `o.explicit !== undefined`.
  Recommend `parseArgs`: it also closes `--base`, `--label`, `--branch` and `--name` falling back on `""`.
- **Finding 10** — let a string flag take any next word but `--`, or keep the refusal and make its message name `--flag=value`.
  If 8 goes to `parseArgs`, make both changes in one pass.
- **Finding 11** — print the hook's stdout tail beside its stderr and give `--install` the same, or add one shared helper that prints a failing child's output tail and use it at both sites.
- **Finding 12** — write through the resolved path at all three temp-and-rename sites, or fix only `roots` and the roster and reject the `.claude.json` half if Claude Code's own writes already replace a link.
- **Finding 14** — reword the two claims to name the session verbs, or add `-n` to `setup --root/--link` and `roots add|remove` so the claims become true.
- **Finding 15** — add a `SKILL.md` line explaining a `.ts` loader error from `node`, or have first-run step 1 call the launcher by path so it prints the floor message itself.
- **Finding 17** — filter deleted paths out inline, or move the file listing into a `bin/` script that `lint:doc-links` shares.
- **Finding 18** — say both Linux and Windows are unsupported in decision 0011, `SKILL.md` and `MAINTAINING.md`, or keep Linux as untried.

**Then edit:** `args.ts` for 8 and 10 together; `usage.ts` for 14 sits beside Wave 4's 13; the rest in any order.

#### Wave 7 — what the port left behind

Findings [21](#21-the-launcher-refuses-to-run-inside-a-repo-that-pins-an-older-node), [22](#22-a-worktree-start-did-not-create-never-gets-the-worktree-created-hook), [23](#23-reattach-may-no-longer-earn-its-place).
Each compares the port with the source tool, and none shares a file with another's likely fix except `worktree.ts` (22 and 23).

**Decide:**

- **Finding 23** — cut `--reattach`, or keep it and restore the step its text lost.
  Answer it before 22, since a cut removes one of the ways into `resume` that 22 covers.
- **Finding 22** — run the hook once for any worktree that has not had it, or keep creation-only and say what that leaves out.
  Recommend the first.
- **Finding 21** — have the launcher fall back to another Node, or keep the refusal and name the pin in its message.
  Recommend the fallback.

**Then edit:** 23 first, then 22, both in `worktree.ts`; 21 in any order.

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. Does the calibration cover what spawn can destroy

- **Status:** Answered
- **Resolution:** `.ai/review-calibration.md` now has a "What the session manager destroys" line under Irreversible surfaces: a branch deleted while no ref still holds its commits, or a worktree removed from under a running session, is High; killing an idle session or dropping a roster entry is Medium, since `start` restores both.
  Finding 3 rises to High; findings 1 and 2 stay Medium.
- **Bears on:** [finding 1](#1-stop-or-restart-of-a-never-started-folder-acts-on-another-folders-session), [finding 2](#2-reap-of-a-worktree-with-a-live-session-skips-the-occupancy-check), [finding 3](#3-reap-deletes-a-branch-on-a-stale-upstream-and-reports-the-remote-still-holds-it)

The filed calibration was written around `branch-review`.
Its script failure model ("a script that throws leaves its scratch run directory behind and is rerun") fits a run-directory script, but `spawn` writes durable user state (roster, roots, account map, a symlink on `PATH`), kills live tmux sessions, and `reap` removes worktrees and branches.
Its Irreversible surfaces section names rebase, amend, stash and findings files, not a killed session, a lost roster entry, a branch deleted while its only copy is a stale tracking ref, or a `setup --link` replacing a file on `PATH`.
This review rated findings 1 to 3 Medium for want of a line saying otherwise; if those are High here, the calibration should say so, and those three rise with it.

### Q2. Does let-it-throw hold for spawn's multi-target passes

- **Status:** Answered
- **Resolution:** yes.
  The calibration's Out of scope entry now says it holds for a pass over several targets: a throw stops the pass, and rerunning `resume --all` brings back whatever is still down.
  The source tool behaved the same way (plan every target, then run them, with no per-target handling).
- **Bears on:** `resume --all`, `restart --all` and `reap` over several targets, and every roster rewrite

The calibration puts infrastructure failures inside scripts out of scope on the grounds that the run is rerun.
For this CLI a throw midway through a multi-target pass, or during a roster rewrite, could leave part of the set killed and not relaunched.
Whether the rule applies unchanged to `skills/spawn/`, or the calibration carves this out under its hand-repair line, decides whether any partial-pass handling is in scope.

### Q3. Should reap count ignored files as work

- **Status:** Answered
- **Resolution:** no; being disposable is what ignored files are for.
  [cleanup.md](../../../skills/spawn/references/cleanup.md) now says `reap` removes them with the worktree, a hook-laid `.env` the session edited included.
- **Bears on:** `reap`'s worktree removal (`skills/spawn/scripts/lib/reap.ts`, `removeWorktree` and `pruneResidue`)

`git worktree remove` deletes ignored files, and `pruneResidue` clears what is left; the settled reap rule covers untracked files only.
A `.env` or local config the `worktree-created` hook laid down and the session then edited by hand is ignored, so `reap` deletes the edits without a word.
If that should keep the worktree, or at least be named in the dry run, it is new behaviour for the plan to settle; if not, `cleanup.md` could say so.

### Q4. Are web-app and the General (CLI) names real

- **Status:** Answered
- **Resolution:** the repo name the fixtures carried was a real one, so it was High, and this file now shows it as its replacement, `web-app`; "General (CLI)" was generic, left from when sessions were mixed CLI and Desktop panes, but tired.
  The repo name is replaced with `web-app` in the `--pr` fixtures and the `roster.ts` comment is rewritten without its example, here and in this branch's earlier unpushed commits, which carried it; the display names in `primary.test.ts` and `entered-worktree.test.ts` are now `… : Notes`.
- **Bears on:** [roster.ts](../../../skills/spawn/scripts/lib/roster.ts) — the `namesFile` comment ("`web-app` was "API: General (CLI)""); [worktree-start.test.ts](../../../skills/spawn/scripts/test/worktree-start.test.ts) — `PROJ-628-web-app`; [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — "Docs: General (CLI)"; `entered-worktree.test.ts` and `primary.test.ts` — `… : General (CLI)` display names

The plan says examples and fixtures that name real repos and tickets must become placeholders.
These strings have the shape of a real repo and real session names with only the ticket key swapped (`PROJ-628-web-app`), and the `roster.ts` comment records an incident on the source machine.
Nothing in them identifies anyone, so the review did not file them; only the author knows whether they are real.
If they are, the calibration makes them High, and they go to `acme-api`-style placeholders in Wave 3.

---

## 1. Stop or restart of a never-started folder acts on another folder's session

- **Severity:** Medium
- **Effort:** Small
- **Decision:** patch `resolveTarget` to return no session for a bare name another folder holds, or make `Target.session` absent for a never-started folder so `planStop` and `planRestart` must handle "never started" (type change)
- **Status:** Fixed
- **Resolution:** settled by [decision 0012](../decisions/0012-stop-and-restart-never-derive-a-session.md) — the guessing went, rather than either patch.
  `resolveTarget` in [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) now returns a folder's session only when the roster records it or a live session of its bare name runs in exactly that folder; `stop` reports a folder with none as having nothing to stop, `restartTargets` sends one through `start`'s clash refusal, and `planStop` forgets the folder named rather than whichever entry holds the session.
  Pinned in [primary.test.ts](../../../skills/spawn/scripts/test/primary.test.ts) ("stop and restart of the never-started folder leave the other folder's session alone"); `SKILL.md` and the help say so.
- **Where:** [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) — `resolveTarget`, the `forgotten` callback in `planStop` (looks the entry up by session), `planRestart` (no clash check); [cli.ts](../../../skills/spawn/scripts/lib/cli.ts) — the `stop` and `restart` cases; [roster.ts](../../../skills/spawn/scripts/lib/roster.ts) — `rosterSync` (matches an entry by session name)

`resolveTarget` returns `f.entry?.session ?? bareSession(f.dir)` and never asks whether another folder already holds that bare name; `startTargets` asks through `holderOf`, `stop` and `restart` do not.
Writer: the person, naming a folder they have not started by the qualified form the tool itself suggests — `~/code/notes` runs as `ps-notes`, and they type `stop --dir wikis:notes` or `restart --dir wikis:notes`, the clash decision 0006 describes.

- `stop`, with `ps-notes` live: `planStop` kills code/notes' session, and the `forgotten` callback looks the roster up by session and forgets `~/code/notes`.
- `stop`, after a reboot with nothing live: it prints "ps-notes is not running — nothing to stop" and still forgets code/notes, so the next `resume --all` silently leaves it down.
- `restart`: kills and relaunches `ps-notes` in `~/wikis/notes`, or starts it there when down, with no clash check; the next run's `rosterSync` matches the roster entry by session and writes the wikis session's display name onto code/notes in the roster and `names.jsonl`.

The folders module's own header names the promise this breaks: "a wrong guess starts or stops the wrong session".
Medium rather than High because the session is idle (`killCheck` refuses a busy one) and a `start` restores the entry; [Q1](#q1-does-the-calibration-cover-what-spawn-can-destroy) decides whether that repair counts as High here.

Fix direction: the stronger rung makes `Target.session` optional for a folder with no roster entry whose bare name another folder holds, so the planners cannot build a kill against it; `stop` then reports nothing running and touches no roster line, and `restart` goes through `start`'s clash refusal.
The `forgotten` callback should forget `t.dir`'s entry, not whichever entry holds the session name.
Pin it in `primary.test.ts`'s session-names block with the existing `clash()` setup: `stop` and `restart --dir wikis:notes` kill nothing, and code/notes stays on the roster.

---

## 2. Reap of a worktree with a live session skips the occupancy check

- **Severity:** Medium
- **Effort:** Small
- **Decision:** None needed — in `reapWorktrees`' with-session branch, look for another occupant of the worktree (any registry agent there other than the `wts-` pane's pid, and `occupantAt`'s tmux-pane fallback) before the kill, and skip with the no-session branch's messages whatever `--force` says
- **Status:** Fixed
- **Resolution:** `occupantAt` and `agentPaneAt` take an `except` session to ignore; [reap.ts](../../../skills/spawn/scripts/lib/reap.ts)'s new `occupiedBySomeoneElse` runs in both branches of `reapWorktrees`, the with-session one passing its own session after `killGate` and before the kill.
  Pinned in [reap.test.ts](../../../skills/spawn/scripts/test/reap.test.ts) ("with its session idle, still refuses a worktree another session is in, even with --force"), which fails without the fix.
  The defect was carried over from the source tool, not introduced by the port.
- **Where:** [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — `reapWorktrees`, the `if (t.sess)` branch, against the no-session branch's `occupantAt` check below it; both `--label` with a live session and `--path` (through `wtSessionAt`) reach it; the promise the fix makes true, unchanged by it: `reap.ts`'s header ("will not … pull a worktree out from under a session it does not own") and [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — the reap help ("refused, never killed")

The no-session branch refuses a worktree another session occupies, ours or a stranger's, even with `--force`, because "removing the directory from under it would strand it"; the help promises the same ("A worktree a claude this tool did not start is running in (a Desktop pane) is refused, never killed").
The with-session branch runs `killGate`, which checks only the `wts-` pane, kills the session and removes the worktree.
Writer: the harness registry, which records a Desktop pane opened on the worktree, or a `ps-` primary that entered it, with that worktree as its cwd.
`reap --label x` with `wts-x` idle and a Desktop pane open in the same worktree removes the directory and, if merged, the branch, leaving the pane in a directory that no longer exists; getting it back is a hand-run `git worktree add` on the branch.

`occupantAt` takes no pid to exclude, and `agentPaneAt` would return the `wts-` pane itself, so the check needs an except-this-session parameter rather than a bare call.
Pin it in `reap.test.ts` beside the existing occupant cases: a `wts-x` session plus a Desktop agent in the same cwd, `reap --label x --force`, and no kills and no git writes.

---

## 3. Reap deletes a branch on a stale upstream and reports the remote still holds it

- **Severity:** High (raised from Medium by Q1's answer: a branch deleted while no ref still holds its commits)
- **Effort:** Small
- **Decision:** refresh the upstream before `git branch -d` and treat a vanished remote branch as no upstream, or skip `-d` for a branch with an upstream and judge it through `onDefault` and `mergedPrVerdict` alone
- **Status:** Fixed
- **Resolution:** the second option, extended: `reap` no longer uses `git branch -d` at all, which is what consulted the upstream.
  A branch goes only once merged — [reap.ts](../../../skills/spawn/scripts/lib/reap.ts)'s new `inHead` (the main checkout's HEAD holds every commit), a fresh `origin/<default>`, or a merged PR — so a pushed, unmerged branch, an open PR's included, is `KEPT`; the session and worktree still go.
  `dashDTarget`, `mergedInto` and `wouldDashD` are deleted; the help and `cleanup.md` say so, the open-PR warning in `cleanup.md` goes with the behaviour it warned about, and `reap.test.ts` pins the pushed-but-unmerged case.
- **Where:** [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — `deleteBranch` (the `git branch -d` call and its report through `dashDTarget` and `mergedInto`), `wouldDashD` (the dry-run twin), `dashDTarget`'s doc comment ("nothing is lost, since the remote holds it"); [cleanup.md](../../../skills/spawn/references/cleanup.md) — the dry run's "`origin/<b>` still holds it" offered as reassurance; [reap.test.ts](../../../skills/spawn/scripts/test/reap.test.ts) — the cases pinning the "still holds it" report

`git branch -d` passes when the local tip is contained in the branch's upstream as last fetched, and `reap` fetches only `origin/<default>`, so this is the one branch gate judged against a ref nothing refreshed.
Writer: `refs/remotes/origin/<br>` is written by the session's `git push -u`, or by `start --checkout` of an origin-only branch; it goes stale when someone deletes or force-pushes the remote branch — a PR closed unmerged and its branch deleted — and nobody has fetched since.
`reap` then deletes the local branch and reports `deleted branch <br> (origin/<br> still holds it)`, which is false; the next pruning fetch drops the tracking ref, and the work survives only as unreachable objects until gc, recoverable through `git fsck --lost-found`.
That repair is the calibration's High class; Medium because someone else has to delete or rewrite the remote branch first.

Fix direction: before `-d`, when there is an upstream, `git fetch --quiet origin <branch>` with `GIT_TERMINAL_PROMPT=0` as `onDefault` does; if the remote ref is gone, fall through to the HEAD, `onDefault` and merged-PR gates.
The dry run should say it judged against the upstream as last fetched, as its merged-PR line already does.
Pin it in `reap.test.ts`: a branch whose upstream is set but missing after the fetch is kept, or falls through to the other gates, not deleted.

---

## 4. Occupancy checks compare a cwd to a folder by raw string

- **Severity:** Medium
- **Effort:** Small
- **Decision:** normalise each `Agent.cwd` and `Pane.path` once where the registry and pane table are read (every consumer then gets real paths), or patch each comparison with `norm()`
- **Status:** Fixed
- **Resolution:** normalised at the read boundary: `Registry`'s constructor and `panes()` resolve each cwd and pane path with `norm()`, and `inCwd`, `agentPaneAt` and `recordedName` normalise the folder asked about.
  Pinned in [tmux-roster.test.ts](../../../skills/spawn/scripts/test/tmux-roster.test.ts) ("a folder named through a symlink"), which fails without the fix.
- **Where:** [registry.ts](../../../skills/spawn/scripts/lib/registry.ts) — `Registry.inCwd`; [tmux.ts](../../../skills/spawn/scripts/lib/tmux.ts) — `agentPaneAt`; [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) — `recordedName` (`r.cwd !== repoDir`); consumers that miss with them: [list.ts](../../../skills/spawn/scripts/lib/list.ts) — worktree rows' `occupantAt` and the `inCwd` others count, [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — resume's `occupantAt` refusal, [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) — `planRestart`'s "already holds N other session(s)" note, and `reap.ts`'s `occupantAt` check

Everything else in the package compares paths through `same()` or `norm()`, and `hasConversation` adds the `realpath` form for this exact reason, but these three compare raw strings.
Writer: a root registered through a symlink (`roots add code ~/code` where `~/code` is a link), a child linked under a root (`subdirs` follows links on purpose), or a `--dir` under `/tmp` or `/var` on macOS; the folder's `dir` is the link form while the harness and tmux report the physical cwd.
For such a folder, `inCwd` finds nothing, so `list` shows `down` for a folder with a Desktop pane open, `startOne`'s "this checkout already holds N other session(s)" note never fires and a second session starts beside the pane, and `occupantAt` — which backs `resume`'s and `reap`'s occupancy refusals — misses the same way when a worktree path arrives in link form.
`recordedName` also misses the harness's record, so a name set in the app is not picked up, though the roster usually covers it.

Fix direction: normalise once at the read boundary, in `Registry` construction and `panes()`, so the comparison cannot be written wrong; a unit test builds a `Registry` with a cwd of `realpath(tmp)` and queries `inCwd` through a symlink to it.

---

## 5. The org-prefix strip ships to strangers

- **Severity:** Medium
- **Effort:** Small
- **Decision:** cut the prefix list and keep `git config sessions.shortName` as the only override, or make the prefixes a user setting (a multi-valued `git config sessions.stripPrefix`)
- **Status:** Fixed
- **Resolution:** made a setting, the second option: `repoShortName` in [worktree-support.ts](../../../skills/spawn/scripts/lib/worktree-support.ts) strips the first prefix a multi-valued `git config sessions.stripPrefix` names, set globally for an org's prefixes or per repo, and none unless one is set; `sessions.shortName` still names a clone outright.
  The hard-coded list and its rename-history comment are gone, the help says how to set it, and [worktree-start.test.ts](../../../skills/spawn/scripts/test/worktree-start.test.ts) pins both no-prefix-by-default and the first match winning, on neutral repo names.
- **Where:** [worktree-support.ts](../../../skills/spawn/scripts/lib/worktree-support.ts) — `repoShortName` and its doc comment ("`globex-` is mid-rename to `initech-`. Bare `initech` alone stays…"); [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — the `--pr` help ("the repo minus its initech-/globex-/acme- prefix"); [worktree-start.test.ts](../../../skills/spawn/scripts/test/worktree-start.test.ts) — the `--pr` cases built on `globex-service` and `acme-users-service`; caller [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `startWorktree` (the `--pr` label)

The plan lists "repo short names strip a hard-coded list of org prefixes" among the workplace details that must "become a placeholder, a setting or a cut"; the port renamed the strings and kept the mechanism.
A stranger's `--pr` start in a repo named `acme-web` — `acme` being the most common placeholder org there is — silently gets a label without the prefix, and with a repo named `web` beside it, a review of the same head in each produces the same `wts-` name and the second start is refused as a tmux clash.
The doc comment also keeps one organisation's rename history ("mid-rename", "a genuinely family-level repo") in shipped code: it identifies nobody, but it is setup text the reader will not have, which the calibration puts at Medium.

Fix direction: `sessions.shortName` already covers the per-clone override, so cut the loop and its comment, reword the help clause, and move the two test fixtures to a neutral repo name with an explicit `sessions.shortName` where the test wants a short one.

---

## 6. The skill steers the install flag at any Node repo, but it always runs npm install

- **Severity:** Medium
- **Effort:** Extra-small
- **Decision:** narrow `SKILL.md` to npm repos and point pnpm and yarn users at the `worktree-created` hook, or have `--install` pick the package manager from the repo's lockfile (Small)
- **Status:** Fixed
- **Resolution:** neither option as written: `--install` now takes the repo's own command (`--install "<cmd>"`, run with `sh -c` in the new worktree), and `SKILL.md` tells the agent to pass the install step the repo documents rather than assuming a package manager.
  A failure prints the command's exit code and the tail of its output, which also covers the `--install` half of [finding 11](#11-a-failing-hooks-stdout-is-dropped).
  The help, `cleanup.md` and `MAINTAINING.md` follow; `worktree-start.test.ts` pins the command, its cwd and the failure tail.
- **Where:** [SKILL.md](../../../skills/spawn/SKILL.md) — "Splitting off a task into a worktree" ("Pass `--install` for a Node repo…"); [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — the `--install` step (`npm install`) and its workspace-package comment; stale copy: `SKILL.md`'s "the install leaves one \[lockfile] untracked", [cleanup.md](../../../skills/spawn/references/cleanup.md) — `package-lock.json` as the only `--install` leftover, [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — "npm install in the new worktree"

`SKILL.md` tells the agent to pass `--install` for any Node repo and justifies it with workspace packages, which is the pnpm and yarn monorepo case; the CLI runs `npm install` regardless, and `usage.ts` and `cleanup.md` both assume npm.
In a pnpm or yarn repo, `npm install` fails on the `workspace:` protocol, so the session starts without dependencies after a warning, or it writes an untracked `package-lock.json` and an npm-shaped `node_modules`, and `reap` later keeps the worktree for the lockfile.
The agent follows the text on every worktree start in such a repo; recoverable, but steering written for an npm-only setup in a skill meant to be generic, the calibration's Medium.

---

## 7. Stop falls back past an ambiguous name and stops by session name

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** give `resolveFolder` a not-found error the caller can tell apart (a `kind` on `SessionsError`) and fall back only on it, or document that `stop` resolves an ambiguous name by session
- **Status:** Fixed
- **Resolution:** settled with finding 1 by [decision 0012](../decisions/0012-stop-and-restart-never-derive-a-session.md): `stopTargets`' fallback is gone, so an ambiguous name is refused with its candidates on every verb.
  A moved folder is still found, since `resolveFolder` matches roster entries by folder and session name whether or not the folder is there.
  Pinned in `primary.test.ts` ("stop refuses a name that matches two folders, listing both, and kills nothing").
- **Where:** [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) — `stopTargets` (the bare `catch (e)`); [folders.ts](../../../skills/spawn/scripts/lib/folders.ts) — `resolveFolder`, which throws one plain `SessionsError` for not-found, ambiguous and unknown-root alike

The fallback exists for a folder moved since its session started, but it also swallows `'notes' names 2 folders — pick one: …` and stops `ps-notes` from the roster or live tmux.
Settled decision 0006 says an ambiguous bare name "is refused, never guessed", and `restart --dir notes` does refuse the same input, so two verbs disagree on identical input, and the one that guesses is the one that kills.
Low because the person usually means the one folder that has a session.
Taken with [finding 1](#1-stop-or-restart-of-a-never-started-folder-acts-on-another-folders-session), which edits the same stop path.

---

## 8. An empty account name falls through to the default account

- **Severity:** Low
- **Effort:** Small
- **Decision:** refuse an empty value for every string flag in `parseArgs`, closing every empty-value fallback at once, or test `o.explicit !== undefined` in `resolveAccount` alone
- **Status:** Fixed
- **Resolution:** [args.ts](../../../skills/spawn/scripts/lib/args.ts) refuses an empty value for every text flag, in both the `--flag value` and `--flag=value` forms, so `--account "$UNSET"` and the four `start --worktree` flags are refused rather than falling back; pinned in `cli.test.ts`.
- **Where:** [accounts.ts](../../../skills/spawn/scripts/lib/accounts.ts) — `resolveAccount` (`if (o.explicit) {`); [args.ts](../../../skills/spawn/scripts/lib/args.ts) — `parseArgs`, which passes `""` through; [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `startWorktree`, where `--base ""`, `--label ""`, `--branch ""` and `--name ""` fall back to their defaults the same way (`--checkout ""` alone is refused)

The function's own comment says a name the map lacks "never falls through to the next source instead: a typo silently launching on the other subscription is the one failure the map exists to rule out".
Writer: `parseArgs`, which takes `""` as the value of `--account` (it does not start with `-`), so `sessions start --dir api --account "$ACCOUNT"` with the variable unset reaches `resolveAccount` as `explicit: ""`.
That is falsy, so the launch quietly takes the remembered, git-config or first-line account — the failure the map exists to prevent.
The sweep found the same falsy fallback on four `start --worktree` flags, where an empty value is quietly replaced by a default; none of those launches on the wrong subscription, so they are lower stakes, but one refusal in `parseArgs` covers them all and is the higher rung.
A case in `cli.test.ts` (or `accounts.test.ts`, for the narrow fix) pins the refusal.

---

## 9. The entry point can cut off piped output on macOS

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — `process.exitCode = await run(process.argv.slice(2));` and let the process end on its own
- **Status:** Fixed
- **Resolution:** [sessions.ts](../../../skills/spawn/scripts/sessions.ts) sets `process.exitCode` and lets the process end once its writes drain; the CLI holds no timers or child handles that would keep it alive.
- **Where:** [sessions.ts](../../../skills/spawn/scripts/sessions.ts) — `process.exit(await run(...))`

Every verb writes through `process.stdout.write`; on macOS, the platform the skill claims, Node writes to a pipe asynchronously and `process.exit` does not wait for pending writes.
An agent reads `sessions` through a pipe, so output past the pipe buffer can lose its tail — `list --json` over a large roster, or `list --available` under deep roots, giving the agent truncated JSON or a table missing its last rows that it reads as complete.

---

## 10. A flag value starting with a dash is refused as missing

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** let a string flag take any next word but `--` or nothing, or keep the refusal and make its message name `--<flag>=<value>`
- **Status:** Fixed
- **Resolution:** the refusal stays, so `--dir --label x` is still caught, and its message in [args.ts](../../../skills/spawn/scripts/lib/args.ts) now names `--<flag>=<value>` for a value that starts with `-`; `cli.test.ts` pins the message and that the `=` form takes such a value.
- **Where:** [args.ts](../../../skills/spawn/scripts/lib/args.ts) — `parseArgs` (`next === undefined || next.startsWith("-")`) and the header's "Every refusal names the fix"; [cli.test.ts](../../../skills/spawn/scripts/test/cli.test.ts) — pins the `--dir <value>` message text

`sessions start --dir api --prompt "- fix the failing test"` is refused with `--prompt needs a value — --prompt <value>`, though a value was given, and the suggested form is the one that just failed, so neither a person nor an agent learns that `--prompt=- fix…` works.
Prompts are where it bites: an agent writing a list-shaped ask, or one quoting a flag.
Accepting any next word drops the useful refusal for `--dir --label x`, which `cli.test.ts` pins; that trade is the fork.

---

## 11. A failing hook's stdout is dropped

- **Severity:** Low
- **Effort:** Small
- **Decision:** print the failing child's stdout tail beside its stderr at each site, or add one shared helper that prints a failing child's output tail and use it for the hook and `--install` alike
- **Status:** Fixed
- **Resolution:** `outputTail` in [exec.ts](../../../skills/spawn/scripts/lib/exec.ts) gives the last five lines of a failed child's stdout then stderr, and both the hook warning in `hook.ts` and the `--install` warning in `worktree.ts` print it; the hook test's fake now reports on stdout.
  The `--install` half had already gained a tail in Wave 3, which ran the two streams together without a line break.
- **Where:** [hook.ts](../../../skills/spawn/scripts/lib/hook.ts) — `runWorktreeCreated` (reads only `r.stderr` on failure) and its header ("the warning says what failed"); [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `startWorktree`'s `--install` step ("npm install failed", with neither stream)

The hook's stdout is captured and discarded, and a failure shows only the last five lines of stderr.
Writer: the person's own shell hook, which most often reports with `echo` to stdout, so a failing hook says `failed (exit 1)` with no reason and the person reruns it by hand to find one.
The sweep found `--install`'s failure drops both of `npm install`'s streams, so the same reason goes missing there.

---

## 12. Include approval replaces a symlinked claude.json with a plain file

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** resolve the path with `fs.realpathSync` before the temp-and-rename at all three sites, or fix `roots` and the roster only and reject the `.claude.json` half — that half buys nothing if Claude Code's own writes already replace a link
- **Status:** Fixed
- **Resolution:** [write-file.ts](../../../skills/spawn/scripts/lib/write-file.ts) resolves a symlink before its temp-and-rename, and the roots file, the roster files and `.claude.json` all write through it; `write-file.test.ts` pins that a linked file stays linked.
- **Where:** [claude-code.ts](../../../skills/spawn/scripts/lib/harness/claude-code.ts) — `approveIncludes` (the temp file and `renameSync`); [roots.ts](../../../skills/spawn/scripts/lib/roots.ts) — `writeRoots`; [roster.ts](../../../skills/spawn/scripts/lib/roster.ts) — `writeJsonl` (the roster and `names.jsonl`)

`approveIncludes` writes `<file>.<pid>.<ts>` beside the path it was given and renames it over that path, so if `.claude.json` is a symlink the rename replaces the link with a regular file.
Writer: an installer who keeps `~/.claude.json`, or a mapped account's, as a symlink into a dotfiles or sync folder; the first worktree start silently detaches it.
Whether this matters for `.claude.json` turns on what Claude Code does to the same file on its own writes, which the review could not check.
The sweep found the same temp-and-rename over `~/.config/sessions/roots` and the roster files, which are this tool's own and commonly symlinked from dotfiles; there the question does not arise, and the first `roots add` or roster rewrite detaches the link.

---

## 13. The help's STATE legend omits held

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — add a `held` line to the `STATE` legend in `usage.ts`
- **Status:** Fixed
- **Resolution:** [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) gains a `held` line in the `STATE` legend, worded from `SKILL.md`'s "Reading `list`".
- **Where:** [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — LISTING, the `STATE` legend (`up`, `pane`, `down`)

`SKILL.md` calls `sessions help` the source of truth for every column, and `list` emits a fourth `STATE`, `held` (`primary.ts` and `list.ts`), that the help never mentions; `SKILL.md`'s own "Reading `list`" explains it, so the gap is in the help alone.

---

## 14. The dry-run flag is claimed for every verb that writes, but setup and roots lack it

- **Severity:** Low
- **Effort:** Small
- **Decision:** reword both claims to name the session verbs, or add `-n` to `setup --root/--link` and `roots add|remove` so the claims become true — `setup --link` replaces a file on `PATH`, where a preview would pay
- **Status:** Fixed
- **Resolution:** `setup` and `roots add|remove` take `-n`/`--dry-run` ([cli.ts](../../../skills/spawn/scripts/lib/cli.ts), [setup.ts](../../../skills/spawn/scripts/lib/setup.ts), [roots.ts](../../../skills/spawn/scripts/lib/roots.ts)): each checks as it would and prints `would add`, `would link` and the like, writing nothing, so the help's claim is now true; `usage.ts` shows the flag on both.
  Pinned in `setup.test.ts` and `folders.test.ts`.
  Ran along: `setup --link` repointing a dangling link used `fs.rmSync`, which leaves the link in place on some Node 24 builds and then failed with EEXIST; it now uses `fs.unlinkSync`.
- **Where:** [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — the `-n, --dry-run` paragraph ("on every verb that writes"); [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "`-n` on everything that writes"

`setup --root/--link` and `roots add|remove` write the roots file and a symlink, and neither takes `-n` (`cli.ts`, `SPECS`), so an agent that trusts the help and adds `-n` to preview a setup gets an unknown-option refusal.
`SKILL.md`'s own guard ("any `-n` dry run is always fine") stays correct; only the two descriptive claims overstate.

---

## 15. A first run on too old a Node fails with a loader error the skill does not explain

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** have first-run step 1 run the launcher by path (`bash <folder>/scripts/sessions setup`), which prints the floor message itself, or add a line to `SKILL.md`'s first run saying an unknown-extension or TypeScript error from `node` means Node is below the floor
- **Status:** Fixed
- **Resolution:** the agent's pre-link form is now the launcher by path, `bash <folder>/scripts/sessions <verb>`, for every call, not only first-run step 1, so the Node floor check always runs; [SKILL.md](../../../skills/spawn/SKILL.md), [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) and [decision 0001](../decisions/0001-node-for-the-agent-a-linked-launcher-for-people.md) say so.
  The `SKILL.md` line explaining a loader error was dropped as moot: no path the agent takes reaches one.
- **Where:** [SKILL.md](../../../skills/spawn/SKILL.md) — "First run" (the intro, step 1, and its "Done when you know … Node 22.18 or later", which implies `setup` can report a too-old Node); reference: [sessions](../../../skills/spawn/scripts/sessions) — the floor check only the launcher runs

`MAINTAINING.md` says the launcher checks the floor because "an older Node fails on the TypeScript before the CLI could say why", but the first run, by decision 0001, goes through `node <folder>/scripts/sessions.ts` and skips the launcher.
So on a first install — the case where Node is most likely too old — step 1 never reaches setup's `missing` Node line; it gets a raw loader error that the skill text does not explain, and the agent guesses.
Both fixes keep decision 0001's `node` form for later verbs; the launcher route is detected rather than documented, the higher rung.

---

## 16. The README makes a Windows claim, against decision 0011

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — replace "Windows is not supported" with wording that makes no Windows claim, as `SKILL.md` and `MAINTAINING.md` do
- **Status:** Rejected
- **Resolution:** the README's wording is the intended stance: Linux and Windows are both untried and unsupported until support is deliberately taken on, so "Windows is not supported" is accurate rather than a claim to remove.
  [Finding 18](#18-decision-0011s-platform-stance-is-not-the-one-intended) then brought the decision and the other docs into line, and the README's Linux half with them.
- **Where:** [README.md](../../../skills/spawn/README.md) — "What it needs" ("Linux is untried and probably close; Windows is not supported.")

Decision 0011 settles that the skill makes no Windows claim, and `SKILL.md` and `MAINTAINING.md` follow it; the README, the page an adopter reads to decide, states one outright.

---

## 17. format:md hands remark tracked files deleted from the working tree

- **Severity:** Low
- **Effort:** Small
- **Decision:** keep the inline `$(git ls-files …)` and filter out `git ls-files -d` (and patch `check-doc-links.ts` separately), or move the listing into a small `bin/` helper that lists with `-z`, drops missing paths, and feeds textlint, remark and `lint:doc-links`
- **Status:** Fixed
- **Resolution:** the cause was this branch's own change: the plan commit had moved `format:md`, ESLint and `lint:links` onto lists read from git, so a folder that ignores itself would be skipped.
  Those are back to `main`'s globs with named ignores instead, and [check-doc-links.ts](../../../bin/check-doc-links.ts) walks the tree rather than listing tracked files, so no markdown tool asks git what exists.
  A committed-ignored `tmp/` is now the home for local scratch and private data, skipped by every tool beside `.branch-review/`; `.ai/workflow.md` says so.
  Checked by deleting a tracked README without staging it: `format` and `lint:doc-links` both pass.
- **Where:** [package.json](../../../package.json) — `scripts.format:md` (the textlint and remark halves); [check-doc-links.ts](../../../bin/check-doc-links.ts) — `humanDocs`, which lists cached `*.md` and reads each, so a deleted-unstaged human doc throws ENOENT in `lint:doc-links`

`git ls-files -co` lists index entries whose files were deleted but not yet staged, and the list goes to remark as explicit paths; `unified-engine` marks a missing explicit file fatal ("No such file or folder"), and `--silently-ignore` covers only ignored files, so `npm run format`, and with it `validate`, fails.
The case that reaches it is closing out a plan: the plan folder is removed and the gate run before the deletion is staged.
The failure is loud and clears once the deletion is staged, so this is a papercut.
The same `$(…)` expansion word-splits on spaces; no tracked path has one today.

---

## 18. Decision 0011's platform stance is not the one intended

- **Severity:** Low
- **Effort:** Small
- **Decision:** reword decision 0011, `SKILL.md` and `MAINTAINING.md` to say Linux and Windows are both unsupported until support is taken on, or keep "untried" for Linux and add the Windows line alone
- **Status:** Fixed
- **Resolution:** [decision 0011](../decisions/0011-macos-only-for-now.md), [SKILL.md](../../../skills/spawn/SKILL.md), [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) and the [README](../../../skills/spawn/README.md) now say macOS is supported and Linux and Windows are not, until support is taken on; 0011 records the revision.
  The "untried, likely close" framing was the review session's, never a choice the user made.
- **Where:** [0011](../decisions/0011-macos-only-for-now.md) — "Linux is untried rather than unsupported, and makes no Windows claim"; [SKILL.md](../../../skills/spawn/SKILL.md) — "make no Windows claim"; [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "Platforms"

Raised at burn-down, when [finding 16](#16-the-readme-makes-a-windows-claim-against-decision-0011) was rejected: the intended stance is that Linux and Windows are both untried and unsupported until support is deliberately taken on, which the README already says of Windows.
The decision and the two agent-facing docs still say otherwise, so an agent on Linux is told the skill is "likely close" while the README tells an adopter what it does about Windows.

---

## 19. Restart of a folder that is gone relaunches the session in the home directory

- **Severity:** Medium
- **Effort:** Small
- **Decision:** None needed — in `planRestart`, refuse a target whose folder is gone, before anything is killed and whatever `--force` says, as `planRestartWorktrees` does
- **Status:** Fixed
- **Resolution:** `planRestart` in [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) refuses a target whose folder is gone before it resolves an account or checks the session, whatever `--force` says, and the rest of a pass still restarts.
  Pinned in [primary.test.ts](../../../skills/spawn/scripts/test/primary.test.ts) ("refuses a folder that is gone, by name, path or --all").
- **Where:** [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) — `planRestart`, reached through `restartTargets` (`--dir`) and `runningTargets` (`--all`)

`resolveFolder` finds a roster entry by name whether or not its folder is still there, which is what lets `stop` reach it, and leaves the check to "a verb that launches".
`startTargets` and a roster resume make that check; `planRestart` does not.
Writer: the person, who moves or deletes a project folder while its session runs, then rolls every session onto a new build with `restart --all`.
The session is killed, and `tmux new-session -c <missing folder>` exits 0 and starts the process in the home directory, so a fresh session comes up there under the project's name and the pass prints `restarted`.
Reproduced against a fake tmux (killed, relaunched on a missing folder, exit 0), and the fallback to the home directory on a real one.
The source tool refused a named restart here, since its name no longer resolved; its `restart --all` had the same hole.

Pin both forms in `primary.test.ts`: a rostered live session whose folder is removed, `restart --dir` and `restart --all`, no kill, a `SKIP` naming the folder, and exit 1.

---

## 20. Stop by path cannot take a deleted folder off the roster

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — in `byPath`, return the roster entry for the path when there is one, before the checks that the folder exists and can hold a session
- **Status:** Fixed
- **Resolution:** `byPath` in [folders.ts](../../../skills/spawn/scripts/lib/folders.ts) returns the roster entry for a path before asking whether the folder is there; a start by that path is still refused, by `startTargets`.
  Pinned in [primary.test.ts](../../../skills/spawn/scripts/test/primary.test.ts) ("a rostered folder that is gone, named by path").
- **Where:** [folders.ts](../../../skills/spawn/scripts/lib/folders.ts) — `byPath`; [primary.ts](../../../skills/spawn/scripts/lib/primary.ts) — `planStart`'s stale-entry refusal, which prints the command that fails

[Decision 0012](../decisions/0012-stop-and-restart-never-derive-a-session.md) says a deleted folder is still found, because the lookup matches roster entries whether or not the folder is there.
That holds for a name; a path goes through `byPath`, which throws `no folder at …` first.
`SKILL.md` tells the agent to name a folder by its path, and when the bare name is ambiguous the tool's own hint is a path: `resume --all` prints "`sessions stop --dir ~/code/org/web` takes it off the roster", and that command is refused.
The entry then stays, and every `resume --all` skips it again; a session still running there can only be stopped by its `ps-` name or `--all`.

`startTargets` already refuses a folder that is gone, so a start by path stays refused, with the better message.
Once `restart` can reach such an entry by path, it depends on [finding 19](#19-restart-of-a-folder-that-is-gone-relaunches-the-session-in-the-home-directory)'s check, so land the two together.

---

## 21. The launcher refuses to run inside a repo that pins an older Node

- **Severity:** Medium
- **Effort:** Small
- **Decision:** when the `node` the current folder resolves to is below the floor, have the launcher try the one its own folder resolves to and run that from the caller's folder, or keep the refusal and have it say the version may come from the folder's own pin
- **Status:** Fixed
- **Resolution:** the refusal stays, with no fallback to another Node: a project that far behind should update.
  The message in [sessions](../../../skills/spawn/scripts/sessions) now says what it needs and that the version may come from the current folder's own pin, which is then the one to update.
- **Where:** [sessions](../../../skills/spawn/scripts/sessions) — the floor check on `node --version`

With a version manager that switches on the working directory (asdf, mise, nodenv), `node` is whatever the current repo pins.
In a repo pinned to 22.14, every verb is refused with "install Node 22.18 or later", on a machine that has a newer Node installed and selected everywhere else.
The source ran under `tsx`, which works on that Node, so this arrived with the move to type stripping.
The people who hit it are those working in an older project, an agent in that project's own session included; it fails loudly and running from another folder works, but the message sends them to install what they already have.

The fallback has to keep the caller's working directory, since `--dir`, `--path` and `--brief` resolve against it: resolve the binary from the launcher's folder (`node -p process.execPath` there), then `exec` it where the caller stood.
A pin on a version that is not installed makes the shim itself fail, so treat that as too old rather than letting `set -e` end the launcher without a word.

---

## 22. A worktree start did not create never gets the worktree-created hook

- **Severity:** Low
- **Effort:** Small
- **Decision:** run the hook once for any worktree that has not had it, recording that in the worktree's own git dir beside `sessions-account`, or keep it to creation and have the help and `SKILL.md` say what that leaves out
- **Status:** Fixed
- **Resolution:** the hook runs once per worktree, whoever made it: [hook.ts](../../../skills/spawn/scripts/lib/hook.ts) marks the worktree's git dir after a run, a failed one included, and [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) calls it on `resume` and, before the kill, on `restart`.
  A dry run says when it would run; the help, `README.md`, `MAINTAINING.md` and [decision 0010](../decisions/0010-a-worktree-created-hook.md) say once per worktree.
  Pinned in [worktree-start.test.ts](../../../skills/spawn/scripts/test/worktree-start.test.ts) ("runs once in a worktree start did not create").
- **Where:** [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `runWorktreeCreated`'s one call, in `startWorktree`, against `prepareWorktree`'s three; [0010](../decisions/0010-a-worktree-created-hook.md); [LOG.md](../LOG.md) — "files it lays down persist in the worktree, so creation is enough"

The source ran its bootstrap before every worktree launch: start, resume and restart.
The log's reason for dropping the last two holds only for a worktree `start` made.
`resume` also takes hand-made and desktop-made worktrees, and `SKILL.md` tells the person to recreate a deleted worktree by hand and then `restart`; both launch without the local config the hook exists to lay down, and nothing says so.

Running it on every launch again is not the fix: a hook that copies an `.env` would overwrite the session's edits each time.
A marker in the git dir is untracked, goes with the worktree, and is absent from a recreated one, which is the behaviour wanted.

---

## 23. Reattach may no longer earn its place

- **Severity:** Low
- **Effort:** Small
- **Decision:** cut `--reattach` and leave the detached-HEAD refusal naming the `git checkout <branch>` that clears it, or keep it and restore the step its instructions lost
- **Status:** Fixed
- **Resolution:** kept, since working the case out again from scratch would cost more than the flag does.
  Its instructions moved out of `SKILL.md` into [reattach.md](../../../skills/spawn/references/reattach.md), with the archive step restored, the by-hand checkout, and when to prefer it; `SKILL.md` keeps one line saying when to read it, and [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) says why the flag stays.
  Fact 8 was not rechecked.
- **Where:** [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `planResume`'s detached handling; [cli.ts](../../../skills/spawn/scripts/lib/cli.ts) — the flag and its refusals; [usage.ts](../../../skills/spawn/scripts/lib/usage.ts); [SKILL.md](../../../skills/spawn/SKILL.md) — "After a reboot, a cleared pane, or a CLI update"; [environment-facts.md](../../../skills/spawn/references/environment-facts.md) — fact 8

`--reattach` is for a worktree a cleared desktop pane left detached.
The author no longer works that way and does not recall using it, and about six months of session transcripts on the machine checked show no run of it.
Fact 8, the behaviour it rests on, is not among the facts rechecked during the trials.
It is the only git write `resume` makes, so it costs a flag, its refusals and a paragraph of skill text on every install for a case that one `git checkout` clears.

If it stays, `SKILL.md` lost a step in the port: the source had the person archive the pane's leftover entry before resuming, and the port goes straight from the pane's exit to the resume.
If it goes, keep `list`'s `(detached -> <branch>)` form, which is what tells the person which branch to check out.
