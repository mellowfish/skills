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

## File names, names and parameters

- **Renames went through the TypeScript language service**, with every identifier checked to resolve to the same declaration before and after.

- **`seam.test.ts` names `harness/claudeCode` without the extension**, so a search for `claude-code.ts` missed it and the test would have passed whatever it found; it now has the new name.

- **An options bag after other parameters is flattened into them.**
  Where the function passes the bag on whole, or a field shares a name with a local, it is gathered again as `...options`.

- **One signature is exempt**: the comparator `byDepthThenName` in `planning.ts` disables the parameter rule on its line.

- **Kept as they are**: `io`, `oid`, `gh`, and `Ms` as a suffix, such as `settleMs`.

- **The saved files' modules are `watchFile.ts` and `selfReapJob.ts`**, and the checks both use are in `shape.ts`.

- **The reaper's `notReaped` is added to the job file as it stands**, without migrating the rest, so an older command waiting on it still reads its own shape.

- **A job file that is gone or half-readable no longer crashes the waiting command**: gone means reaped, and one it cannot read counts as no answer yet.

- **The reaper takes its session's name from the job's file name**, so it can say which session a job it cannot read was for.

- **Checked by hand:** the renamed fence hook, loaded from the marketplace entry in a real session, recorded a probe and stopped a `code-reviewer` writing outside its run.
  Help, `list` and `list --json` printed the same as before the renames, and no message changed.

## The result module

- **`bin/` imports neverthrow itself**, not a copy of our module.
  The copies exist because an installed skill has no `node_modules`; `bin/` only ever runs from a checkout, and the interface is the same.

- **The signatures are compared as text**, parsed from neverthrow's type file with parameter and type parameter names numbered, instead of by assignability.
  neverthrow's classes carry async methods ours lack, so the two types never match as a whole, and a check in one direction lets a loosened signature through.

- **`Result.combine`'s return type is written more simply than neverthrow's**, whose version is some forty lines of recursive types.
  A tuple and a list are checked to infer the same as neverthrow's.
  For an empty literal list neverthrow infers `unknown[]` and ours `never[]`, which nothing here relies on.

- **The lint rule reads types**, so linting now loads the TypeScript project and takes about twice as long, some six seconds.
  It also covers a callback that returns a `Result` to a caller ignoring it, as `forEach` does, and refuses `void` as a way out.

- **`no-redeclare` is off for TypeScript**: it reports overloads, and a type sharing a value's name, as duplicates, and the compiler already checks real ones.

- **`planning` gained a `MAINTAINING.md`**, to hold what the module is and neverthrow's notice.
