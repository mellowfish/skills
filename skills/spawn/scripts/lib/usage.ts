/**
 * The help text. It describes the one harness that ships, in that harness's terms, so it is the one
 * file outside `harness/` that names Claude.
 */
export const USAGE = `sessions — durable, Remote-Control-reachable Claude Code sessions in tmux, for
folders (tmux ps-<name>) and git worktrees (tmux wts-<label>).

Usage: sessions <verb> [--flag value ...] [-- <extra claude args>]

  list     [--kind primary|worktree] [--disconnected] [--available] [--json]
  start    --dir <folder> [--dir ...] [--session <name>]                a primary session
  start    --dir <folder> [--label <label>] [worktree flags]            a new worktree + session
  resume   --all [--kind primary|worktree]                              everything, after a reboot
  resume   --dir <folder> [--dir ...]                                   primary sessions
  resume   --dir <folder> --kind worktree                               every linked worktree of a repo
  resume   --dir <folder> --label <label> [--label ...]                 named worktrees of a repo
  resume   --path <dir> [--path ...] [--label <name>] [--reattach]      worktrees by path, wherever they live
  restart  --all [--kind primary|worktree] | --dir <folder> ... | --label <label> ...
  stop     --all [--kind primary|worktree] | --dir <folder> ... | --label <label> ...
  reap     --label <label> [--dir <folder>] | --path <dir> [--force] [-n]           one worktree, branch, session
  reap     --self [-n]                                                  the worktree session running it
           either form: [--delete-branch | --keep-branch]
  rename   <session> <new name> [-n]                                    a primary session's tmux name, live
  roots    add <name> <path> [--depth N] [--label <text>] [-n] | remove <name> [-n] | list
  setup    [--root <name>=<path> ...] [--link <dir>] [-n]               report what is missing; fix it
  help     this text

Common flags: [--prompt <text>] [--account <name>] [--force] [-n|--dry-run]
--prompt goes to exactly one session: it is refused with --all, a repeated --dir/--label/--path,
or a whole repo's worktrees, since one prompt across a set is never what is meant.
Worktree flags (start): [--brief <file>] [--branch <name> | --checkout <branch>] [--base <ref>] [--pr <n>] [--no-fetch]
                        [--install] [--name <name>] [--path <dir>]

A call is about a WORKTREE when it carries --label or --path (or, on start, any worktree flag);
--dir alone is the folder's primary session. --dir and, where noted, --label repeat. Everything
after -- is forwarded verbatim to claude (-- --model opus --permission-mode plan).

SETUP
\`sessions setup\` reports what the tool needs and what it can use, one line each: \`ok\`, \`missing\`
with the fix, or \`optional\`. It needs Node 22.18 or later, tmux, claude, and the sessions command
on PATH; roots, an account map and a worktree-created hook are optional. With flags it does the
work first, then reports: --root <name>=<path> registers a root (repeatable; \`roots add\` takes
--depth and --label), and --link <dir> puts a sessions symlink in <dir>, a folder on PATH. It never
prompts and is safe to rerun; -n says what the flags would do and changes nothing. Exit 1 while
anything is missing.

FOLDERS AND ROOTS
A primary session runs in any folder holding a CLAUDE.md or a .git; git adds only the BRANCH
column and the worktree verbs, which refuse a folder that is not a repo. --dir takes:
  a path      ./notes, ~/code/api, /abs/path — always works, root or not
  <root>:<n>  a folder under one root: wikis:notes
  a name      looked up on the roster (by folder name or session name), then under every root;
              a name matching more than one folder is refused with the forms to choose from,
              and one matching none is refused with a suggestion to give its path
Roots are optional: \`sessions roots add code ~/code\` registers a folder whose children are
found by name. --depth N searches N levels down (default 1: its direct children); --label Wiki
starts a folder under it named "Wiki: Notes". Kept in ~/.config/sessions/roots.

PRIMARY SESSIONS
start     Idempotent: a folder that already has a session is reported, not restarted, so re-running
          over a list is safe. --continue resumes the folder's most recent conversation instead
          of starting a fresh one. A first start names the session ps-<folder name>, and the
          session as Remote Control shows it after the folder in title case ("Api Gateway"),
          behind its root's label when it has one; a name set in the app wins from then on.
          When another folder already holds ps-<name>, the start is refused with both ways out:
          rename that one to its scoped name and start this one scoped, or start only this one
          scoped; a scoped name is ps-<root>-<path under it> (ps-code-acme-web), and the refusal
          prints both commands. A scoped first start shows its scope in Remote Control too ("Code
          Acme: Web"). --session <name> names a first start's session.
resume    After a reboot, \`resume --all\` is the whole recovery: every roster folder and every linked
          worktree gets its session back (a folder's primary under the name it had, a worktree
          under the label its branch gives it), each resuming its last conversation. A folder
          with none starts fresh; a worktree with none is skipped, as is one under --dir with
          --kind worktree, unless --label or --path names it. Nothing survives a restart on its own;
          the roster remembers the primaries and the repos whose worktrees had sessions, and the
          worktrees are simply still on disk. A roster folder that is gone is skipped, not fatal.
          Resume always continues, so there is no --continue; \`-- --resume <id>\` names a
          conversation instead.
restart   After a CLI update, \`restart --all\` rolls every running session of both kinds onto the
          new build: each is killed and relaunched in the same checkout under the same name, always
          resuming its conversation (\`-- --resume <id>\` picks a specific one). A session keeps
          running the build it launched with until it is restarted. A session whose worktree is
          gone is refused, and --force does not override that: recreate the worktree on its
          branch, then restart.
stop      Kills the session. For a primary it also takes the folder off the roster — the only verb
          that does — though a repo with linked worktrees stays on it for them. For a worktree it
          leaves the worktree, branch and lock alone; \`reap\` is the verb that removes them. --all
          stops both kinds. stop and restart act only on the session a folder has — the one the
          roster records, or one running in that folder: a folder never started has nothing to
          stop, and restarting it is a first start, refused like one when its name is taken.
rename    Changes a primary session's tmux name, running or not, and its roster entry: the name
          stays inside ps- (given with or without it). The name Remote Control shows is not
          touched: set that in the app, where it survives every later launch. Worktree sessions are
          named by their label and are not renamed.
--force   stop/restart/reap a session whose status is \`busy\` (mid-task) or not registered yet.
          It overrides nothing else: reap never passes --force to git.

WORKTREE SESSIONS
start     Creates the worktree and starts a session in it. The label names everything — branch,
          worktree directory, tmux session (wts-<label>), the name claude reports — so it is the
          only argument a normal handoff needs; keep it short and ticket-scoped, not a sentence.
          Omit it and it falls back to a timestamp (or, with --pr, the review label). The task
          goes in a file: --brief <file>, copied to <worktree>/.claude/session-brief.md and
          pointed at by a relative path. With neither --brief nor --prompt the session idles at
          its prompt, which costs nothing. Idempotent: the same label already running in its
          worktree is reported and left alone; anything else already there is refused with the
          command that clears it.
          The worktree goes to <repo>/.claude/worktrees/<label> and is LOCKED at creation, because
          Claude Code deletes unlocked worktrees there. The branch is <label> itself (behind the
          repo's \`git config sessions.branchPrefix\`, if set), refused when it already exists locally
          or on origin as last fetched, and created --no-track off a freshly fetched
          origin/<default branch>, never off the current HEAD.
          Before launch, the worktree-created hook runs (below), then --install, and the repo's
          external CLAUDE.md includes are approved in the launching account's .claude.json; a worktree with no trusted folder above
          it gets a warning, since it will wait at the trust prompt. Any failure after the
          worktree exists rolls the worktree and branch back.
  --brief <file>   task brief (exclusive with --prompt)
  --prompt <text>  inline prompt, for short asks
  --branch <name>  branch to create; refused when it already exists — that is --checkout
  --checkout <branch>
                   take over a branch that already exists instead of cutting one: fetched from
                   origin, then the local branch as it stands (never moved; a gap with origin is
                   reported), else a local branch tracking origin's. Label as resume derives it
                   (the branch minus sessions.branchPrefix or a legacy claude/). Refused when the branch is
                   checked out in another worktree, and with --branch, --base or --pr. Rollback
                   never deletes a branch that was already there.
  --base <ref>     base the branch on it; no fetch happens
  --no-fetch       skip the fetch and base on the local default branch (a failed fetch falls back
                   to it with a warning)
  --path <dir>     worktree location, instead of <repo>/.claude/worktrees/<label>
  --name <name>    the session name claude reports (default: the label)
  --install <cmd>  the repo's install command, run with sh in the new worktree before launch;
                   failure is a warning, not fatal
  --pr <n>         review a teammate's PR: the PR must be open; branch <head>-review at the PR head
                   (fetched as pull/<n>/head, so forks work) with pushRemote set so it can never
                   be pushed; label <head>-<repo>-review, never length-capped (the repo's name, or
                   \`git config sessions.shortName\`, less the first \`sessions.stripPrefix\` it
                   starts with — repeatable, set with --global --add for an org's prefixes); and,
                   without --brief/--prompt, a review:branch-review teammate-PR prompt. --branch
                   and --base are refused with it. An existing review branch means a follow-up
                   round: resume its worktree.
  --continue is refused for a worktree: a fresh worktree has no conversation.
resume    Puts a session into worktrees that have none, wherever they live — hand-made ones
          included. The session name comes from the worktree's branch (minus the repo's branch
          prefix or a legacy claude/), else its directory. It writes no git state, and always says why it
          skipped one: a worktree already held (a live session of any kind, matched on its
          directory), a detached HEAD, a name already taken, a directory whose .git link is gone —
          each with the command that would clear it. --reattach is the one exception that writes: a
          detached worktree with a branch sitting exactly on its commit — what clearing a Desktop
          pane leaves — is checked out onto that branch first. --label selects a worktree of the
          --dir (by label or directory name); with --path it instead names the session, for one
          worktree. --prompt needs exactly one worktree.
--label   Repeats on resume, restart and stop. On restart and stop it names a session
          machine-wide, with no --dir needed: --label PROJ-210-fix is the session
          wts-PROJ-210-fix. Given with --dir, that session's worktree must belong to that repo.
--kind    primary|worktree narrows a bulk call: list, and --all on resume, restart and stop.

reap      Removes a worktree and deletes its branch, killing its wts- session first if one runs,
          each only as far as its guard allows; whatever a guard keeps is reported as KEPT with the
          reason, and is the answer rather than a failure. Uncommitted or untracked work keeps the
          worktree, apart from the brief --brief copied in. A worktree needs no session to be
          reaped — anything \`resume\` could find is reapable. --label is the live wts-<label>
          session, else the worktree that label names (as resume reads it: label, directory name
          or path), across every known repo or the --dir given — more than one match is refused.
          --path names the worktree directly. A worktree a claude this tool did not start is
          running in (a Desktop pane) is refused, never killed; so is one whose .git link is gone.
          One worktree per call and never --all, since each wants judging first (\`sessions list\`).
          Stop a session but keep its worktree? Use \`stop\`.
          The worktree is removed without --force, so git keeps one holding uncommitted or
          untracked work — and reap locks it again, so Claude Code's sweep cannot take it either.
          The branch goes only once merged, so one carrying unmerged commits stays, pushed or
          not. It goes when the main checkout's HEAD or a freshly fetched origin/<default> already
          holds every commit on it, or when a MERGED PR on
          that head (or the head minus sessions.branchPrefix or a legacy claude/, its pushed name) already
          holds the work: its merged head is the branch tip, or the branch matches a freshly
          fetched origin/<default> over every path it touched. Then -D. A branch ending -review
          always stays. A detached worktree goes when some branch or tag holds its commit; one
          nothing holds is kept, with the \`git branch\` command that saves it. -n names the session, the
          worktree and the branch, and what each guard would say, and changes nothing but
          git's record of origin/<default>, which it fetches to judge by.
  --delete-branch  delete the local branch even when it is unmerged; the output names its last
                   commit. Uncommitted work still keeps the worktree, and its branch with it, and
                   a -review branch still stays.
  --keep-branch    keep the branch even when it is merged
  --self           reap the wts- session this command runs in, from inside it. Every guard above is
                   checked first, while the session can still report: uncommitted work, another
                   session in the worktree, a detached commit nothing holds, or an unmerged branch
                   with neither branch flag refuses with nothing killed. Then a short-lived tmux
                   session (sessions-reaper-...) waits for the turn to end, checks again and reaps. Any new turn before that cancels
                   it, and it gives up after five minutes. The command itself keeps running until
                   then, so the session runs it as a background command, never a person with \`!\`: it dies with the session, and exits
                   with NOT REAPED and the reason only when the reap did not happen. -n checks and
                   stops there. Takes no --label, --dir, --path or --force, and refuses in a
                   primary session. A self-reap that failed, was cancelled or timed out, or that
                   went ahead on an unmerged branch, leaves a line in self-reap.log beside the
                   roster.

LISTING
list      One table over both kinds, grouped by folder: the folder's primary row, then each linked
          worktree on disk (WORKTREE holds its label, - on a primary row). It shows the roster and
          anything running, archived and down sessions included; --available adds every folder
          under the roots with no session. FOLDER is what --dir takes to name it. A worktree outside
          <repo>/.claude/worktrees/ shows its path in NOTE. --disconnected keeps only sessions whose
          Remote Control is gone (archived, auth, failed) — the cleanup queue. --json prints one
          object per row, every path included. Read-only, safe to run any time.
  STATE   up    a ps-/wts- session started by this tool
          held  one of this tool's sessions that moved into this checkout, usually a primary
                that entered a worktree; it is that session, not a second one
          pane  a claude in the checkout this tool did not start (a Desktop pane, a shell);
                starting one adds a second session to the directory rather than replacing it
          down  no session in the checkout
  REMOTE  Remote Control state — active, connecting, reconnecting, failed, archived (hidden from
          Desktop or mobile; the process lives on), archived? (archived, but a prompt has come in
          since, so it may be in use; not in the cleanup queue), auth (gave up on OAuth: re-auth,
          then restart), ? (nothing recorded since launch), - (not readable: nothing running)
  VER     the CLI build it runs; * when older than the installed one
  STATUS  claude's own status, with (cleared) when /cleared and not prompted since
  BRANCH  a detached worktree reads (detached -> <branch>) when a branch sits on its commit —
          one --reattach from resumable — and (detached <sha>) when nothing points at it;
          - for a folder that is not a git checkout

-n, --dry-run   on every verb that writes: print what would happen, change nothing. start's dry run
                fetches nothing, so its base is the ref it would fetch.

The worktree-created hook, ~/.config/sessions/hooks/worktree-created, is a script of your own
that runs once per worktree, before the first session launched in it, to lay down what git leaves
out: local config, symlinks, .env files. That is on start for a worktree it creates, and on the
first resume or restart for one made any other way, so have it skip files already there. It gets the worktree and the main
checkout as arguments, and SESSIONS_LABEL, SESSIONS_BRANCH, SESSIONS_HARNESS (claude), and,
when there is one, SESSIONS_ACCOUNT and SESSIONS_ROOT (the root's name) in its environment,
running in the account's environment. A failure is a warning: the session launches anyway.

The roster (SESSIONS_ROSTER) is the set of PRIMARY folders meant to have a session, with each one's
tmux name: a folder joins when started or resumed and leaves when stopped. Every run refreshes it
from live sessions, so a rename made in the UI is remembered — a session renamed "Docs: General
(CLI)" keeps that name through every later launch. Worktrees are not on it, but a repo whose
worktrees have had sessions is, as "primary": false with no tmux name, so \`resume --all\` finds them
when no root does; it leaves with its last worktree. The tmux prefixes ps-
and wts- are the authorization boundary: a worktree verb never acts on a ps- session, nor a
primary verb on a wts- one.

After a restart Claude Desktop may show the session as archived for a couple of minutes, then picks
the replacement up on its own. Sometimes one stays archived: it reconnects, and an archive nobody
asked for cuts it off minutes later. So \`restart --all\` and \`resume --all\` leave a watcher behind, in
a tmux session of its own (sessions-watcher-…), and return. For SESSIONS_WATCH_MS (default 240000; 0
for no watch) it relaunches once each session that gets archived and is not busy, and watches those
as long again. It raises a notification if it relaunched anything or something is not connected at
the end, and \`list\` shows how it is going, then how it ended, for a day. A session archived on
purpose meanwhile is relaunched too. A restart or resume of named sessions leaves no watcher.

Accounts: with no account map there is one account and sessions inherit CLAUDE_CONFIG_DIR. With a
map — ~/.config/sessions/accounts, one \`name<TAB>config-folder\` line per account — a session
runs on --account, else the account remembered for it (the roster for a primary, the worktree's
own git dir for a worktree; restart also falls back to the account the session runs on), else the
repo's \`git config sessions.account\`, else the map's first line. An unknown name is an error,
never a fall-through. Restart --account moves a session to the other account; its conversation stays
behind, since transcripts are per account.

Output: start, resume, stop and restart print one line per session, whichever kind it is —
\`=> <outcome> <session> (<detail>)\` with the tmux name (ps-<name> or wts-<label>), five-space
sub-lines only for what that cannot carry (a dry run's directory and command, an account move, a
reattach). A refusal is \`SKIP <session> — <reason>\`; a launch that does not take is
\`FAILED <session> — <what>\` plus a \`retry:\` line, and the run goes on. That includes a claude
that exits at once: after its launches a run waits once (SESSIONS_SETTLE_MS, default 5000) and
fails every session already gone, with a \`see why:\` line to run by hand. --all is one pass over both
kinds in \`list\` order (a folder's primary, then its worktrees), every check made before anything is
killed, ending with \`-- / N of M <verb>ed\` when there was more than one target.

Exit status: 0 on success; 1 on a refusal, when a stop/restart skipped a session, or when any launch failed.

Environment:
  SESSIONS_CLAUDE       claude binary             (default: ~/.local/bin/claude)
  SESSIONS_ROSTER       primary roster            (default: ~/.local/state/sessions/roster.jsonl)
  SESSIONS_WATCH_MS     watch after --all         (default: 240000)
  SESSIONS_RECORDS      claude's session records  (default: <each account's folder>/sessions)
`;
