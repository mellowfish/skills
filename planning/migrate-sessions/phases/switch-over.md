# Switch-over

Land the work and move the author's machines onto it; needs the person at each machine where the private copy is installed.
The steps for those machines are in a private plan outside this repo, since they name private paths and tools.

## What gets done

- The review findings held to the merge bar are fixed, and the branch lands on `main` from its pull request, when the person asks.
- The plugin installs from the marketplace, and `setup --link` is checked from that install (done, in the trials).
- Each machine moves over by the private plan, and the private copy is retired.
- This plan is closed out.

## Done when

- `sessions list` on each machine shows every session it showed before, and `resume --all` brings them back after a restart of tmux.
- The private copy is gone and nothing private points at it.
