import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { expandPath, isExecutable, isFile, realPath, tilde } from "../lib/paths.ts";
import { type Config } from "../machine/config.ts";
import { type Io } from "../machine/context.ts";
import { type Refusal, refuse } from "../machine/refusal.ts";
import { type Result, ok } from "../shared/result.ts";

const pathDirs = (config: Config) => (config.env.PATH ?? "").split(":").filter(Boolean);

/** The first `sessions` a shell would run. */
export const commandOnPath = (config: Config): string | undefined =>
  pathDirs(config)
    .map((dir) => join(dir, "sessions"))
    .find((file) => isExecutable(file) && isFile(file));

/** The harness's stable copy of this launcher, when an update would move this one. */
export const linkTarget = ({ harness, launcher }: Config): string =>
  harness.stablePath?.(launcher) ?? launcher;

export function isOurLauncher({ config, file }: { config: Config; file: string }): boolean {
  const real = realPath(file);
  if (real === undefined) return false;
  return [config.launcher, linkTarget(config)].some((path) => realPath(path) === real);
}

/** Beside the `sessions` a shell finds now, which the link replaces, else a usual place. */
export function suggestedLinkDir({ config, found }: { config: Config; found?: string }): string {
  if (found) return tilde({ config, path: dirname(found) });
  const local = join(config.home, ".local", "bin");
  const onPath = [local, join(config.home, "bin")].find((dir) => pathDirs(config).includes(dir));
  return tilde({ config, path: onPath ?? local });
}

/** What is at a path: nothing, a file, or a link and what it names. */
function readLink(path: string): { linksTo?: string } | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? { linksTo: readlinkSync(path) } : {};
  } catch {
    return undefined;
  }
}

interface Link {
  config: Config;
  destination: string;
  target: string;
  dry: boolean;
}

/** Makes the link and says so; one that is ours by another path, or dangling, is repointed. */
function place({ config, destination, target, dry }: Link): Result<string, Refusal> {
  const show = (path: string) => tilde({ config, path });
  const there = readLink(destination);
  if (!there) {
    if (!dry) symlinkSync(target, destination);
    return ok(`${dry ? "would link" : "linked"} ${show(destination)} -> ${show(target)}`);
  }
  const { linksTo } = there;
  if (linksTo === target && realPath(destination) !== undefined)
    return ok(`${show(destination)} already links to ${show(target)}`);
  const isDangling = realPath(destination) === undefined;
  if (linksTo === undefined || !(isDangling || isOurLauncher({ config, file: destination })))
    return refuse({ reason: "LINK_TAKEN", path: show(destination) });
  if (!dry) {
    // Not rmSync, which leaves a dangling link in place on some Node 24 builds.
    unlinkSync(destination);
    symlinkSync(target, destination);
  }
  const did = dry ? "would repoint" : "repointed";
  return ok(`${did} ${show(destination)} from ${show(linksTo)} to ${show(target)}`);
}

export function linkLauncher({
  io,
  config,
  typed,
  cwd,
  dry,
}: {
  io: Pick<Io, "out">;
  config: Config;
  typed: string;
  cwd: string;
  dry: boolean;
}): Result<void, Refusal> {
  const dir = expandPath({ config, path: typed, cwd });
  if (!dry) mkdirSync(dir, { recursive: true });
  const link = { config, destination: join(dir, "sessions"), target: linkTarget(config), dry };
  return place(link).map((did) => {
    io.out(`=> ${did}\n`);
    if (!pathDirs(config).includes(dir))
      io.out(
        `=> ${tilde({ config, path: dir })} is not on PATH — add it in your shell's startup file, or a shell will not find sessions\n`
      );
  });
}
