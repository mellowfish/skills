import { readFileSync } from "node:fs";
import {
  Err as NeverthrowErr,
  Ok as NeverthrowOk,
  Result as NeverthrowResult,
  err as neverthrowErr,
  fromThrowable as neverthrowFromThrowable,
  ok as neverthrowOk,
  safeTry as neverthrowSafeTry,
} from "neverthrow";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  Err,
  Ok,
  Result,
  err,
  fromThrowable,
  ok,
  safeTry,
} from "../skills/spawn/scripts/lib/result";

const COPIES = [
  "skills/branch-review/scripts/lib/result.ts",
  "skills/planning/scripts/result.ts",
  "skills/spawn/scripts/lib/result.ts",
];

const ours = { Err, Ok, Result, err, fromThrowable, ok, safeTry };
const neverthrow = {
  Err: NeverthrowErr,
  Ok: NeverthrowOk,
  Result: NeverthrowResult,
  err: neverthrowErr,
  fromThrowable: neverthrowFromThrowable,
  ok: neverthrowOk,
  safeTry: neverthrowSafeTry,
} as unknown as typeof ours;

const refuseToRun = (): never => {
  throw new Error("This should not have been called.");
};

it("is the same file in every skill", () => {
  const [first, ...others] = COPIES.map((file) => readFileSync(file, "utf8"));
  for (const other of others) expect(other).toBe(first);
});

describe.each([
  { name: "our module", module: ours },
  { name: "neverthrow", module: neverthrow },
])("$name", ({ module }) => {
  const good = (): Result<number, string> => module.ok(2);
  const bad = (): Result<number, string> => module.err("BROKEN");

  it("builds each kind around what it was given", () => {
    expect(module.ok(2)).toBeInstanceOf(module.Ok);
    expect(module.ok(2).value).toBe(2);
    expect(module.ok().value).toBeUndefined();
    expect(module.err("BROKEN")).toBeInstanceOf(module.Err);
    expect(module.err("BROKEN").error).toBe("BROKEN");
    expect(module.err().error).toBeUndefined();
  });

  it("says which kind it is", () => {
    expect([good().isOk(), good().isErr()]).toEqual([true, false]);
    expect([bad().isOk(), bad().isErr()]).toEqual([false, true]);
  });

  it("changes only a value with `map`", () => {
    expect(good().map((value) => value + 1)).toEqual(module.ok(3));
    expect(bad().map(refuseToRun)).toEqual(module.err("BROKEN"));
  });

  it("changes only an error with `mapErr`", () => {
    expect(good().mapErr(refuseToRun)).toEqual(module.ok(2));
    expect(bad().mapErr((error) => error.length)).toEqual(module.err(6));
  });

  it("carries on from a value with `andThen`", () => {
    expect(good().andThen((value) => module.ok(value * 2))).toEqual(module.ok(4));
    expect(good().andThen(() => module.err("LATER"))).toEqual(module.err("LATER"));
    expect(bad().andThen(refuseToRun)).toEqual(module.err("BROKEN"));
  });

  it("recovers from an error with `orElse`", () => {
    expect(good().orElse(refuseToRun)).toEqual(module.ok(2));
    expect(bad().orElse((error) => module.ok(error.length))).toEqual(module.ok(6));
    expect(bad().orElse(() => module.err("LATER"))).toEqual(module.err("LATER"));
  });

  it("falls back only for an error with `unwrapOr`", () => {
    expect(good().unwrapOr(9)).toBe(2);
    expect(bad().unwrapOr(9)).toBe(9);
  });

  it("runs only the matching side of `match`", () => {
    expect(good().match((value) => value + 1, refuseToRun)).toBe(3);
    expect(bad().match(refuseToRun, (error) => error.length)).toBe(6);
  });

  it("lets a callback's own throw through", () => {
    expect(() => good().map(refuseToRun)).toThrow("should not have been called");
    expect(() => good().andThen(refuseToRun)).toThrow("should not have been called");
  });

  describe("fromThrowable", () => {
    const parse = module.fromThrowable(
      (text: string) => JSON.parse(text) as unknown,
      () => "NOT_JSON"
    );

    it("returns what the function returned", () => {
      expect(parse("[1]")).toEqual(module.ok([1]));
    });

    it("returns the error made from what was thrown", () => {
      expect(parse("[1")).toEqual(module.err("NOT_JSON"));
    });

    it("returns what was thrown when nothing maps it", () => {
      const thrown = new Error("as is");
      const attempt = module.fromThrowable(() => {
        throw thrown;
      });
      expect(attempt()).toEqual(module.err(thrown));
    });
  });

  describe("safeTry", () => {
    it("hands each value to the next step", () => {
      const sum = module.safeTry(function* () {
        const left = yield* good();
        const right = yield* good();
        return module.ok(left + right);
      });
      expect(sum).toEqual(module.ok(4));
    });

    it("stops at the first error", () => {
      let reached = false;
      const outcome = module.safeTry(function* () {
        const value = yield* bad();
        reached = true;
        return module.ok(value);
      });
      expect(outcome).toEqual(module.err("BROKEN"));
      expect(reached).toBe(false);
    });

    it("returns an error the body returns", () => {
      const outcome = module.safeTry(function* () {
        yield* good();
        return module.err("LATER");
      });
      expect(outcome).toEqual(module.err("LATER"));
    });
  });

  describe("Result.combine", () => {
    it("gathers every value in order", () => {
      const combined = module.Result.combine([module.ok(1), module.ok("two")]);
      expect(combined).toEqual(module.ok([1, "two"]));
      expect(module.Result.combine([])).toEqual(module.ok([]));
    });

    it("returns the first error", () => {
      const results = [module.ok(1), module.err("FIRST"), module.err("SECOND")];
      expect(module.Result.combine(results)).toEqual(module.err("FIRST"));
    });
  });
});

describe("the type `Result.combine` infers", () => {
  it("is neverthrow's for a tuple", () => {
    const combined = Result.combine([ok<number, "ONE">(1), ok<string, "TWO">("two")]);
    const theirs = NeverthrowResult.combine([
      neverthrowOk<number, "ONE">(1),
      neverthrowOk<string, "TWO">("two"),
    ]);
    expectTypeOf(combined).toEqualTypeOf<Result<[number, string], "ONE" | "TWO">>();
    expectTypeOf(theirs).toEqualTypeOf<NeverthrowResult<[number, string], "ONE" | "TWO">>();
  });

  it("is neverthrow's for a list", () => {
    const list: Result<number, "ONE">[] = [];
    const theirList: NeverthrowResult<number, "ONE">[] = [];
    expectTypeOf(Result.combine(list)).toEqualTypeOf<Result<number[], "ONE">>();
    expectTypeOf(NeverthrowResult.combine(theirList)).toEqualTypeOf<
      NeverthrowResult<number[], "ONE">
    >();
  });
});
