import { join } from "node:path";
import { meta, parseForESLint } from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import type { Rule } from "eslint";
import { describe, it } from "vitest";
import { noIgnoredResult } from "./noIgnoredResult";

RuleTester.describe = describe;
RuleTester.it = it;

const ROOT = join(import.meta.dirname, "..", "..");

const tester = new RuleTester({
  languageOptions: {
    parser: { meta, parseForESLint },
    parserOptions: {
      projectService: { allowDefaultProject: ["*.ts"] },
      tsconfigRootDir: ROOT,
    },
  },
});

const DECLARATIONS = `
  import { ok } from "./skills/spawn/scripts/lib/result";
  import type { Result } from "./skills/spawn/scripts/lib/result";
  declare function remove(name: string): Result<number, string>;
  declare function log(text: string): void;
  declare function each(options: { onName: (name: string) => void }): void;
  declare function collect(options: { onName: (name: string) => unknown }): void;
  declare const names: string[];
  declare const ready: boolean;
`;

const inFile = ({ name, code }: { name: string; code: string }) => ({
  name,
  code: `${DECLARATIONS}\n${code}`,
  filename: join(ROOT, "example.ts"),
});

const refused = ({ messageId, ...example }: { name: string; code: string; messageId: string }) => ({
  ...inFile(example),
  errors: [{ messageId }],
});

tester.run("no-ignored-result", noIgnoredResult as unknown as Rule.RuleModule, {
  valid: [
    { name: "one kept in a variable", code: 'export const removed = remove("one");' },
    { name: "one assigned later", code: 'export let last = remove("one"); last = remove("two");' },
    { name: "one returned", code: 'export const again = () => remove("one");' },
    { name: "one matched", code: 'remove("one").match(String, log);' },
    { name: "one unwrapped by `safeTry`", code: 'export function* go() { yield* remove("one"); }' },
    { name: "a call that returns nothing", code: 'log("one");' },
    { name: "a callback whose return is used", code: "export const all = names.map(remove);" },
    { name: "a callback that returns nothing", code: "names.forEach((name) => log(name));" },
    { name: "a caller that may use the return", code: "collect({ onName: remove });" },
  ].map(inFile),

  invalid: [
    ...[
      { name: "one never looked at", code: 'remove("one");' },
      { name: "a chain that ends in one", code: 'remove("one").mapErr(log);' },
      { name: "one behind a condition", code: 'ready && remove("one");' },
      { name: "one in a ternary", code: 'ready ? remove("one") : log("no");' },
      { name: "one thrown away with `void`", code: 'void remove("one");' },
      { name: "a list of them", code: "names.map(remove);" },
      { name: "neverthrow's own", code: 'import { err } from "neverthrow"; err("NO");' },
    ].map((example) => refused({ ...example, messageId: "ignored" })),

    ...[
      { name: "a lambda given to `forEach`", code: "names.forEach((name) => remove(name));" },
      { name: "a function named to `forEach`", code: "names.forEach(remove);" },
      { name: "a lambda in named parameters", code: "each({ onName: (name) => remove(name) });" },
      { name: "a function named in named parameters", code: "each({ onName: remove });" },
      {
        name: "a function passed by a shorthand property",
        code: "const onName = remove; each({ onName });",
      },
    ].map((example) => refused({ ...example, messageId: "ignoredByCaller" })),
  ],
});
