# 0007 — `list` shows the roster and what runs; `--available` adds the rest

By default `list` shows what is on the roster and anything running: primary sessions meant to exist, worktree sessions, and strays such as Desktop panes.
Archived sessions stay in that default view: archiving leaves the process running, unreachable, and the `rc` column is the only place it shows, so filtering them out as noise would hide the cleanup queue.
A worktree whose session is down stays in it too, since the worktree is still there to resume or reap.

`list --available` adds every folder found under the roots that has no session.
It replaces the source's `--nested`, since how deep a root is searched now belongs to each root (0006).

## Why

The default answers the question `list` is nearly always asked — what is running, and what should be — which is what matters after a reboot or during cleanup.
Listing every folder under every root grows with each root added; browsing for something to start is a different question, so it gets its own flag.
