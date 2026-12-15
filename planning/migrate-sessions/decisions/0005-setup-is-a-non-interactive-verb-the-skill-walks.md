# 0005 — `sessions setup` is a non-interactive verb that the skill walks with the person

`sessions setup` never prompts.
With no flags it reports what is in place and what is missing, with the command for each: the launcher on `PATH` (0001), any roots (0004), tmux, a `claude` binary it can find, and a new enough Node.
With flags it does the work in one call, such as `sessions setup --root code=~/code --link ~/bin`, and it is safe to rerun, so it doubles as a health check.

The skill has a first-run section: the agent runs `setup` through `node`, since the link may not exist yet, asks the person whether they keep projects under common folders worth naming as roots, offers the link and says where it will go, then runs one `setup` with the answers.
Roots are offered, never required.

## Why

The agent runs the CLI and cannot answer a prompt, so asking belongs in the conversation and the CLI stays scriptable.
One verb that both reports and fixes gives a missing piece a single place to point: any verb that runs into missing setup names `sessions setup`, not the individual fix.
