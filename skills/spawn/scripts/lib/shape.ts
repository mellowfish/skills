import { type Result, err, fromThrowable, ok } from "../shared/result.ts";

type Check<Value> = (value: unknown) => value is Value;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isString = (value: unknown): value is string => typeof value === "string";
export const isNumber = (value: unknown): value is number => typeof value === "number";

export const isOneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): value is T =>
    values.some((allowed) => allowed === value);

export const isOptional =
  <T>(check: Check<T>) =>
  (value: unknown): value is T | undefined =>
    value === undefined || check(value);

export const isListOf =
  <T>(check: Check<T>) =>
  (value: unknown): value is T[] =>
    Array.isArray(value) && value.every(check);

/** Every field of `T` needs a check here, so a field added to the type cannot be forgotten. */
export const hasShape =
  <T extends object>(checks: { [Key in keyof T]-?: Check<T[Key]> }) =>
  (value: unknown): value is T =>
    isRecord(value) &&
    Object.entries<Check<unknown>>(checks).every(([key, check]) => check(value[key]));

/** Files from before versions existed are version 1. */
export const versionOf = (saved: Record<string, unknown>): unknown =>
  saved.version === undefined ? 1 : saved.version;

export interface BadJson {
  reason: "NOT_JSON" | "WRONG_SHAPE";
}

export const parseJson = fromThrowable(
  (text: string): unknown => JSON.parse(text),
  (): BadJson => ({ reason: "NOT_JSON" })
);

export const decodeJson = <T>({ text, is }: { text: string; is: Check<T> }): Result<T, BadJson> =>
  parseJson(text).andThen((value): Result<T, BadJson> =>
    is(value) ? ok(value) : err({ reason: "WRONG_SHAPE" })
  );
