# Port at parity

Bring the CLI and its tests into `skills/spawn/scripts/` behaving exactly as the source does, so every later phase has a known-good baseline to be checked against.

## What gets built

- The CLI on the skill-script rules in `.ai/stack.md`: `.ts` on every relative import, the one parameter property in the registry class turned into a plain field, no `package.json`, no `tsx`.
- The tests in the repo's Vitest suite, typechecked under `skills/tsconfig.json`.
- The launcher running `node` on `sessions.ts` (0001), following its own symlink as the source's does.
- **Every workplace and personal detail replaced now, not later**, since a pushed branch is public: real repo names, ticket keys and dates in examples, comments and fixtures become placeholders, and defaults that name the author's folders become placeholders that later phases replace properly.
  Behaviour does not change while doing it.

## Done when

- `npm run validate` passes with the ported tests, the same count as the source's suite, all green.
- A read-only run (`list`, `--help`, and `-n` dry runs of each verb) on the author's machine, pointed at the source's paths through the existing environment variables, matches the source's output, apart from placeholder text.
- A grep of `skills/spawn/` for the source's repo, org and ticket names comes back empty.

## Excluded

- The harness seam, roots, renamed flags and every other change from the decisions; those are later phases, checked against this one.
- `SKILL.md` and the references, beyond what the tests need.
