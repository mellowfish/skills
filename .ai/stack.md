# Tech stack

Locked decisions.
Update this file when a choice changes, and record *why* for the non-obvious ones so they aren't relitigated.

**One fact, one home.** The table is where a tool name is looked up; versions live in `package.json` and `.tool-versions`, and the *Why* section carries reasoning without repeating either.

## Locked

| Layer         | Choice                                                                  |
| ------------- | ----------------------------------------------------------------------- |
| Runtime       | Node, ESM (`"type": "module"`)                                          |
| Language      | TypeScript, strict                                                      |
| Repo tools    | `bin/` run with `tsx`                                                   |
| Skill scripts | Node's built-in type stripping (`node script.ts`), no dependencies      |
| Failures      | neverthrow's `Result`: the package in `bin/`, our own version in skills |
| Tests         | Vitest                                                                  |
| Code format   | Prettier, with sorted imports                                           |
| Lint          | ESLint flat config with `@typescript-eslint`                            |
| Markdown      | textlint (one sentence per line) then remark (normalization)            |

## Why — the calls worth not relitigating

- **Skill scripts run on Node's type stripping, not `tsx`.** An installed skill has no `node_modules`, whether its folder was copied by hand or came with a plugin (`project.md` says why), so a script can rely on nothing but Node itself.
  `npx tsx` would work, but it downloads an unpinned package on every run, which is a supply-chain exposure for strangers installing from a public repo.
  The cost is a Node floor (22.18 or later, where stripping is on by default, and which CI tests) and three rules, for scripts under `skills/` and `lib/skill-safe/` only: no runtime dependencies, only erasable TypeScript (no `enum`, parameter properties or namespaces), and relative imports that spell out `.ts`.
  `skills/tsconfig.json` enforces the last two, with `erasableSyntaxOnly` and `nodenext` resolution, `lib/skill-safe/tsconfig.json` extends it, and the root `tsconfig.json` leaves both folders to them.
  ESLint enforces the first: outside tests, a script there can't import a package, or climb two folders, which is how an import leaves its skill.
- **Code that skills share has one original in `lib/skill-safe/`, and a script copies it into each skill that uses it.**
  A skill can't import a package, for the reason above, nor a file outside itself, since its folder can be copied on its own.
  The copies are committed, and the folder they sit in belongs to the script, so a stray file is easy to spot.
  `validate` runs the sync, not only the check, so it overwrites an edit made to a copy: agents do the editing here, and `conventions.md` warns them.
- **The shared `result.ts` has neverthrow's exact interface.**
  Keeping to neverthrow's interface means there is nothing new to learn and nothing to argue about when a method is missing.
  neverthrow itself is a dev dependency: `bin/` may use it directly, and the tests hold our version to it.
  Beside the original, `result.test.ts` runs one suite against both, and `resultSignatures.test.ts` compares every signature.
- **Everything outside `skills/` and `lib/skill-safe/` is ordinary TypeScript.** `bin/` and any other local script run from a checkout under `tsx`, so the skill-script rules never reach them; enums and the rest stay available.
  The exception is the rules in `bin/lint/`: `eslint.config.js` imports them through Node's own type stripping, so they too use only erasable syntax.
- **Strict from day one**, including `noUncheckedIndexedAccess`: there is no legacy code to migrate, so loosening later is cheaper than tightening.

## Still open

Nothing open.

Picking an open one unilaterally mid-task is the failure this section exists to prevent, so list a choice here as soon as it is known to be pending.
