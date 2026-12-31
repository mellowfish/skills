# Conventions

Project-specific code rules.
The default agent behaviour still applies — this file only captures what is *specific* to this project.

This file grows as calls get made.
An empty section is honest; an invented one is not.

ESLint enforces the rules marked *(lint)*.

## Names

- **Every name reads as a word** *(lint)*: no single letters, lambdas included, and no abbreviations of our own such as `ctx` or `cfg`.
  `_` marks a value that is not used, and short forms everybody knows stay: `args`, `argv`, `env`, `dir`, `pid`, `cwd`.
  A type parameter on its own may be `T`; where there are several, each gets a descriptive name.
  Another abbreviation found in the code joins the list in `eslint.config.js`.
- **TypeScript file names are camelCase** *(lint)*: `selfReap.ts`, `checkDocLinks.test.ts`.
  Skill folders and the markdown in them keep their own naming.
- **Reason codes are `SCREAMING_SNAKE_CASE`**: `ACCOUNT_UNKNOWN`, not `account-unknown`.
  That covers error and failure reasons, even ones only printed or logged, not every fixed string.

## Functions and modules

- **A function takes one positional parameter, or one object of named parameters** *(lint)*, constructors, methods and callback types included.
  - An options bag after a positional parameter counts as a second one: `run({ command, args, cwd })`, not `run(command, args, { cwd })`.
  - An argument that is already one domain object stays positional.
  - A list of one type ending in a rest parameter is fine: `(first: string, ...others: string[])`.
  - A signature someone else chose keeps its shape, such as a `sort` comparator, a callback handed to a library, or a function mirroring a library's own.
    The rule sees that for a function passed to a call or given a declared type; anywhere else, disable it on that line and say whose signature it is.
- **A type predicate that needs several parameters** becomes a function returning the narrowed value or `null`, since `value is Type` can narrow only a positional parameter.
- **Named exports and imports only** *(lint)*, Node's built-ins included: `import { join } from "node:path"`.
  The exceptions are a tool's config file that must export a default, and a package that offers nothing but one.
  The lint cannot tell what a package offers, so check before importing its default.
- **Import another folder's code through its `index.ts`** when it has one: what the index leaves out is internal on purpose.
  A test of one of those internals imports its file directly.
- **A function is at most 40 lines** *(lint)*, blank lines and comments not counted; tests are exempt, and so is `spawn`'s fake machine.
- **A skill's `scripts/lib/` holds only general-purpose code**, the kind another skill could use.
  Everything else sits beside it, in a folder named for the part of the tool it serves, and a file name doesn't repeat its folder's.
- **Never edit a file under a skill's `scripts/shared/`**: it is a copy, and the next `validate` overwrites it.
  Change the original in `lib/skill-safe/`, then run `npm run sync`.
  To share another file, move it there and list it in the `shared.json` of each skill that uses it.
- **Classes put public methods first**, then the private ones they rely on.
- **A fixed set of values is defined once**, and types, lookups and checks derive from it.
  Under `skills/` that is an `as const` list, since Node can't strip an `enum`; see `stack.md`.
  Behaviour that depends on the value is keyed by the same set, as in `Record<Status, …>`, so a new value nobody handled fails to compile.
- **A control character in a string is written as its escape**, `"\0"` and never the raw byte, which makes git treat the whole file as binary and show no diff.
  A file-writing tool can turn the escape into the byte, so check with `file <path>` after writing one: it should say text, not data.

## Failures

`Result` is neverthrow's: `bin/` imports the package, and each skill with scripts gets a copy of `lib/skill-safe/result.ts`, for the reason in `stack.md`.

- **Return a `Result`** for a refusal the person can act on, or an outcome the caller branches on.
  A union written by hand, such as `{ ok: true } | { ok: false; reason }`, is a `Result` that isn't one.
- **Throw** for what nobody handles, such as a missing binary or an unreadable disk.
- **An error is a typed object with a `reason` code**, never a string, so no caller reads a message to learn what happened.
- **An error becomes words in one place**, with one message per `reason`, so a reason nobody handled fails to compile; the script's entry picks the exit code.
  Where there are many, write a table of messages and derive the error type from it, as `refusal.ts` in `branch-review` and `spawn` does.
- **Chain with `andThen`** when each step needs only the last one's value, and use `safeTry` when a step needs several earlier ones.
- **A returned `Result` is never ignored** *(lint)*, whether by a bare call, `void`, or a callback whose caller ignores what it returns.
  One kept in a variable and never checked passes, if the variable is read at all.
  A `Result` is never a condition either *(lint)*: `if (check())` holds for a failure too.
- **`result.ts` gains only what neverthrow has**, under neverthrow's name.

## Files a script saves

Installed copies already have these files on disk, and an old process can still be running when an update lands.

- **Renaming a key means migrating the old shape**: neither keep the old key for good nor drop it unread.
- **A file gets a `version` when its shape changes**; one without a `version` is version 1.
- **Only the reader knows old shapes exist**: it validates, migrates, and hands on the current shape.
- **A version newer than the code knows is never guessed at.**

## Comments

**The default is no comment.**
Rename or split until the code says it; a diff should usually leave fewer comments than it found.

- **The exception is one line saying why**, never how, for something the names can't carry, such as another tool's surprising behaviour.
- **A longer explanation goes in the docs**, with that one line pointing at it if it helps.
  For a skill that is its own `MAINTAINING.md` or `references/`, never an `.ai/` file, which an installed copy doesn't have.
- **Never written:** section markers in a test, a list the code already gives, and what the code used to be or will become.
- **Cut an existing comment only after renaming and splitting its function**; until then it may be the only explanation there is.
