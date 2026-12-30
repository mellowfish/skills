import {
  type Stats,
  accessSync,
  constants,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { type Config } from "../machine/config.ts";

function statOf(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}

export const isDir = (path: string) => statOf(path)?.isDirectory() ?? false;
export const isFile = (path: string) => statOf(path)?.isFile() ?? false;
export const modifiedMs = (path: string) => statOf(path)?.mtimeMs;

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

export function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

export function realPath(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/** For comparing, not showing: a path that is gone stays as typed. */
export const resolvedPath = (path: string) => realPath(path) ?? resolve(path);

export const samePath = (first: string, ...others: string[]) =>
  others.every((other) => resolvedPath(other) === resolvedPath(first));

/** The first item at each path, however each spells it. */
export function uniqueByPath<T>({
  items,
  pathOf,
}: {
  items: T[];
  pathOf: (item: T) => string;
}): T[] {
  const first = new Map<string, T>();
  for (const item of items) {
    const path = resolvedPath(pathOf(item));
    if (!first.has(path)) first.set(path, item);
  }
  return [...first.values()];
}

export function expandPath({
  config,
  path,
  cwd = "",
}: {
  config: Pick<Config, "home">;
  path: string;
  cwd?: string;
}): string {
  if (path === "~") return config.home;
  if (path.startsWith("~/")) return join(config.home, path.slice(2));
  return resolve(cwd, path);
}

export function tilde({ config, path }: { config: Pick<Config, "home">; path: string }): string {
  if (path === config.home) return "~";
  return path.startsWith(`${config.home}/`) ? `~/${path.slice(config.home.length + 1)}` : path;
}
