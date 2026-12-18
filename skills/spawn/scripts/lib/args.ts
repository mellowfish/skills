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

export function parseArgs(argv: string[], spec: Spec, verb: string): Parsed {
  const flags: Parsed["flags"] = {};
  const positionals: string[] = [];
  const byShort = new Map(
    Object.entries(spec)
      .filter(([, s]) => s.short)
      .map(([k, s]) => [s.short!, k])
  );
  const known = () =>
    Object.keys(spec)
      .map((k) => `--${k}`)
      .join(", ") || "none";

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") return { flags, positionals, rest: argv.slice(i + 1) };
    let name: string;
    let inline: string | undefined;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      name = eq < 0 ? a.slice(2) : a.slice(2, eq);
      inline = eq < 0 ? undefined : a.slice(eq + 1);
    } else if (/^-[A-Za-z]$/.test(a)) {
      const long = byShort.get(a.slice(1));
      if (!long) throw new SessionsError(`${verb}: unknown option ${a} — it takes: ${known()}`);
      name = long;
    } else {
      positionals.push(a);
      continue;
    }
    const s = spec[name];
    if (!s) throw new SessionsError(`${verb}: unknown option --${name} — it takes: ${known()}`);
    let value: string | boolean;
    if (s.type === "boolean") {
      if (inline !== undefined)
        throw new SessionsError(`${verb}: --${name} takes no value — pass it bare`);
      value = true;
    } else if (inline !== undefined) {
      value = inline;
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-"))
        throw new SessionsError(
          `${verb}: --${name} needs a value — --${name} <value>, or --${name}=<value> for one that starts with -`
        );
      value = next;
      i++;
    }
    // An empty value is refused rather than read as absent: `--account "$UNSET"` falling back to
    // the default account, or `--base ""` to the default base, is a silent wrong target.
    if (value === "")
      throw new SessionsError(`${verb}: --${name} is empty — give it a value, or leave it out`);
    if (s.repeat) {
      const prev = flags[name];
      flags[name] = [...(Array.isArray(prev) ? prev : []), String(value)];
    } else if (name in flags) {
      throw new SessionsError(`${verb}: --${name} given twice — pass it once`);
    } else {
      flags[name] = value;
    }
  }
  return { flags, positionals, rest: [] };
}
