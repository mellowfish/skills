# Trials

Run the skill the way a stranger would, per `.ai/workflow.md`.

## What gets built

Fixes for whatever the trials find.

## How

- A fresh agent given only `skills/spawn/` and a scratch home, in two scratch repos — one empty, one with existing content — scripting the person's answers and reporting every place it had to guess: first-run setup with and without roots, a worktree split off with a brief, a reboot recovery, and a cleanup of an archived session.
- The environment facts rechecked against the current Claude Code build, each one either confirmed or updated with the build it was checked on.
- The `Bash(sessions:*)` allow rule checked against current Claude Code (0001).
- `setup --link` from a marketplace install links the marketplace clone's launcher, and the link still runs after the plugin updates.

## Done when

What the trials find is edge cases, not gaps in the flow.

## Round 1 (2026-12-18)

Two stranger runs, each given only an installed copy of `skills/spawn/` in a scratch `HOME` with its own tmux server and a stand-in `claude` that registers itself, writes a transcript with a Remote Control connect record and idles.
World A answered no roots; world B took roots (`code` at depth 2, `notes` with a label) and a `worktree-created` hook.
Each covered setup, primary starts, a worktree split off with a brief, a reboot, `restart --all`, an archive from the phone and its cleanup.

### Needs a call

1. **A reboot loses a worktree whose repo is on neither the roster nor under a root.**
   `resume --all` and `list` find worktrees only through those two, so a split-off task in a repo with no primary session cannot be recovered, which is the phone case the skill leads with.
   Found in the smoke run and again in world A.
   - **Call:** a worktree start puts its repo on the roster as an entry with no primary session; `resume --all` and `list` then find its worktrees, and no primary is started for it.
2. **`reap` keeps every worktree started the way the skill says to.**
   The brief `--brief` copies in and the lockfile `--install` writes count as untracked work, so `reap` keeps the worktree, and cleanup.md's "nothing to keep, reap it" cannot finish without deleting files by hand.
   Both worlds hit it; in a repo that gitignores `.claude/` only the lockfile remains.
   - **Call:** `reap` ignores the copied brief; anything else untracked, the lockfile included, still keeps the worktree, and cleanup.md says what may be deleted first.
3. **Scoping both folders leaves both named `Web` in Remote Control.**
   Only the tmux names change (`ps-code-acme-web`, `ps-code-web`), so the phone cannot tell them apart.
   - **Call:** a scoped session's display name carries its scope in front (`Acme: Web`, `Code: Web`); a name set in the app or by `rename` still wins.

### Bugs

4. **`code:web` is refused as ambiguous under a depth-2 root**, and the refusal offers `code:web` as one of the choices.
   An exact path under the root should win over a name match.
5. **`resume` prints `started` for primaries**, then totals them as resumed.

### Text

6. **SKILL.md says `rename` sets a name that survives launches; `sessions help` says the Remote Control name is not touched.**
   The tool does the latter.
7. **First run step 2 says to offer `~/bin` or `~/.local/bin` "whichever the report shows"**, but the report names only the first folder on `PATH`.
8. **`ps-<its root>-<name>`** in the clash rule reads as `ps-code-web`; under a depth-2 root it came out `ps-code-acme-web`.
9. **No brief location is recommended**: the example path dirties the main checkout, and a relative `--brief` path's base is unstated.
10. **cleanup.md assumes `gh` works**, and has no disposition for "pushed, no PR, done with it"; a branch taken with `--checkout` has no upstream, so `reap` keeps it without `gh`.
11. **The main checkout is left with an untracked `.claude/`** after every worktree, unmentioned.
12. **`setup`'s roots line omits depth and label**, so it cannot confirm a `roots add`.
13. **`list` counts a repo that only holds a worktree as a primary folder** ("2 of 3 primary folders").

### What was done

- 1–3 as called: worktree-only roster lines (written on a worktree start or when a running `wts-` session is first seen, kept by `stop` while worktrees remain, dropped by `reap` with the last), `reap` ignoring the brief, and scoped display names, with a labelled root's name left out of the scope.
- 4 and 5 fixed: an exact path under a root wins, and a primary resume reports `resumed`.
- 6–11 in SKILL.md, cleanup.md and the help; the brief example is a scratch file outside the repo.
- 12: `setup`'s roots line shows depth and label.
- 13: `list` leaves a repo kept only for its worktrees out of the primary count.

## Round 2 (2026-12-18)

The same two shapes, on fresh worlds, after round 1's fixes.
World C (no roots) split two tasks off into worktrees in repos with no primary, rebooted, and got both back with `resume --all`; world D (roots) ran the scoped clash, `--checkout`, a reboot, a reap and a rename.
Neither hit a blocked flow, and neither needed the CLI's source or `MAINTAINING.md`.

What they found, and what was done:

- **`list` showed a repo kept for its worktrees as a primary that was `down`.**
  The row now carries `no primary session — listed for its worktrees` and is left out of the primary count.
- **`reap -n` did not say what kept a worktree.**
  It now names the first three paths.
- **"Once started it is found by name" stopped holding after `stop`.**
  SKILL.md and the refusal now say "until it is stopped".
- **cleanup.md named only the lockfile as a leftover**; it now names hook-laid files such as an unignored `.env`, how to tell a repo commits no lockfile, and that `reap -n` names the paths.
  SKILL.md's `--install` line says the lockfile it may leave counts as work.
- **The `--checkout` example used a relative brief in the repo**; it is a scratch file now.

Left as they are:

- **On a Node repo with no committed lockfile, every `--install` worktree needs the lockfile deleted before `reap`.**
  This is call 2 as made; repos that commit a lockfile are untouched by it.
- **Nothing in the CLI sets or shows the name Remote Control lists**, so "make my phone say Cooking" is the person's to do in the app; the skill says so.
- **`list` shows neither the tmux name nor the shown name.**
- **A `--checkout` of a local branch has no upstream**, so `reap` keeps it without `gh`; cleanup.md covers the disposition.

### Environment facts, on 2.1.352

- Facts 1 and 2 hold on live 2.1.348 sessions: `pane_pid` runs `claude` with no wrapper, `pane_current_command` is the version, and `remain-on-exit` is off.
- Fact 9 holds through 2.1.351: 63 archive records in the last month read `… ended or archived from another device or app (code 4090)` with subtype `informational`, and the `bridge_status` and `bridge-session` records are unchanged.
- Fact 11 holds on 2.1.352: `cleanupStaleAgentWorktrees` and `releaseStaleClaudeWorktreeLocks` are in the binary, and the lock regex is byte-identical; `mayReleaseWorktreeLock` no longer appears by name.
- Fact 5 does not reproduce on git 2.51.0: removal exited 0 with ignored state inside the repo or beside it, and with a process in the directory; kept, since judging by the link is right either way.
- Fact 12 holds on 2.1.352 in a trusted folder; in an untrusted one the trust prompt comes first.
- 3, 6, 8 and 10 need an archive from the app or a socket measurement, so they keep their recorded basis.

### Allow rule

`Bash(sessions:*)` holds on 2.1.352: a headless `claude -p` with only project settings ran `sessions list --json` (a stub on `PATH`) with the rule, and was denied without it.

## Marketplace link (2026-12-21, on 2.1.354)

The branch was added as a marketplace in a scratch `CLAUDE_CONFIG_DIR`, its clone taken back one commit before the plugin was installed, then both updated to the tip; the link went into a scratch folder on `PATH`.
Installing did not refresh the clone, so there was a real update to make.

- **`setup --link`, run from the cache folder's launcher, links the marketplace clone's launcher.**
  `sessions setup` reports the link as `ok`, run through the link or from the cache folder.
- **The link survives the update and runs the new code.**
  `claude plugin marketplace update` moved the clone, and the link runs the new commit from then on; `claude plugin update` then added a second cache folder and marked the old one orphaned.
  Deleting the old cache folder changed nothing for the link.
- **The clone is replaced, not pulled**: a new clone is made beside it and swapped in at the same path.
  An update that could not reach GitHub failed and left the old clone, and the link, working.

What it found:

- **A verb whose reader stops early (`sessions setup | head`) crashed with an `EPIPE` stack trace and exit 1.**
  Finding 9's fix brought it in: `process.exit` had been ending the process before the write error surfaced.
  The entry point now ignores `EPIPE`, so the verb finishes and keeps its own exit code, with a test that failed before the fix.
- **Installing any plugin here also installs the repo's npm dependencies into the cache folder**, dev ones included: 166 MB per plugin version.
  Claude Code does it because the plugin's source is the repo root, which has a `package.json`.
  The marketplace clone gets none, and the linked launcher runs without them.
  Left as it is: it affects every plugin in the repo, not this skill alone.

## Found in use of the source tool (2026-12-22)

Two bugs reported against the source, both present in the port:

- **`resume --all` opened a blank session in every worktree that had never had one**, and the transcript each left behind made it look like a conversation the next time.
  A sweep now skips a worktree nothing was said in, and naming it with `--label` or `--path` still starts it.
- **`list` went on showing `archived` for a session that had reconnected**, which put a live session in the cleanup queue.
  It now shows `archived?` when a person's queued prompt follows the archive, and leaves it out of `--disconnected`; the cleanup text asks for the person's confirmation before any archived session is stopped.
  A rising bridge sequence number was tried as the signal and rejected against two weeks of transcripts (fact 9).
