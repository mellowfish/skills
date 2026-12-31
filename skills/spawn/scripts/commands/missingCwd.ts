import { isAbsolute } from "node:path";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

interface Typed {
  verb: string;
  flags: Record<string, string | string[] | true | undefined>;
  positionals: string[];
}

const PATH_FLAGS = ["path", "brief", "link"];

const isRelative = (path: string) => !isAbsolute(path) && !path.startsWith("~");

function pathsIn({ verb, flags, positionals }: Typed): string[] {
  const valuesOf = (name: string) =>
    [flags[name] ?? []].flat().filter((value) => typeof value === "string");
  const [action, , rootPath] = positionals;
  return [
    ...PATH_FLAGS.flatMap(valuesOf),
    // Without a leading dot it is a folder's name, looked up under the roots.
    ...valuesOf("dir").filter((dir) => dir.startsWith(".")),
    ...valuesOf("root").map((spec) => spec.slice(spec.indexOf("=") + 1)),
    ...(verb === "roots" && action === "add" && rootPath !== undefined ? [rootPath] : []),
  ];
}

/** For a run from a folder since deleted, where a relative path has nothing to start from. */
export function refuseRelativePaths(typed: Typed): Result<void, Refusal> {
  const path = pathsIn(typed).find(isRelative);
  return path === undefined ? ok() : refuse({ reason: "CWD_GONE", verb: typed.verb, path });
}
