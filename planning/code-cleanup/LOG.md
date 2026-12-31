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

## `bin/`, `branch-review` and `planning` logic

- **Refusals are one table of messages, and the error type is derived from it** (`errorTable.ts` and `refusal.ts`), instead of a union and a `switch` kept in step by hand.
  Small sets, as in `planning` and `bin/`, stay a union and a `switch`.

- **`prepare.ts` became nine files**, one per thing it finds out, with `plan.ts` calling them in order and `runDirectory.ts` doing all the writing.

- **The write fence returns a `Result` too**, so the hook loads two more small files on each write.

- **The checks a script makes are still lists of problems**, in `validateAreas` and `checkMarketplace`: they are its answer, not a failure to do its job.

- **`max-lines-per-function` is 40**, not counting blank lines and comments, and is off for tests, and for `spawn` until it is split.

- **What differs from before:**
  - a marketplace file that is missing, not JSON or the wrong shape gets a sentence and exit code 2, not a stack trace;
  - when `gh` leaves out a pull request's head or base, `prepare` says so before checking the current branch, not after.

- **Checked by hand:** the old and new scripts, run on the same scratch repos, gave the same output, exit codes and files: every `branch-review` subcommand and most refusals, 158 write-fence inputs, the work-items generator on good and malformed tables, and the `bin/` checks on a repo with something wrong for each to find.

- **For `spawn`:** a comparison like that one is worth writing before the code changes, and the tests need only a pair of helpers, one that unwraps a success and one that returns a refusal's message.

## `spawn` logic

- **The account map, the roots and the roster are read once, in `context.ts`**, instead of wherever a function wanted them.
  Reading them returns a `Result`, and passing that through every lookup would have put a `Result` on nearly every function in the skill.

- **The roster became a class** holding what it read; a write starts from the file again, so two runs at once don't undo each other.

- **Reasons that never reach the CLI are in the same table**: why a pass skips a session, why `reap` keeps a branch or a worktree, why a job file is refused.
  The words are said in several places, but each reason has one message.

- **The prefix guard on worktree sessions still throws**, as does an account name the map lacks once it has been resolved: only a bug gets there.

- **`primary.ts`, `worktree.ts` and `worktreeSupport.ts` are gone**, split by what they do, and the Claude Code harness is a module per concern.
  The seam test now refuses any import from `harness/` but its index.

- **What differs from before:**
  - a malformed roots, roster or names file stops every verb that needs the machine, where some, such as `stop` by path, never got as far as reading it;
  - a roster line whose `session`, `name` or `account` is not text is refused as malformed;
  - the keys of a `list --json` row come in another order.

- **Checked by comparison:** the old and new code, run in one process on the tests' fake machine, gave the same output, exit codes, saved files and state-changing commands for 334 commands, most refusals among them.
  It caught one slip the tests did not, the roster's order after a write, which now has a test.

- **Checked against real sessions** on Claude Code 2.1.358, on a private tmux server with a roster of its own: start, list, restart, stop, resume with the conversation carried over, `reap` refusing an unregistered session and keeping unsaved work, and `reap --self` from inside the session.
  It ran in throwaway worktrees of this repo, because Claude asked for trust in a scratch repo.
  No bulk verb was run for real, nor the watcher.

- **Found on the way, and older than this work:** the trust warning says nothing for a repo inside another trusted one, though Claude asks there ([fact 16](../../skills/spawn/references/environment-facts.md)).
  Not fixed, since one case doesn't show where Claude stops looking.

## Folders for the scripts

- **`lib/` keeps only general-purpose code**, and the rest moved into folders beside it, not under it: `config.ts` and `runDirectory.ts` find files relative to their own folder, so a sibling keeps those paths working.
- **The seam test reads every folder now**; it listed only the top of `lib/`, so after the move it would have passed while checking almost nothing.
- **Found on the way, and older than this work:** run from a deleted folder, `sessions list` showed every running session's status as unknown, because the calls it makes failed there.
  It now runs from the home folder instead, and refuses a relative path.
  `reap` also ends with a `cd` line when it was run from inside the worktree it removed; a command cannot move the shell that ran it.

## The shared library

- **A manifest is a plain list of file names**, and a skill without one shares nothing.
  Taking a manifest away therefore removes the skill's `scripts/shared/`.
- **The sync refuses a library file that imports anything but Node's built-ins, as `node:…`, or a neighbour**, so the rule that the library stands alone is checked, not only written down.
- **A folder with anything wrong in it is removed and written afresh**, so one replaced by a symlink to the library is never written through.
- **Prettier skips the copies**, so nothing but the sync decides what they hold.
- **`lib/skill-safe/` has a `tsconfig.json` of its own**, extending the skills' one, because ESLint looks for the nearest config to each file.
- **`bin/lib/json.ts` holds the JSON reading** the marketplace check had and the sync needs too.

## CI

- **The checks that never write are one script, `checks`**, which `validate` and `validate:check` share, so a new check cannot reach one and miss the other.
- **The oldest supported Node gets only the skills' tests**, since `bin/` and the dev tooling need the newer one.
- **Checked in Linux containers**, from a clean clone and as an ordinary user: both jobs passed, and `validate:check` failed on an edited copy and on an unformatted file.
