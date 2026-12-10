# Tech stack

Locked decisions.
Update this file when a choice changes, and record *why* for the non-obvious ones so they aren't relitigated.

**One fact, one home.** The table is where a tool name is looked up; versions live in `package.json` and `.tool-versions`, and the *Why* section carries reasoning without repeating either.

## Locked

| Layer       | Choice                                                       |
| ----------- | ------------------------------------------------------------ |
| Runtime     | Node, ESM (`"type": "module"`)                               |
| Language    | TypeScript, strict, run directly with `tsx` — no build step  |
| Tests       | Vitest                                                       |
| Code format | Prettier, with sorted imports                                |
| Lint        | ESLint flat config with `@typescript-eslint`                 |
| Markdown    | textlint (one sentence per line) then remark (normalization) |

## Why — the calls worth not relitigating

- **No build step.** Skill scripts are invoked by an agent from a checkout, so `tsx` runs the source; `tsc` only typechecks.
- **Strict from day one**, including `noUncheckedIndexedAccess`: there is no legacy code to migrate, so loosening later is cheaper than tightening.

## Still open

- **How skill scripts run once installed.** An installed skill is a copy without `node_modules`, so `tsx` is not there, which contradicts *No build step* above for anyone outside a checkout.
  One candidate: skill scripts run as `node script.ts` with Node's built-in type stripping, which needs dependency-free scripts in erasable-only TypeScript (no `enum`, no parameter properties), while `bin/` keeps `tsx`.
  Decide it before the first skill that ships a script.

Picking an open one unilaterally mid-task is the failure this section exists to prevent, so list a choice here as soon as it is known to be pending.
