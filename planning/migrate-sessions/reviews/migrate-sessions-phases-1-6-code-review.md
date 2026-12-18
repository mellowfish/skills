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

Nothing here is High.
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

**The merge bar: everything through Wave 3 lands before this merges.**
Waves 1 and 2 are the guards on the verbs that kill and delete, and Wave 3 is what the public repo would otherwise ship tuned to one person's setup; neither is recalled from an installed copy once it lands.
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

### Post-merge cleanup

#### Wave 4 — settled fixes

No decisions in this wave.

- [9](#9-the-entry-point-can-cut-off-piped-output-on-macos) — set `process.exitCode` instead of calling `process.exit`.
- [13](#13-the-helps-state-legend-omits-held) — add `held` to the help's `STATE` legend.
- [16](#16-the-readme-makes-a-windows-claim-against-decision-0011) — drop the README's Windows claim.

**Then edit:** any order; no two share a file.

#### Wave 5 — small forks

Findings [8](#8-an-empty-account-name-falls-through-to-the-default-account), [10](#10-a-flag-value-starting-with-a-dash-is-refused-as-missing), [11](#11-a-failing-hooks-stdout-is-dropped), [12](#12-include-approval-replaces-a-symlinked-claudejson-with-a-plain-file), [14](#14-the-dry-run-flag-is-claimed-for-every-verb-that-writes-but-setup-and-roots-lack-it), [15](#15-a-first-run-on-too-old-a-node-fails-with-a-loader-error-the-skill-does-not-explain), [17](#17-formatmd-hands-remark-tracked-files-deleted-from-the-working-tree).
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

**Then edit:** `args.ts` for 8 and 10 together; `usage.ts` for 14 sits beside Wave 4's 13; the rest in any order.

---

## Plan questions

Questions the review raised but could not settle — a settled decision a reviewer thinks is wrong, a rule the plan leaves unstated, a doomed surface the branch builds on.
Each sits in a wave's Decide half beside the findings it bears on, or in its own wave when it bears on none.

### Q1. Does the calibration cover what spawn can destroy

- **Status:** Open
- **Bears on:** [finding 1](#1-stop-or-restart-of-a-never-started-folder-acts-on-another-folders-session), [finding 2](#2-reap-of-a-worktree-with-a-live-session-skips-the-occupancy-check), [finding 3](#3-reap-deletes-a-branch-on-a-stale-upstream-and-reports-the-remote-still-holds-it)

The filed calibration was written around `branch-review`.
Its script failure model ("a script that throws leaves its scratch run directory behind and is rerun") fits a run-directory script, but `spawn` writes durable user state (roster, roots, account map, a symlink on `PATH`), kills live tmux sessions, and `reap` removes worktrees and branches.
Its Irreversible surfaces section names rebase, amend, stash and findings files, not a killed session, a lost roster entry, a branch deleted while its only copy is a stale tracking ref, or a `setup --link` replacing a file on `PATH`.
This review rated findings 1 to 3 Medium for want of a line saying otherwise; if those are High here, the calibration should say so, and those three rise with it.

### Q2. Does let-it-throw hold for spawn's multi-target passes

- **Status:** Open
- **Bears on:** `resume --all`, `restart --all` and `reap` over several targets, and every roster rewrite

The calibration puts infrastructure failures inside scripts out of scope on the grounds that the run is rerun.
For this CLI a throw midway through a multi-target pass, or during a roster rewrite, could leave part of the set killed and not relaunched.
Whether the rule applies unchanged to `skills/spawn/`, or the calibration carves this out under its hand-repair line, decides whether any partial-pass handling is in scope.

### Q3. Should reap count ignored files as work

- **Status:** Open
- **Bears on:** `reap`'s worktree removal (`skills/spawn/scripts/lib/reap.ts`, `removeWorktree` and `pruneResidue`)

`git worktree remove` deletes ignored files, and `pruneResidue` clears what is left; the settled reap rule covers untracked files only.
A `.env` or local config the `worktree-created` hook laid down and the session then edited by hand is ignored, so `reap` deletes the edits without a word.
If that should keep the worktree, or at least be named in the dry run, it is new behaviour for the plan to settle; if not, `cleanup.md` could say so.

### Q4. Are web-app and the General (CLI) names real

- **Status:** Open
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
- **Status:** Open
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
- **Status:** Open
- **Where:** [reap.ts](../../../skills/spawn/scripts/lib/reap.ts) — `reapWorktrees`, the `if (t.sess)` branch, against the no-session branch's `occupantAt` check below it; both `--label` with a live session and `--path` (through `wtSessionAt`) reach it; the promise the fix makes true, unchanged by it: `reap.ts`'s header ("will not … pull a worktree out from under a session it does not own") and [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — the reap help ("refused, never killed")

The no-session branch refuses a worktree another session occupies, ours or a stranger's, even with `--force`, because "removing the directory from under it would strand it"; the help promises the same ("A worktree a claude this tool did not start is running in (a Desktop pane) is refused, never killed").
The with-session branch runs `killGate`, which checks only the `wts-` pane, kills the session and removes the worktree.
Writer: the harness registry, which records a Desktop pane opened on the worktree, or a `ps-` primary that entered it, with that worktree as its cwd.
`reap --label x` with `wts-x` idle and a Desktop pane open in the same worktree removes the directory and, if merged, the branch, leaving the pane in a directory that no longer exists; getting it back is a hand-run `git worktree add` on the branch.

`occupantAt` takes no pid to exclude, and `agentPaneAt` would return the `wts-` pane itself, so the check needs an except-this-session parameter rather than a bare call.
Pin it in `reap.test.ts` beside the existing occupant cases: a `wts-x` session plus a Desktop agent in the same cwd, `reap --label x --force`, and no kills and no git writes.

---

## 3. Reap deletes a branch on a stale upstream and reports the remote still holds it

- **Severity:** Medium
- **Effort:** Small
- **Decision:** refresh the upstream before `git branch -d` and treat a vanished remote branch as no upstream, or skip `-d` for a branch with an upstream and judge it through `onDefault` and `mergedPrVerdict` alone
- **Status:** Open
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
- **Status:** Open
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
- **Status:** Open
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
- **Status:** Open
- **Where:** [SKILL.md](../../../skills/spawn/SKILL.md) — "Splitting off a task into a worktree" ("Pass `--install` for a Node repo…"); [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — the `--install` step (`npm install`) and its workspace-package comment; stale copy: `SKILL.md`'s "the install leaves one \[lockfile] untracked", [cleanup.md](../../../skills/spawn/references/cleanup.md) — `package-lock.json` as the only `--install` leftover, [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — "npm install in the new worktree"

`SKILL.md` tells the agent to pass `--install` for any Node repo and justifies it with workspace packages, which is the pnpm and yarn monorepo case; the CLI runs `npm install` regardless, and `usage.ts` and `cleanup.md` both assume npm.
In a pnpm or yarn repo, `npm install` fails on the `workspace:` protocol, so the session starts without dependencies after a warning, or it writes an untracked `package-lock.json` and an npm-shaped `node_modules`, and `reap` later keeps the worktree for the lockfile.
The agent follows the text on every worktree start in such a repo; recoverable, but steering written for an npm-only setup in a skill meant to be generic, the calibration's Medium.

---

## 7. Stop falls back past an ambiguous name and stops by session name

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** give `resolveFolder` a not-found error the caller can tell apart (a `kind` on `SessionsError`) and fall back only on it, or document that `stop` resolves an ambiguous name by session
- **Status:** Open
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
- **Status:** Open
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
- **Status:** Open
- **Where:** [sessions.ts](../../../skills/spawn/scripts/sessions.ts) — `process.exit(await run(...))`

Every verb writes through `process.stdout.write`; on macOS, the platform the skill claims, Node writes to a pipe asynchronously and `process.exit` does not wait for pending writes.
An agent reads `sessions` through a pipe, so output past the pipe buffer can lose its tail — `list --json` over a large roster, or `list --available` under deep roots, giving the agent truncated JSON or a table missing its last rows that it reads as complete.

---

## 10. A flag value starting with a dash is refused as missing

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** let a string flag take any next word but `--` or nothing, or keep the refusal and make its message name `--<flag>=<value>`
- **Status:** Open
- **Where:** [args.ts](../../../skills/spawn/scripts/lib/args.ts) — `parseArgs` (`next === undefined || next.startsWith("-")`) and the header's "Every refusal names the fix"; [cli.test.ts](../../../skills/spawn/scripts/test/cli.test.ts) — pins the `--dir <value>` message text

`sessions start --dir api --prompt "- fix the failing test"` is refused with `--prompt needs a value — --prompt <value>`, though a value was given, and the suggested form is the one that just failed, so neither a person nor an agent learns that `--prompt=- fix…` works.
Prompts are where it bites: an agent writing a list-shaped ask, or one quoting a flag.
Accepting any next word drops the useful refusal for `--dir --label x`, which `cli.test.ts` pins; that trade is the fork.

---

## 11. A failing hook's stdout is dropped

- **Severity:** Low
- **Effort:** Small
- **Decision:** print the failing child's stdout tail beside its stderr at each site, or add one shared helper that prints a failing child's output tail and use it for the hook and `--install` alike
- **Status:** Open
- **Where:** [hook.ts](../../../skills/spawn/scripts/lib/hook.ts) — `runWorktreeCreated` (reads only `r.stderr` on failure) and its header ("the warning says what failed"); [worktree.ts](../../../skills/spawn/scripts/lib/worktree.ts) — `startWorktree`'s `--install` step ("npm install failed", with neither stream)

The hook's stdout is captured and discarded, and a failure shows only the last five lines of stderr.
Writer: the person's own shell hook, which most often reports with `echo` to stdout, so a failing hook says `failed (exit 1)` with no reason and the person reruns it by hand to find one.
The sweep found `--install`'s failure drops both of `npm install`'s streams, so the same reason goes missing there.

---

## 12. Include approval replaces a symlinked claude.json with a plain file

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** resolve the path with `fs.realpathSync` before the temp-and-rename at all three sites, or fix `roots` and the roster only and reject the `.claude.json` half — that half buys nothing if Claude Code's own writes already replace a link
- **Status:** Open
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
- **Status:** Open
- **Where:** [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — LISTING, the `STATE` legend (`up`, `pane`, `down`)

`SKILL.md` calls `sessions help` the source of truth for every column, and `list` emits a fourth `STATE`, `held` (`primary.ts` and `list.ts`), that the help never mentions; `SKILL.md`'s own "Reading `list`" explains it, so the gap is in the help alone.

---

## 14. The dry-run flag is claimed for every verb that writes, but setup and roots lack it

- **Severity:** Low
- **Effort:** Small
- **Decision:** reword both claims to name the session verbs, or add `-n` to `setup --root/--link` and `roots add|remove` so the claims become true — `setup --link` replaces a file on `PATH`, where a preview would pay
- **Status:** Open
- **Where:** [usage.ts](../../../skills/spawn/scripts/lib/usage.ts) — the `-n, --dry-run` paragraph ("on every verb that writes"); [MAINTAINING.md](../../../skills/spawn/MAINTAINING.md) — "`-n` on everything that writes"

`setup --root/--link` and `roots add|remove` write the roots file and a symlink, and neither takes `-n` (`cli.ts`, `SPECS`), so an agent that trusts the help and adds `-n` to preview a setup gets an unknown-option refusal.
`SKILL.md`'s own guard ("any `-n` dry run is always fine") stays correct; only the two descriptive claims overstate.

---

## 15. A first run on too old a Node fails with a loader error the skill does not explain

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** have first-run step 1 run the launcher by path (`bash <folder>/scripts/sessions setup`), which prints the floor message itself, or add a line to `SKILL.md`'s first run saying an unknown-extension or TypeScript error from `node` means Node is below the floor
- **Status:** Open
- **Where:** [SKILL.md](../../../skills/spawn/SKILL.md) — "First run" (the intro, step 1, and its "Done when you know … Node 22.18 or later", which implies `setup` can report a too-old Node); reference: [sessions](../../../skills/spawn/scripts/sessions) — the floor check only the launcher runs

`MAINTAINING.md` says the launcher checks the floor because "an older Node fails on the TypeScript before the CLI could say why", but the first run, by decision 0001, goes through `node <folder>/scripts/sessions.ts` and skips the launcher.
So on a first install — the case where Node is most likely too old — step 1 never reaches setup's `missing` Node line; it gets a raw loader error that the skill text does not explain, and the agent guesses.
Both fixes keep decision 0001's `node` form for later verbs; the launcher route is detected rather than documented, the higher rung.

---

## 16. The README makes a Windows claim, against decision 0011

- **Severity:** Low
- **Effort:** Extra-small
- **Decision:** None needed — replace "Windows is not supported" with wording that makes no Windows claim, as `SKILL.md` and `MAINTAINING.md` do
- **Status:** Open
- **Where:** [README.md](../../../skills/spawn/README.md) — "What it needs" ("Linux is untried and probably close; Windows is not supported.")

Decision 0011 settles that the skill makes no Windows claim, and `SKILL.md` and `MAINTAINING.md` follow it; the README, the page an adopter reads to decide, states one outright.

---

## 17. format:md hands remark tracked files deleted from the working tree

- **Severity:** Low
- **Effort:** Small
- **Decision:** keep the inline `$(git ls-files …)` and filter out `git ls-files -d` (and patch `check-doc-links.ts` separately), or move the listing into a small `bin/` helper that lists with `-z`, drops missing paths, and feeds textlint, remark and `lint:doc-links`
- **Status:** Open
- **Where:** [package.json](../../../package.json) — `scripts.format:md` (the textlint and remark halves); [check-doc-links.ts](../../../bin/check-doc-links.ts) — `humanDocs`, which lists cached `*.md` and reads each, so a deleted-unstaged human doc throws ENOENT in `lint:doc-links`

`git ls-files -co` lists index entries whose files were deleted but not yet staged, and the list goes to remark as explicit paths; `unified-engine` marks a missing explicit file fatal ("No such file or folder"), and `--silently-ignore` covers only ignored files, so `npm run format`, and with it `validate`, fails.
The case that reaches it is closing out a plan: the plan folder is removed and the gate run before the deletion is staged.
The failure is loud and clears once the deletion is staged, so this is a papercut.
The same `$(…)` expansion word-splits on spaces; no tracked path has one today.
