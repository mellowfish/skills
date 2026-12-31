import { tilde } from "../lib/paths.ts";
import { type Config } from "../machine/config.ts";
import { type Io } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Root, addRoot, readRoots, removeRoot } from "../machine/roots.ts";
import { type Result } from "../shared/result.ts";
import { type Flags } from "./args.ts";
import { type ROOTS } from "./flags.ts";
import { describeRootAdded } from "./setup.ts";

interface RootsCall {
  io: Io;
  config: Config;
  /** What follows `add`, `remove` or `list`. */
  words: string[];
  flags: Flags<typeof ROOTS>;
  cwd: string;
}

function add({ io, config, words, flags, cwd }: RootsCall): Result<void, Refusal> {
  const [name, path, ...others] = words;
  if (name === undefined || path === undefined || others.length)
    return refuse({ reason: "ROOTS_ADD_USAGE" });
  const { depth, label, "dry-run": dry = false } = flags;
  return addRoot({ config, name, path, depth, label, cwd, dry }).map((added) =>
    io.out(describeRootAdded({ config, dry, ...added }))
  );
}

function remove({ io, config, words, flags }: RootsCall): Result<void, Refusal> {
  const [name, ...others] = words;
  if (name === undefined || others.length) return refuse({ reason: "ROOTS_REMOVE_USAGE" });
  const { "dry-run": dry = false } = flags;
  return removeRoot({ config, name, dry }).map((root) => {
    const did = `${dry ? "would remove" : "removed"} root ${root.name}`;
    const path = tilde({ config, path: root.path });
    io.out(`=> ${did} (${path}); its folders' sessions are untouched\n`);
  });
}

function printRoots({ io, config, roots }: Pick<RootsCall, "io" | "config"> & { roots: Root[] }) {
  if (!roots.length)
    return io.out(
      "=> no roots — a folder is started by its path, or register the folder above several with `sessions roots add <name> <path>`\n"
    );
  const width = Math.max(4, ...roots.map(({ name }) => name.length));
  for (const { name, path, depth, label } of roots) {
    const details = `${depth !== 1 ? ` (depth ${depth})` : ""}${label ? ` label "${label}"` : ""}`;
    io.out(`${name.padEnd(width)} ${tilde({ config, path })}${details}\n`);
  }
}

function list({ io, config, words, flags }: RootsCall): Result<void, Refusal> {
  if (words.length) return refuse({ reason: "ROOTS_LIST_TAKES_NOTHING" });
  if (flags["dry-run"]) return refuse({ reason: "ROOTS_LIST_DRY" });
  return readRoots(config).map((roots) => printRoots({ io, config, roots }));
}

export function rootsVerb({
  words: [action, ...words],
  ...rest
}: RootsCall): Result<void, Refusal> {
  const call = { ...rest, words };
  const { depth, label } = rest.flags;
  if (action === "add") return add(call);
  if (depth !== undefined || label !== undefined)
    return refuse({ reason: "ROOTS_FLAGS_WITHOUT_ADD" });
  if (action === "remove") return remove(call);
  if (action === "list" || action === undefined) return list(call);
  return refuse({ reason: "ROOTS_UNKNOWN_ACTION", action });
}
