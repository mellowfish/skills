# Named imports everywhere

Named imports are used everywhere, Node's built-ins included: `import { join } from "node:path"`, not `import path from "node:path"`.
Importing a built-in whole was judged acceptable, but named imports are preferred.

A package that offers only a default export is still imported by it.
