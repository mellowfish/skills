import { readFileSync } from "node:fs";
import { type Result, fromThrowable } from "neverthrow";

export type JsonError =
  { reason: "UNREADABLE"; detail: string } | { reason: "NOT_JSON"; detail: string };

const detailOf = (thrown: unknown) => (thrown instanceof Error ? thrown.message : String(thrown));

const readText = fromThrowable(
  (file: string) => readFileSync(file, "utf8"),
  (thrown): JsonError => ({ reason: "UNREADABLE", detail: detailOf(thrown) })
);

const parseJson = fromThrowable(
  (text: string): unknown => JSON.parse(text),
  (thrown): JsonError => ({ reason: "NOT_JSON", detail: detailOf(thrown) })
);

export function readJson(file: string): Result<unknown, JsonError> {
  return readText(file).andThen(parseJson);
}

export function isListOfStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
