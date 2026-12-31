# planning — maintainer notes

For whoever is changing this skill or its generator, not for a session writing a plan; what the skill does and how to adopt it are in the [README](README.md).

## The `Result` module

[`scripts/shared/result.ts`](scripts/shared/result.ts) is the synchronous part of [neverthrow](https://github.com/supermacro/neverthrow) 8.2.0's interface: the same names, signatures and behaviour, so anyone who knows the package can already use it.

- **It is a copy because an installed skill has no `node_modules`**, and most of the package is for async code these scripts don't have.
- **Left out:** everything async, `andTee`, `orTee`, `andThrough`, `combineWithAllErrors`, `safeUnwrap`, the `_unsafeUnwrap` pair, and `Result.fromThrowable`, which is exported on its own.
- **A method neverthrow has is added under its name when it is needed; one it doesn't have is never added.**
- **Never edit it here.** Everything in [`scripts/shared/`](scripts/shared) is a copy, since a skill folder can be copied on its own.
  The original is in [`lib/skill-safe/`](../../lib/skill-safe), [`shared.json`](shared.json) lists what this skill takes, and `npm run sync` in the repo writes the copies.
  The tests beside the original fail when a signature stops matching neverthrow's.

Its types are adapted from neverthrow's, so that package's notice travels with it:

```text
MIT License

Copyright (c) 2019 Giorgio Delgado

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
