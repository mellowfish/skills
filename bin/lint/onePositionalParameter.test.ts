import { meta, parseForESLint } from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import type { Rule } from "eslint";
import { describe, it } from "vitest";
import { onePositionalParameter } from "./onePositionalParameter";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: { meta, parseForESLint } } });
const errors = [{ messageId: "tooMany" }];

tester.run("one-positional-parameter", onePositionalParameter as unknown as Rule.RuleModule, {
  valid: [
    { name: "no parameters", code: "function now() {}" },
    { name: "one parameter", code: "function read(file: string) {}" },
    {
      name: "one object of named parameters",
      code: "function run({ command, cwd }: { command: string; cwd: string }) {}",
    },
    { name: "a rest parameter alone", code: "function join(...parts: string[]) {}" },
    {
      name: "a list of one type ending in a rest parameter",
      code: "function join(first: string, ...others: string[]) {}",
    },
    {
      name: "the same list, readonly",
      code: "function join(first: string, ...others: readonly string[]) {}",
    },
    {
      name: "the same list, spelled Array<>",
      code: "function join(first: string, ...others: Array<string>) {}",
    },
    { name: "a `this` parameter", code: "function read(this: Reader, file: string) {}" },
    { name: "a sort comparator", code: "names.sort((left, right) => left.localeCompare(right));" },
    { name: "a callback inside an argument", code: "walk({ onFile: (file, depth) => {} });" },
    { name: "a callback to a constructor", code: "new Promise((resolve, reject) => {});" },
    {
      name: "a function whose variable has a declared type",
      code: "const compare: Comparator = (left, right) => 0;",
    },
    {
      name: "a method of an object with a declared type",
      code: "const resolver: Resolver = { resolve(target, folder) {} };",
    },
    {
      name: "a function checked against a type",
      code: "const compare = ((left, right) => 0) satisfies Comparator;",
    },
    {
      name: "a function returned as a declared type",
      code: "function make(): Comparator { return (left, right) => 0; }",
    },
    {
      name: "a function an arrow returns as a declared type",
      code: "const make = (): Comparator => (left, right) => 0;",
    },
    {
      name: "a class field with a declared type",
      code: "class Sorter { compare: Comparator = (left, right) => 0; }",
    },
  ],
  invalid: [
    { name: "a function", code: "function run(command: string, cwd: string) {}", errors },
    {
      name: "an options bag after a positional parameter",
      code: "function run(command: string, { cwd }: { cwd: string }) {}",
      errors,
    },
    {
      name: "an optional second parameter",
      code: "function run(a: string, b?: string) {}",
      errors,
    },
    {
      name: "a default on the second parameter",
      code: "function run(a: string, b = 1) {}",
      errors,
    },
    { name: "an arrow function", code: "const run = (command, cwd) => {};", errors },
    { name: "a function expression", code: "const run = function (command, cwd) {};", errors },
    { name: "a constructor", code: "class Job { constructor(name, dir) {} }", errors },
    { name: "a method", code: "class Job { start(name, dir) {} }", errors },
    {
      name: "an abstract method",
      code: "abstract class Job { abstract start(a, b): void }",
      errors,
    },
    { name: "a method of an untyped object", code: "const job = { start(name, dir) {} };", errors },
    {
      name: "a method of an untyped constant object",
      code: "const job = { start(name, dir) {} } as const;",
      errors,
    },
    {
      name: "a callback type",
      code: "type OnFile = (file: string, depth: number) => void;",
      errors,
    },
    {
      name: "a callback type inside one parameter's type",
      code: "function walk(onFile: (file: string, depth: number) => void) {}",
      errors,
    },
    {
      name: "a method in an interface",
      code: "interface Job { start(name: string, dir: string): void }",
      errors,
    },
    { name: "a call signature", code: "interface Run { (a: string, b: string): void }", errors },
    {
      name: "a construct signature",
      code: "interface Make { new (a: string, b: string): Job }",
      errors,
    },
    { name: "a constructor type", code: "type Make = new (a: string, b: string) => Job;", errors },
    {
      name: "a type predicate",
      code: "function isIn(value: unknown, list: string[]): value is string { return true; }",
      errors,
    },
    { name: "an overload", code: "declare function run(a: string, b: string): void;", errors },
    {
      name: "a rest parameter of another type",
      code: "function run(command: Command, ...args: string[]) {}",
      errors,
    },
    { name: "an untyped rest parameter", code: "function run(command, ...args) {}", errors },
    { name: "a function called where it is written", code: "((a, b) => {})(1, 2);", errors },
    {
      name: "a function returned with no declared type",
      code: "function make() { return (left, right) => 0; }",
      errors,
    },
  ],
});
