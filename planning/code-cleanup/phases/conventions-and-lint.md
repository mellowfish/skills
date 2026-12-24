# Conventions and lint rules

**Goal:** settle the rules in writing and in ESLint before any code moves, so later phases have something to be checked against.

## Deliverables

- [ ] `.ai/conventions.md` states the naming, parameter and saved-file rules, the conventions in decision 0004 and the comment rule in 0005.
- [ ] No single-letter names anywhere, lambdas included; ESLint's `id-length`, with `_` allowed.
- [ ] The repo's own abbreviations refused by name with `id-denylist`: `ctx`, `cfg`, `sess`, `wt`, `br`, `accts`, `reg` and the rest found while renaming.
  Common short words stay: `args`, `argv`, `env`, `dir`, `pid`, `cwd`.
- [ ] A local ESLint rule for one positional parameter, with tests, covering the exceptions in decision 0001.
  Written here from the decision, with no private package behind it.
- [ ] ESLint refuses default exports outside config files, and a test or rule refuses a TypeScript file name that isn't camelCase.
- [ ] The rules are off for folders not yet converted, in one list in `eslint.config.js` that phase 2 empties.

## Done when

`npm run validate` passes, and a test shows each rule catching a violation and allowing each exception.
