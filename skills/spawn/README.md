# spawn

Claude Code sessions that outlast the terminal, and that you can reach from your phone.

`spawn` drives a small command-line tool, `sessions`, that runs each [Claude Code](https://claude.com/product/claude-code) session detached in [tmux](https://github.com/tmux/tmux) with [Remote Control](https://code.claude.com/docs/en/remote-control) on from launch.
You get one long-lived session per project folder, and can split a task off into its own git worktree and branch with a session of its own, to pick up from the Claude app wherever you are.
A Desktop app update or a locked screen does not take them down, and after a reboot one command brings them all back on their last conversations.

This page is for deciding whether to adopt it and setting it up.
To change the skill or the CLI, read [`MAINTAINING.md`](MAINTAINING.md).

## What it does

- **A session per project folder.** Any folder with a `CLAUDE.md` or a git repo gets a tmux session named `ps-<name>`, started by name or path, remembered on a roster so it comes back after a reboot.
- **A session per task, in a worktree.** Hand it a repo, a short label and a brief, and it cuts a branch named for the label off a freshly fetched default branch, makes a locked worktree, and starts a session there on the brief.
  It can also take over a branch that already exists, or set up a worktree to review a teammate's pull request with the [`branch-review`](../branch-review/) skill.
- **One table of everything**, both kinds, with the column that shows which sessions were archived from the app and are still running unreachable.
- **Reboot recovery and CLI updates** as one command each: `sessions resume --all` and `sessions restart --all`.
- **Cleanup with judgement.** Removing a worktree and its branch is its own verb, guarded so that uncommitted work and unmerged commits are kept, and the skill walks the agent through judging each worktree's work with you before anything is removed.

The agent changes session state only when you ask it to; listing and dry runs are the only things it does on its own.

## What it needs

- macOS.
  Linux and Windows are not supported.
- [Claude Code](https://claude.com/product/claude-code), with the standalone `claude` command at `~/.local/bin/claude` or named by `SESSIONS_CLAUDE`, and a plan that includes Remote Control.
- [tmux](https://github.com/tmux/tmux), [Node](https://nodejs.org) 22.18 or later, and [`git`](https://git-scm.com).
  The CLI has no dependencies to install.
- [`gh`](https://cli.github.com), signed in, for reviewing a pull request and for recognising a merged pull request's branch during cleanup.

## Installing

```text
/plugin marketplace add mellowfish/skills
/plugin install sessions@mellowfish
```

Or copy this folder into your own skills directory; nothing in it needs the plugin.

Then ask the agent to set it up ("set up sessions").
It runs `sessions setup`, which reports what is in place and what is missing without changing anything, and asks you two things:

- **Roots**: folders you keep projects under, such as `~/code`, given a short name so a project can be started by its name.
  They are optional; a folder given as a path always works.
- **Where to link the `sessions` command**: a folder on your `PATH`, so you can type `sessions resume --all` yourself after a reboot.
  From a plugin install, the link points at the marketplace's copy, which updates in place, rather than at a versioned cache folder.

To skip a permission prompt each time you ask for a session change, allow `Bash(sessions:*)` in your Claude Code settings.

## Using it

Ask in plain words:

- "Start a session in api-gateway", or "what sessions are running?"
- "Kick off the token cleanup in a worktree", after you and the agent have written a brief.
- "Restore my sessions" after a reboot, or "restart everything" after a Claude Code update.
- "Clean up the archived sessions", or "what's safe to reap?"
- "The PR merged, reap yourself", said to a worktree session that has finished

Or run `sessions` yourself; `sessions help` documents every verb and flag.

## Optional extras

All kept under `~/.config/sessions/`, and described in full in `sessions help`:

- **`roots`** — the named roots, kept by `sessions roots add`, `remove` and `list`.
  A root can be searched deeper than its direct children (`--depth`), and can carry a label shown before each session's name in the app (`--label Notes` makes a folder `recipes` show as "Notes: Recipes").
- **`accounts`** — for two Claude subscriptions on one machine: one `name<TAB>config-folder` line each, the first the fallback.
  A repo picks its own with `git config sessions.account <name>`.
- **`hooks/worktree-created`** — an executable of your own, run once in each worktree before its first session starts, to lay down what git leaves out: an `.env`, local config, symlinks.
  A worktree you made yourself gets it on its first `resume`, so have it skip files that are already there.

## The files

- [`SKILL.md`](SKILL.md) is what the agent loads when the skill fires.
- [`references/cleanup.md`](references/cleanup.md) is the cleanup procedure, and [`references/environment-facts.md`](references/environment-facts.md) the observed behaviours of Claude Code, tmux and git the tool depends on, each checked on a recorded build.
- [`scripts/`](scripts/) holds the CLI, its [`sessions`](scripts/sessions) launcher and its tests.
