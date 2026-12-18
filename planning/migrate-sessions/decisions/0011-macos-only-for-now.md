# 0011 — macOS only, for now

The skill supports macOS, where it was built and has run.
Linux and Windows are unsupported until support for one is deliberately taken on, and the skill and its README say so plainly.

## Why

Nothing is promised that has not been run, and "untried, probably close" reads as a soft promise, so neither platform gets one.
This decision first called Linux untried rather than unsupported and made no Windows claim; that framing was revised at the phases 1 to 6 review's burn-down (findings 16 and 18).
The CLI's only calls outside Node are tmux, git, `gh` and two `ps` forms that Linux shares, so Linux probably works; the likeliest gap is the `ver` column, which reads the version Claude writes into its process title, on the same path that judges liveness.

Linux support is on the roadmap as later work: a trial on a Linux machine, and the claim widened once liveness and the version read correctly there.
