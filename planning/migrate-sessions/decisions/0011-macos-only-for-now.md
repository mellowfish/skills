# 0011 — macOS only, for now

The skill claims macOS, where it was built and has run.
It says Linux is untried rather than unsupported, and makes no Windows claim.

## Why

Nothing is promised that has not been run.
The CLI's only calls outside Node are tmux, git, `gh` and two `ps` forms that Linux shares, so Linux probably works; the likeliest gap is the `ver` column, which reads the version Claude writes into its process title, on the same path that judges liveness.

Linux support is on the roadmap as later work: a trial on a Linux machine, and the claim widened once liveness and the version read correctly there.
