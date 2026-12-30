# The shared library

**Goal:** skills share code through one library, copied into each of them by a script, so no copy can drift from the original.

An installed skill has no `node_modules`, and its folder can be copied on its own, so shared code has to sit inside every skill that uses it.
Today `result.ts` has three copies, held together by a test that names them, and `errorTable.ts` has two that nothing compares.
[Decision 0010](../decisions/0010-shared-code-is-synced.md) has the pattern and why.

## Deliverables

- [ ] **`lib/skill-safe/`**, a flat folder holding the originals.
  - Its files follow the rules for skill scripts: Node's built-ins only, erasable TypeScript, relative imports that spell out `.ts`.
  - They import nothing of the repo's but each other.
  - The stricter `skills/tsconfig.json` settings and the lint rules for skills cover it.
    ESLint's exemption for `skills/**/result.ts` has to reach the original too.
  - Their tests sit beside them and are never copied.
- [ ] **A manifest per skill**, `skills/<name>/shared.json`, listing the library files the skill uses directly.
- [ ] **`bin/syncShared.ts`**, run as `npm run sync`:
  - it writes the listed files, and whatever library files those import, into the skill's `scripts/shared/`;
  - it owns that folder, so it removes anything there the manifest doesn't account for;
  - each copy opens with a line saying it is a copy and where the original is;
  - a manifest that is malformed, or names a file the library lacks, is refused with a sentence and exit code 2.
- [ ] **`npm run sync:check`** changes nothing, and names each copy that is missing, different or left over.
- [ ] **`validate` runs `sync`**, straight after `format`, so the copies come from formatted originals.
- [ ] **`result.ts` and `errorTable.ts` move in**, and about 60 files change where they import them from.
  `bin/result.test.ts` and `bin/resultSignatures.test.ts` move beside the original; the test that the copies are identical goes, since the sync covers it.
- [ ] **Docs:**
  - `.ai/conventions.md`, which is always loaded, says plainly never to edit a file under `scripts/shared/`: the next `validate` overwrites it, so change the original in `lib/skill-safe/` and sync.
  - `.ai/project.md` lists the new folder, `.ai/workflow.md` the new commands, and `.ai/stack.md` describes the library where it now describes `result.ts`'s copies.
  - Each skill's `MAINTAINING.md` points to the new path of its `result.ts`, and keeps neverthrow's notice, since that has to travel with the copy.

## What to know first

- Each skill's `scripts/lib/` now holds only its general-purpose files, so those are the candidates.
- Being there doesn't make a file ready to share: in `spawn`, `paths.ts` depends on the skill's config, and `git.ts` and `writeFile.ts` on `paths.ts`; in `branch-review`, `git.ts` and `github.ts` depend on its refusals.

## Not included

- Any change in what the shared code does.
- The small helpers both skills define, such as `shortSha`: they can move once the library exists, if sharing them earns its place.
- The git calls, which are a phase of their own.

## Done when

`validate` puts back a copy that was edited, deleted or left behind, `sync:check` fails on each of those, and a skill folder copied out of the repo on its own still runs.
