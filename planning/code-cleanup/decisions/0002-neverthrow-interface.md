# Our own result module, with neverthrow's exact interface

Expected failures are returned as a `Result` from a small module of our own, whose interface is [neverthrow](https://github.com/supermacro/neverthrow)'s wherever possible: same names, same signatures, same behaviour.
That is written down where people and agents will see it, so the module doesn't drift.

**Why the same interface:** to keep it looking standard.

**Why not the package:** an installed skill has no `node_modules`, so it would have to be vendored, and much of it is for async code the scripts don't have.

A method neverthrow has and we lack is added under neverthrow's name when it is needed; a method neverthrow doesn't have is never added.
