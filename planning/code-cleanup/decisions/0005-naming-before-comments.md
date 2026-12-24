# Naming and decomposition before comments

Better names for functions, types and arguments, and smaller functions with well-named helpers, are the first line of defence; a comment is what is left when those can't say it.

- **Narration goes.** What the code does is said by its names.
- **A real "why" gets a short comment.**
- **A longer explanation goes in the docs**, when one is needed, with a pointer from the comment if that helps.
  For a skill that is its own `MAINTAINING.md` or `references/`, never an `.ai/` file, which an installed copy doesn't have.

**Why:** almost all narration can be replaced by better naming and decomposition.

So comments are cut after a function is renamed and split, not before: until then the comment may be the only thing explaining it.
