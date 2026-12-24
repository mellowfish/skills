# The result module

**Goal:** a `Result` that anyone who knows neverthrow can already use, and that can't quietly drift from it.

## Deliverables

- [ ] `result.ts`: `ok`, `err`, `Ok`, `Err`, `Result`, `fromThrowable`, `safeTry`, and the synchronous methods the code uses.
  Start from `map`, `mapErr`, `andThen`, `orElse`, `match`, `isOk`, `isErr`, `unwrapOr` and `Result.combine`.
- [ ] A one-line header comment, with the detail in `.ai/stack.md` for us and each skill's `MAINTAINING.md` for others: this is neverthrow's interface, which version, what is left out, and the rule in decision 0002.
  It carries neverthrow's MIT notice if any of its source or types are copied.
- [ ] neverthrow as a dev dependency, used by `bin/` directly and by the tests:
  - one behaviour suite run against both modules;
  - a type test that our signatures match its own.
- [ ] One copy each in `branch-review`, `planning` and `spawn`, with a test that they are identical.
- [ ] A lint rule against ignoring a returned `Result`.
  A dropped `Err` is silent where a throw was not, and in `reap` that could delete work after a failed check.
- [ ] `.ai/conventions.md` says when to return a `Result` and when to throw, and `.ai/stack.md` records why the module is ours.

## When to use which

- **Return a `Result`** for a refusal the person can act on, or an outcome the caller branches on.
- **Never write a union by hand where a `Result` belongs**, such as `{ ok: true } | { ok: false; reason }`, in new code as much as in converted code.
- **Throw** for what nobody handles, such as a missing binary or an unreadable disk; [the review calibration](../../../.ai/review-calibration.md) already says to let those throw.
- **Errors are typed objects** with a `reason` code, not strings, so no caller parses a message to learn what happened.
- **Chain with `andThen`** when each step needs only the last one's value; use `safeTry` when a step needs several earlier ones, instead of nesting.

## Done when

Both suites pass, changing a signature in `result.ts` fails the type test, and the lint rule has tests.
