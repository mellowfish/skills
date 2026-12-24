/**
 * Named-flag parsing.
 *
 * `--flag value` and `--flag=value` both work, repeatable flags collect into a list, and a literal
 * `--` ends parsing so whatever follows passes through untouched (the harness's own args). Every
 * refusal names the fix. A text flag never takes an empty value, so an unset shell variable is caught
 * here instead of reading as the flag left out.
 */
import { SessionsError } from "./config.ts";

export interface FlagSpec {
  type: "string" | "boolean";
  repeat?: boolean;
  /** A single-letter alias, e.g. `n` for `--dry-run`. */
  short?: string;
}

export type Spec = Record<string, FlagSpec>;

export interface Parsed {
  flags: Record<string, string | string[] | boolean>;
  positionals: string[];
  /** Everything after a literal `--`. */
  rest: string[];
}

export function parseArgs({
  argv,
  spec,
  verb,
}: {
  argv: string[];
  spec: Spec;
  verb: string;
}): Parsed {
  const flags: Parsed["flags"] = {};
  const positionals: string[] = [];
  const byShort = new Map(
    Object.entries(spec)
      .filter(([, flagSpec]) => flagSpec.short)
      .map(([name, flagSpec]) => [flagSpec.short!, name])
  );
  const known = () =>
    Object.keys(spec)
      .map((name) => `--${name}`)
      .join(", ") || "none";

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--") return { flags, positionals, rest: argv.slice(index + 1) };
    let name: string;
    let inline: string | undefined;
    if (arg.startsWith("--")) {
      const equalsAt = arg.indexOf("=");
      name = equalsAt < 0 ? arg.slice(2) : arg.slice(2, equalsAt);
      inline = equalsAt < 0 ? undefined : arg.slice(equalsAt + 1);
    } else if (/^-[A-Za-z]$/.test(arg)) {
      const long = byShort.get(arg.slice(1));
      if (!long) throw new SessionsError(`${verb}: unknown option ${arg} — it takes: ${known()}`);
      name = long;
    } else {
      positionals.push(arg);
      continue;
    }
    const flagSpec = spec[name];
    if (!flagSpec)
      throw new SessionsError(`${verb}: unknown option --${name} — it takes: ${known()}`);
    let value: string | boolean;
    if (flagSpec.type === "boolean") {
      if (inline !== undefined)
        throw new SessionsError(`${verb}: --${name} takes no value — pass it bare`);
      value = true;
    } else if (inline !== undefined) {
      value = inline;
    } else {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("-"))
        throw new SessionsError(
          `${verb}: --${name} needs a value — --${name} <value>, or --${name}=<value> for one that starts with -`
        );
      value = next;
      index++;
    }
    // An empty value is refused rather than read as absent: `--account "$UNSET"` falling back to
    // the default account, or `--base ""` to the default base, is a silent wrong target.
    if (value === "")
      throw new SessionsError(`${verb}: --${name} is empty — give it a value, or leave it out`);
    if (flagSpec.repeat) {
      const previous = flags[name];
      flags[name] = [...(Array.isArray(previous) ? previous : []), String(value)];
    } else if (name in flags) {
      throw new SessionsError(`${verb}: --${name} given twice — pass it once`);
    } else {
      flags[name] = value;
    }
  }
  return { flags, positionals, rest: [] };
}
