# Renamed keys are migrated, and changed files get a version

When a cleanup renames a key in a file a script writes, the script reads the old shape too and migrates it.
Old keys are neither kept forever for compatibility nor dropped without a migration.
A file gets a schema version as its shape changes, so a later breaking change has something to test.

**Why:** installed copies have these files on disk already, and the version makes future breaking changes manageable.
