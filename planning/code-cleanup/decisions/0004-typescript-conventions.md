# The author's TypeScript conventions apply here

The author's standing TypeScript conventions apply to this repo, not only the parameter rule (0001).
They are written into `.ai/conventions.md` in full, since a reader here has no other copy.

**Why:** the repo is open source, so its code should follow them more strongly, not less.

The ones that bear on this code:

- **File names are camelCase**: `selfReap.ts`, `checkDocLinks.ts`.
  Skill folders and the markdown in them keep their own naming.
- **Named exports and imports only**, except a tool's config file that must export a default.
- **A type predicate with several parameters** becomes a function returning the narrowed value or `null`.
- **A fixed set of values is defined once**, and types, lookups and checks derive from it.
- **Reason codes are `SCREAMING_SNAKE_CASE`**: `ACCOUNT_UNKNOWN`, not `account-unknown`.
- **Classes put public methods first**, then the private ones they rely on.

Where this repo's runtime forces a difference, [`stack.md`](../../../.ai/stack.md) wins:

- Under `skills/`, relative imports spell out `.ts`, a folder's `index.ts` included, and a fixed set is an `as const` list, since Node can't strip an `enum`.
