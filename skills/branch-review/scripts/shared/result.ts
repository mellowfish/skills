// A copy of `lib/skill-safe/result.ts`: edit that, then run `npm run sync`.

// neverthrow's interface, synchronous part: add only what neverthrow has.
// Its notice is in the `MAINTAINING.md` of each skill that carries this.

type InferOkTypes<T> = T extends Result<infer Value, unknown> ? Value : never;
type InferErrTypes<T> = T extends Result<unknown, infer Failure> ? Failure : never;

type CombineResults<T extends readonly Result<unknown, unknown>[]> = Result<
  { [Index in keyof T]: InferOkTypes<T[Index]> },
  InferErrTypes<T[number]>
>;

export type Result<Value, Failure> = Ok<Value, Failure> | Err<Value, Failure>;

export class Ok<Value, Failure> {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }

  isOk(): this is Ok<Value, Failure> {
    return true;
  }

  isErr(): this is Err<Value, Failure> {
    return false;
  }

  map<Mapped>(change: (value: Value) => Mapped): Result<Mapped, Failure> {
    return ok(change(this.value));
  }

  mapErr<Mapped>(_change: (error: Failure) => Mapped): Result<Value, Mapped> {
    return ok(this.value);
  }

  andThen<Next extends Result<unknown, unknown>>(
    next: (value: Value) => Next
  ): Result<InferOkTypes<Next>, InferErrTypes<Next> | Failure>;
  andThen<NextValue, NextFailure>(
    next: (value: Value) => Result<NextValue, NextFailure>
  ): Result<NextValue, Failure | NextFailure>;
  andThen<NextValue, NextFailure>(
    next: (value: Value) => Result<NextValue, NextFailure>
  ): Result<NextValue, Failure | NextFailure> {
    return next(this.value);
  }

  orElse<Next extends Result<unknown, unknown>>(
    _next: (error: Failure) => Next
  ): Result<InferOkTypes<Next> | Value, InferErrTypes<Next>>;
  orElse<NextValue, NextFailure>(
    _next: (error: Failure) => Result<NextValue, NextFailure>
  ): Result<NextValue | Value, NextFailure>;
  orElse<NextValue, NextFailure>(
    _next: (error: Failure) => Result<NextValue, NextFailure>
  ): Result<NextValue | Value, NextFailure> {
    return ok(this.value);
  }

  unwrapOr<Fallback>(_fallback: Fallback): Value | Fallback {
    return this.value;
  }

  match<FromValue, FromError = FromValue>(
    onOk: (value: Value) => FromValue,
    _onErr: (error: Failure) => FromError
  ): FromValue | FromError {
    return onOk(this.value);
  }

  // eslint-disable-next-line require-yield
  *[Symbol.iterator](): Generator<Err<never, Failure>, Value> {
    return this.value;
  }
}

export class Err<Value, Failure> {
  readonly error: Failure;

  constructor(error: Failure) {
    this.error = error;
  }

  isOk(): this is Ok<Value, Failure> {
    return false;
  }

  isErr(): this is Err<Value, Failure> {
    return true;
  }

  map<Mapped>(_change: (value: Value) => Mapped): Result<Mapped, Failure> {
    return err(this.error);
  }

  mapErr<Mapped>(change: (error: Failure) => Mapped): Result<Value, Mapped> {
    return err(change(this.error));
  }

  andThen<Next extends Result<unknown, unknown>>(
    _next: (value: Value) => Next
  ): Result<InferOkTypes<Next>, InferErrTypes<Next> | Failure>;
  andThen<NextValue, NextFailure>(
    _next: (value: Value) => Result<NextValue, NextFailure>
  ): Result<NextValue, Failure | NextFailure>;
  andThen<NextValue, NextFailure>(
    _next: (value: Value) => Result<NextValue, NextFailure>
  ): Result<NextValue, Failure | NextFailure> {
    return err(this.error);
  }

  orElse<Next extends Result<unknown, unknown>>(
    next: (error: Failure) => Next
  ): Result<InferOkTypes<Next> | Value, InferErrTypes<Next>>;
  orElse<NextValue, NextFailure>(
    next: (error: Failure) => Result<NextValue, NextFailure>
  ): Result<NextValue | Value, NextFailure>;
  orElse<NextValue, NextFailure>(
    next: (error: Failure) => Result<NextValue, NextFailure>
  ): Result<NextValue | Value, NextFailure> {
    return next(this.error);
  }

  unwrapOr<Fallback>(fallback: Fallback): Value | Fallback {
    return fallback;
  }

  match<FromValue, FromError = FromValue>(
    _onOk: (value: Value) => FromValue,
    onErr: (error: Failure) => FromError
  ): FromValue | FromError {
    return onErr(this.error);
  }

  *[Symbol.iterator](): Generator<Err<never, Failure>, Value> {
    yield this as unknown as Err<never, Failure>;
    return this as unknown as Value;
  }
}

export function ok<Value, Failure = never>(value: Value): Ok<Value, Failure>;
export function ok<Value extends void = void, Failure = never>(value: void): Ok<void, Failure>;
export function ok<Value, Failure = never>(value: Value): Ok<Value, Failure> {
  return new Ok(value);
}

export function err<Value = never, Failure extends string = string>(
  error: Failure
): Err<Value, Failure>;
export function err<Value = never, Failure = unknown>(error: Failure): Err<Value, Failure>;
export function err<Value = never, Failure extends void = void>(error: void): Err<Value, void>;
export function err<Value = never, Failure = unknown>(error: Failure): Err<Value, Failure> {
  return new Err(error);
}

export function fromThrowable<Throwing extends (...args: readonly any[]) => any, Failure>(
  throwing: Throwing,
  toError?: (thrown: unknown) => Failure
): (...args: Parameters<Throwing>) => Result<ReturnType<Throwing>, Failure> {
  return (...args) => {
    try {
      return ok(throwing(...args));
    } catch (thrown) {
      return err(toError ? toError(thrown) : (thrown as Failure));
    }
  };
}

export function safeTry<Value, Failure>(
  body: () => Generator<Err<never, Failure>, Result<Value, Failure>>
): Result<Value, Failure>;
export function safeTry<
  Yielded extends Err<never, unknown>,
  Returned extends Result<unknown, unknown>,
>(
  body: () => Generator<Yielded, Returned>
): Result<InferOkTypes<Returned>, InferErrTypes<Yielded> | InferErrTypes<Returned>>;
export function safeTry<Value, Failure>(
  body: () => Generator<Err<never, Failure>, Result<Value, Failure>>
): Result<Value, Failure> {
  return body().next().value;
}

function combine<T extends readonly [Result<unknown, unknown>, ...Result<unknown, unknown>[]]>(
  results: T
): CombineResults<T>;
function combine<T extends readonly Result<unknown, unknown>[]>(results: T): CombineResults<T>;
function combine(results: readonly Result<unknown, unknown>[]): Result<unknown[], unknown> {
  const values: unknown[] = [];
  for (const result of results) {
    if (result.isErr()) return err(result.error);
    values.push(result.value);
  }
  return ok(values);
}

export const Result = { combine };
