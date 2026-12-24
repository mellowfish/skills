# One positional parameter, or one object

A function takes one positional parameter, or one object of named parameters.
That includes constructors, methods and callback types.
A looser limit, objects only from three parameters up, was proposed and turned down.

**Why:** it is the author's own standing convention for TypeScript, and this repo follows it like the rest of their code.

What it means in practice:

- An options bag after a positional parameter counts as a second one: `run({ command, args, cwd })`, not `run(command, args, { cwd })`.
- An argument that is already one domain object stays positional.
- A list of one type ending in a rest parameter is fine.
- A signature someone else chose keeps its shape: a callback handed to a library, a `sort` comparator, and `result.ts`, which mirrors neverthrow's (0002).
