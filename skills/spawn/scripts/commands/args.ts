import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";

export interface FlagSpec {
  type: "string" | "boolean";
  repeat?: boolean;
  /** A single-letter alias. */
  short?: string;
}

export type Spec = Record<string, FlagSpec>;

type ValueOf<Flag extends FlagSpec> = Flag extends { type: "boolean" }
  ? true
  : Flag extends { repeat: true }
    ? string[]
    : string;

export type Flags<T extends Spec> = { [Name in keyof T]?: ValueOf<T[Name]> };

export interface Parsed<T extends Spec> {
  flags: Flags<T>;
  positionals: string[];
  /** Everything after a literal `--`, for the harness. */
  rest: string[];
}

interface Written {
  name: string;
  /** What followed the `=`. */
  inline?: string;
}

interface Reading {
  verb: string;
  spec: Spec;
}

function readFlag({ verb, spec, word }: Reading & { word: string }): Result<Written, Refusal> {
  const unknown = (option: string) =>
    refuse({ reason: "UNKNOWN_OPTION", verb, option, known: Object.keys(spec) });
  if (!word.startsWith("--")) {
    const name = Object.keys(spec).find((flag) => spec[flag]?.short === word.slice(1));
    return name === undefined ? unknown(word) : ok({ name });
  }
  const [, name = "", inline] = /^--([^=]*)(?:=([^]*))?$/.exec(word) ?? [];
  return Object.hasOwn(spec, name) ? ok({ name, inline }) : unknown(`--${name}`);
}

/** An empty value is refused: an unset shell variable must not read as the flag left out. */
function readValue({
  verb,
  spec,
  written: { name: flag, inline },
  next,
}: Reading & { written: Written; next: string | undefined }): Result<string | true, Refusal> {
  if (spec[flag]?.type === "boolean")
    return inline === undefined
      ? ok<string | true, Refusal>(true)
      : refuse({ reason: "FLAG_TAKES_NO_VALUE", verb, flag });
  const value = inline ?? (next?.startsWith("-") ? undefined : next);
  if (value === undefined) return refuse({ reason: "FLAG_NEEDS_VALUE", verb, flag });
  return value === "" ? refuse({ reason: "FLAG_EMPTY", verb, flag }) : ok(value);
}

const isFlag = (word: string) => word.startsWith("--") || /^-[A-Za-z]$/.test(word);

export function parseArgs<T extends Spec>({
  argv,
  spec,
  verb,
}: {
  argv: string[];
  spec: T;
  verb: string;
}): Result<Parsed<T>, Refusal> {
  return safeTry<Parsed<T>, Refusal>(function* () {
    const flags: Record<string, string | string[] | true> = {};
    const positionals: string[] = [];
    const end = argv.indexOf("--");
    const words = end < 0 ? [...argv] : argv.slice(0, end);
    for (let word = words.shift(); word !== undefined; word = words.shift()) {
      if (!isFlag(word)) {
        positionals.push(word);
        continue;
      }
      const written = yield* readFlag({ verb, spec, word });
      const { name, inline } = written;
      const value = yield* readValue({ verb, spec, written, next: words[0] });
      if (value !== true && inline === undefined) words.shift();
      if (spec[name]?.repeat) flags[name] = [flags[name] ?? [], String(value)].flat() as string[];
      else if (name in flags) return refuse({ reason: "FLAG_TWICE", verb, flag: name });
      else flags[name] = value;
    }
    // `spec` decides what each flag holds, which the loop cannot show the compiler.
    return ok({ flags: flags as Flags<T>, positionals, rest: end < 0 ? [] : argv.slice(end + 1) });
  });
}
