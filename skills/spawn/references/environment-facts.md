# Environment facts `sessions` depends on

Each was verified directly; none is an assumption, and each is a trap if forgotten.
Where a fact names the Claude Code build or the date it was checked on, that is the one it holds for; the rest were checked on builds from late 2026 that were not recorded.
Read this before changing how the tool reads liveness, Remote Control state or versions, or removes a worktree, and when its output disagrees with what is on screen.
A fact may have moved on a later build; when one seems wrong, check it against the build in hand before trusting either.

1. **`pane_pid` is the `claude` process.** tmux runs `claude` as the pane's own process, with no shell wrapper.
   Liveness must be read from that pid's argv — **not** from `pane_current_command`, which `claude` overwrites with its version string (`2.1.236`).
   Trusting it reports every live session as dead, which would make `reap` destroy working sessions.
   The `VER` column reads that same process title.
   Rechecked on 2.1.348 sessions on 2026-12-18.
2. **Dead husks cannot accumulate.** If `claude` exits, tmux tears down the pane and the session with it.
   There is nothing to garbage-collect on that axis, so cleanup is about live orphans only.
3. **Archiving in the Desktop app only hides a session.** The process keeps running and stays addressable — verified by archiving a probe and finding it still live and still listed minutes later.
   Nothing in `claude agents --json` marks a session as archived; the `REMOTE` column (fact 9) is what finds them.
4. **Deriving a name from prompt text produces an invalid one, after the damage is done.** An early version slugified the prompt.
   Given a real brief, it kept every line, each truncated separately, and `tmux new-session` rejected the multiline result.
   Because that happened after `git worktree add`, the run left a worktree behind for the retry to collide with, and the dry run had shown nothing wrong.
   Hence the label, up-front validation of every derived name, and rollback of the worktree on any later failure.
5. **`git worktree remove` exits non-zero on a *successful* removal** whenever it cannot `rmdir` the directory afterwards — the normal case, since `claude` writes its own ignored `.claude/` state into the worktree.
   The outcome must be judged by whether the `.git` link survives, not by the exit code; judging by exit code reports removed worktrees as kept.
   Not reproduced on git 2.51.0 on 2026-12-18: with ignored `.claude/` state, inside the repo or beside it, and with a process sitting in the directory, removal exited 0 and took the directory; judging by the link is right either way, so it stays.
6. **A session killed before it registers strands its entry in the app's session list.** `claude agents --json` does not know a new session for its first few seconds, and killing one inside that window leaves an entry that no local cleanup can clear.
   Observed across three reaps: the two done at status `waiting` deregistered cleanly; the one done at status `unknown` stayed listed with its process long dead.
   So `stop`, `restart` and `reap` refuse an unregistered session unless `--force`.
7. **A reboot destroys every session and preserves every worktree.** Without a tmux plugin that saves and restores sessions, nothing in tmux survives a restart, while the worktrees are plain directories that are all still there.
   That is why `resume` exists, and why the roster remembers which folders had a primary session.
8. **Archiving a Desktop session also detaches its worktree, in place.** The branch is left exactly where it was and HEAD stops pointing at it: the worktree's reflog reads `reset: moving to HEAD` then `checkout: moving from <branch> to HEAD`, both stamped the minute the pane went away.
   So a Desktop-origin worktree is normally detached but recoverable — every detached worktree on the machine it was checked on had a branch sitting on its exact commit — which is why `--reattach` exists and why it only ever moves HEAD back onto a branch already there.
9. **Archiving a session closes the Remote Control connection and nothing else, and the transcript is the dependable local trace.**
   The process runs on indefinitely, unreachable from Desktop and Remote Control, while `claude agents --json` goes on reporting it `idle`; that payload has no connectivity field, which is why the leak is invisible.
   What it does carry is `sessionId` and `startedAt`, which lead to `~/.claude/projects/*/<sessionId>.jsonl`.
   A bridge start appends a `bridge_status` record (`/remote-control is active · …`); every terminal bridge error appends an `informational` record, `Remote Control disconnected — <reason>`: an archive's reason is `… ended or archived from another device or app (code 4090)`, an auth give-up's is `OAuth token unavailable — run /login …`.
   On 2026-09-25 those were the only two reasons on the machine checked; on 2026-12-18 the archive record and the `bridge_status` and `bridge-session` records read the same through 2.1.351.
   The last event wins, with one doubt: a session can reconnect after an archive without writing a `bridge_status` record, seen on 2026-12-22.
   Its only trace was a prompt from a person that came through the queue, a `user` record with `promptSource` `queued` and `origin.kind` `human`, so an archive followed by one reads `archived?`.
   Of 53 archived bridges in two weeks of transcripts, that matched only the reconnected one among those with no later connect record.
   It is not proof: input typed at the terminal while a session is busy may be recorded as `queued` too, which is unchecked.
   Nothing else after an archive separates the two: cut-off sessions answered a peer message and a task notification, and `lastSequenceNum` in their `bridge-session` records, which carry no timestamp, went on rising by hundreds.
   Two traps sit on the way to it.
   Only events newer than `startedAt` describe the running process: `--continue` replays the old transcript, banners included, onto a fresh connection.
   And `/clear` rotates the transcript mid-process: the registry's `sessionId` moves to a new file while the connect record stays in the file current at launch.
   What ties a process's files together is the bridge session id (`cse_…`) in their `bridge-session` records, which survives every clear — one session held the same id across seven files.
   So the lookup reads the current file plus every sibling touched since launch that names the same bridge.
   The same rotation makes a cleared session detectable: its current file opens with the `/clear` command and holds no real prompt after it, which `list` shows as `(cleared)`.
   A recorded disconnect, `archived?` included, is final until a connect, `/remote-control` or `/login` follows it, and the Remote Control pill on screen is not read.
   Otherwise the pill wins, even over a recorded connect, since it is drawn live and `reconnecting` leaves no trace anywhere else; the connect record counts only when no pill can be read.
   Under `"tui": "fullscreen"` it is drawn on the logo line at the top of the transcript, and fullscreen runs on the alternate screen, so tmux keeps no history and the pill is readable only until that line scrolls off.
10. **The socket count is not a disconnect signal — measured, not assumed.** One session either side of an archive went from 16 established TLS connections to 15, against a 3–17 spread across healthy sessions and one live session holding none.
    The Remote Control connection terminates on the same host as the API pool, so there is no threshold.
    Recorded because it is the obvious next idea and it does not work.
11. **Claude Code deletes unlocked worktrees out from under live sessions, and the lock reason is the whole defence.** `cleanupStaleAgentWorktrees` sweeps `<repo>/.claude/worktrees/*`, skipping anything whose directory mtime is newer than its cutoff and then consulting the lock.
    `mayReleaseWorktreeLock` keeps a worktree only when its reason does *not* match `/^claude (?:agent|session) .{1,255} \(pid (\d{1,10})(?: start (.{1,255}))?\)$/`; an unlocked one, or one locked in Claude's own format whose pid has died, is removed.
    Verified against 2.1.281 on 2026-09-24, after two live sessions were found running in deleted directories, with only their pushed branches surviving.
    Rechecked against the 2.1.352 binary on 2026-12-18: both functions are there and the regex is byte-identical, though `mayReleaseWorktreeLock` no longer appears by name.
    `git worktree remove --force` does not beat a lock (git wants `-f -f`), and `releaseStaleClaudeWorktreeLocks` releases only Claude's own pid-carrying format, so this tool's locks are never touched.
12. **`claude --continue` with nothing to continue exits at once.** It prints `No conversation found to continue` and exits 1, so tmux tears the session down seconds after a launch that `tmux new-session` reported as a success.
    A transcript only counts when its `entrypoint` is not `sdk-cli`: a `claude -p` run in the directory leaves one that `--continue` ignores, while `cli` and `claude-desktop` transcripts are both picked up.
    Verified on 2026-12-15 with probes over each case, after a hand-made worktree's `resume` died this way, and rechecked on 2.1.352 on 2026-12-18.
    In a folder not yet trusted, the trust prompt comes first, so the session waits there instead of exiting.
    So every launch that would pass `--continue` first checks the account's `projects/<slugified-cwd>`, and starts fresh where there is nothing to pick up.
13. **Killing a session that has registered clears it from the app by itself, whatever it was doing.**
    Three worktree sessions connected to Remote Control were reaped seconds apart on 2.1.357 on 2026-12-23, each after finishing a turn: one with its pane open in the desktop app, one with its pane closed, and one still reading `busy` over a background command.
    All three left the desktop sidebar and the mobile list with nothing archived by hand, and the open pane showed its session as archived.
14. **A running background command keeps a session `busy` after its turn ends, dies with the session, and wakes it by exiting.**
    `claude agents --json` reads `busy` for as long as the command runs, so status cannot say that a turn is over; the transcript can.
    A turn's last reply has `stop_reason` `end_turn`, and a `system`/`turn_duration` record follows it: all 273 such records in the 60 newest transcripts on the machine checked came right after an `end_turn`.
    Only `turn_duration` closes the turn: Stop hooks run between the two, and one that blocks adds an `isMeta` `user` record (`Stop hook feedback: …`) and sends the session back to work.
    Of 1,377 finished turns in terminal sessions, 1,376 had one; the other was followed at once by a new prompt.
    A message queued while a tool call is being written is delivered with that call's result, as a `queued_command` attachment, and its `queue-operation` `remove` may come before the call itself.
    When the command exits, a `queue-operation` `enqueue` record lands and a new turn starts, in which the session reads the output.
    A background command takes seconds to start, and a short turn is over by then, so anything it looks for in its own turn has to be read from the tool call that launched it, not from the transcript's end at that moment.
    That call has two records: a `call-started`, written as it starts, and the `assistant` record of the reply holding it, which can come seconds later, behind records with newer timestamps.
    Builds before 2.1.349 write only the second.
    From 2.1.349 to 2.1.358, all 84 background shell calls on the machine checked had a `call-started`, though a quarter of the foreground ones had none, and every one of 3,430 came after the prompt of its own turn.
    Killing the session's tmux session took a command still running with it.
    Checked on 2.1.357 on 2026-12-23, and the call's two records on 2.1.358 on 2026-12-30; `reap --self` rests on all of it.
15. **A relaunched session can be archived by nobody, minutes after it reconnects, and stays that way until it is launched again.**
    A relaunch with `--continue` reconnects under the same bridge session id.
    Usually the app shows it archived only until it reconnects, but twice a batch reconnected and was then closed with code 4090, all within seconds of each other: nine sessions on 2.1.355 on 2026-12-22, 99 to 105 seconds after connecting, and seven on 2.1.357 on 2026-12-23, 6 to 17 seconds after.
    Counted from launch, the latest came at about 172 seconds.
    Desktop's log held no archive action at the second one, so the archive looks to come from the server, perhaps a late one for the process that was replaced; that cause is a guess.
    Launching many at once does not explain it: eight bursts of 19 to 26 reconnects between 2026-12-07 and 2026-12-22 had none.
    Launching the cut-off sessions again brought them back on the same ids, and they stayed connected.
    Until it is cut off, such a session reads `active` like any other, and nothing in its transcript was found to tell it apart.
    The watch after `restart --all` and `resume --all` is built on these numbers.
16. **In a folder nobody has opened in Claude, a session can wait at a prompt or run without its imports, and neither shows.**
    Trust is looked for from the folder upwards, stopping short of the home folder, whose own trust covers nothing below it; so a worktree inside a trusted checkout needs no entry of its own.
    A repo inside another trusted repo is not covered: 2.1.358 asked about one on 2026-12-29, and `start`, which looks at every folder above, gave no warning.
    With no trust, the session sits at "Do you trust this folder?" before reading its brief, unregistered and out of Remote Control's reach, as one did for three days until 2026-10-23.
    `start` only warns, since trusting a folder is the person's call.
    A `CLAUDE.md` that imports from outside the repo needs `hasClaudeMdExternalIncludesApproved` in `.claude.json` for that exact folder, read once as the process starts; without it the imports are skipped and nothing says so.
    So it is set before each worktree launch.
    Other running Claude processes write the same file, but they merge into it when they write it back, so an approval added beside them survives.
17. **A session has two names, and a forwarded flag can swallow the prompt.**
    `--remote-control` sets the name the app lists and `--name` the one `claude agents --json`, `/resume` and the terminal title show; with only the first, the second is the folder's name plus a random suffix, and neither can look up the other.
    A flag that takes several values, such as `--add-dir`, takes a prompt after it as one more, and the session comes up connected and idle with no task; hence the `--` before every prompt.
18. **`CLAUDE_CONFIG_DIR=~/.claude` is not the default account.**
    With the variable unset Claude reads `~/.claude.json`; set, it reads `$CLAUDE_CONFIG_DIR/.claude.json`, a separate and logged-out install that shares the folder.
    On 2026-09-26 `claude auth status` reported the login with it unset and `loggedIn: false` with it set.
19. **tmux starts a session whose folder is missing in the home directory, and reports success.**
    So a restart checks that the folder is there before it kills anything, whatever `--force` says.

A related trap when inspecting leftovers by hand: because the worktree lives *inside* the main repo, git run in a leftover directory whose `.git` link is gone answers for the main checkout, so `git status` there reports the main repo's files.
A leftover directory tells you nothing about the branch it held — read `git worktree list`.
`reap` refuses such residue for exactly this reason.
