# The write fence runs on Node, not bash and `jq`

The fence is a TypeScript script run on Node's type stripping, like the rest of the skill's scripts, in place of the original's bash script that read its input with `jq`.

- **It adds no dependency.** The CLI already needs Node, so `jq` would be the one thing a stranger installs for the fence alone.
- **It always tells callers apart.** As one plugin-wide hook (0001) it fires on every write in every session where the plugin is enabled; without `jq` the bash script could not read `agent_type`, so it could only block every write or fence nothing.
  Node always parses the input, lets any caller that is not one of the review's agents straight through, and checks paths only for those agents.
- **It is tested with the rest**, in the repo's Vitest suite, where the bash script's tests had to spawn a shell.
- **It catches everything and exits 2.** An uncaught Node error exits 1, which Claude Code treats as a non-blocking error, so the fence would fail open; a Node too old to run the script at all leaves no marker, which the skill already refuses to start without.
- **It is its own small entry script**, not a CLI subcommand, so the CLI's modules don't load on every write; the allowlists and the glob matcher live in one module that both import, so `prepare`'s check on `--output` cannot drift from what the merger may write.

The cost is a Node start-up on every write where the plugin is enabled, tens of milliseconds, judged acceptable.
