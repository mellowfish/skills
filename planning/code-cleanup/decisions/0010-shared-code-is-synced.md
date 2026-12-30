# Shared code lives in one library and is synced into the skills

Code that several skills need has one original, in `lib/skill-safe/`.
Each skill lists what it uses in a manifest, and a script copies those files into its `scripts/shared/`; the copies are committed.

**Why copies at all:** an installed skill has no `node_modules`, and its folder can be copied on its own, so it can import neither a package nor a file outside itself.

**Why one fixed folder in each skill:** everything in it belongs to the script, so a stray file is easy to spot, and the library's own relative imports still work in the copy.
The manifest then needs no destination paths.

**`validate` runs the sync, not only the check**, so it overwrites an edit made to a copy.
Checking only was considered, to protect such an edit, and turned down: agents do the editing here, so a plain warning in the always-loaded context is enough.
CI runs the check, since it can't commit a fix.
