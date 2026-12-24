# Log

Choices made while building, open to revisiting at review.

## Conventions and lint rules

- **The parameter rule skips a function whose type is set elsewhere**: one passed to a call, or one whose variable, property or return type is declared.
  If that type is ours, the rule reports it where it is written.
  The gap is a function passed inline to a generic helper that hands it straight back, which nothing reports.
- **`id-length` ignores the names TypeScript adds**, such as type parameters and interface members, so a `no-restricted-syntax` selector covers those.
- **The refused abbreviations** are the seven the plan named and 25 more found among the names now in the code, each refused capitalised too.
- **The author's fuller conventions were read after the first draft**, and what applies here was added.
  Left out: rules for HTTP, databases, logging and frontends, which this code has none of.

## The result module

- **`bin/` imports neverthrow itself**, not a copy of our module.
  The copies exist because an installed skill has no `node_modules`; `bin/` only ever runs from a checkout, and the interface is the same.
