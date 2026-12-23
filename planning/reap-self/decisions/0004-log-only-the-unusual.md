# Only an unusual self-reap is logged

A small log file beside the tool's other state gets a line when a self-reap fails, is cancelled or times out, and when one goes ahead on an unmerged branch.
A deleted unmerged branch's line carries its last commit id, so the work can be recovered.
A clean reap of merged work writes nothing, and `sessions list` doesn't change.

**Why:** reaping after a merge is business as usual and needs no log line, and the session transcripts are on disk anyway.
