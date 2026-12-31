import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { type ErrorIn, describerFor } from "../shared/errorTable.ts";
import { type Result, err, ok } from "../shared/result.ts";

export const RUNS_DIR = ".branch-review";

// Claude Code reports a plugin's agent as `<plugin>:<agent>`.
export const PLUGIN = "review";

export const FINDINGS_PATTERN = "**/planning/**/*-code-review*.md";

const FILES_INSIDE_A_RUN = `${RUNS_DIR}/*/**`;

// An agent missing from this list writes unfenced.
export const FENCED: Record<string, readonly string[]> = {
  "review-context": [FILES_INSIDE_A_RUN, ".ai/review-calibration.md"],
  "code-reviewer": [FILES_INSIDE_A_RUN],
  "review-merger": [FILES_INSIDE_A_RUN, FINDINGS_PATTERN],
  "finding-sweeper": [FILES_INSIDE_A_RUN],
};

export const PROBE = "fence-probe.md";
export const ARMED = "fence-armed";

const PROBE_PATH = new RegExp(`^(.+/${escape(RUNS_DIR)}/[^/]+)/${escape(PROBE)}$`);
const MARKER_PATH = new RegExp(`/${escape(RUNS_DIR)}/[^/]+/${escape(ARMED)}$`);

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const GLOB_TOKENS: Record<string, string> = {
  "**/": "(?:.*/)?",
  "**": ".*",
  "*": "[^/]*",
};

export function globMatch({ pattern, path }: { pattern: string; path: string }): boolean {
  const body = pattern
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => GLOB_TOKENS[part] ?? escape(part))
    .join("");
  return new RegExp(`^${body}$`).test(path);
}

const DENIALS = {
  NOT_JSON: () => "hook input is not parsable JSON",
  NOT_AN_OBJECT: () => "hook input is not a JSON object",
  MARKER_IS_RESERVED: ({ file }: { file: string }) => `${file} is written only by the fence itself`,
  NO_FILE_PATH: () => "hook input has no tool_input.file_path",
  NO_CWD: () => "hook input has no cwd",
  NOT_IN_A_REPOSITORY: ({ cwd }: { cwd: string }) => `cwd ${cwd} is not inside a git repository`,
  NOT_ABSOLUTE: ({ file }: { file: string }) => `${file} is not an absolute path`,
  HAS_DOT_SEGMENT: ({ file }: { file: string }) => `${file} contains a . or .. segment`,
  IS_A_SYMLINK: ({ file }: { file: string }) => `${file} is a symlink`,
  OUTSIDE_ALLOWED: ({ file, patterns }: { file: string; patterns: readonly string[] }) =>
    `${file} is outside ${patterns.join(", ")}`,
};

export type Denial = ErrorIn<typeof DENIALS>;

export const describeDenial = describerFor(DENIALS);

export interface Permit {
  runToArm?: string;
}

interface WriteCall {
  agentType: string | undefined;
  file: string | undefined;
  cwd: string | undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function decodeWriteCall(input: unknown): Result<WriteCall, Denial> {
  if (!isObject(input)) return err({ reason: "NOT_AN_OBJECT" });
  const toolInput = isObject(input.tool_input) ? input.tool_input : {};
  return ok({
    agentType: nonEmptyString(input.agent_type),
    file: nonEmptyString(toolInput.file_path),
    cwd: nonEmptyString(input.cwd),
  });
}

function repoRoot(cwd: string): string | undefined {
  try {
    const top = execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return top ? realpathSync(top) : undefined;
  } catch {
    return undefined;
  }
}

// Resolves the deepest folder that exists, so a symlinked one can't lead out of the repo.
export function resolveFile(file: string): string {
  let dir = dirname(file);
  let rest = basename(file);
  while (!existsSync(dir)) {
    rest = `${basename(dir)}/${rest}`;
    dir = dirname(dir);
  }
  return `${realpathSync(dir)}/${rest}`;
}

function patternsFor(agentType: string | undefined): readonly string[] | undefined {
  const prefix = `${PLUGIN}:`;
  return agentType?.startsWith(prefix) ? FENCED[agentType.slice(prefix.length)] : undefined;
}

function permitUnfenced(file: string | undefined): Permit {
  const run = file ? PROBE_PATH.exec(file)?.[1] : undefined;
  return run && existsSync(join(run, "manifest.md")) ? { runToArm: run } : {};
}

function refuseIndirectPath(file: string): Result<string, Denial> {
  if (!isAbsolute(file)) return err({ reason: "NOT_ABSOLUTE", file });
  if (file.split("/").some((segment) => segment === "." || segment === "..")) {
    return err({ reason: "HAS_DOT_SEGMENT", file });
  }
  const isSymlink = lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink();
  return isSymlink ? err({ reason: "IS_A_SYMLINK", file }) : ok(file);
}

function judgeFenced({
  file,
  cwd,
  patterns,
}: Omit<WriteCall, "agentType"> & { patterns: readonly string[] }): Result<Permit, Denial> {
  if (!file) return err({ reason: "NO_FILE_PATH" });
  if (!cwd) return err({ reason: "NO_CWD" });
  const root = repoRoot(cwd);
  if (!root) return err({ reason: "NOT_IN_A_REPOSITORY", cwd });
  return refuseIndirectPath(file).andThen((direct): Result<Permit, Denial> => {
    const resolved = resolveFile(direct);
    const prefix = `${root}/`;
    const isAllowed =
      resolved.startsWith(prefix) &&
      patterns.some((pattern) => globMatch({ pattern, path: resolved.slice(prefix.length) }));
    return isAllowed ? ok({}) : err({ reason: "OUTSIDE_ALLOWED", file, patterns });
  });
}

export function judge(input: unknown): Result<Permit, Denial> {
  return decodeWriteCall(input).andThen(({ agentType, file, cwd }): Result<Permit, Denial> => {
    if (file && MARKER_PATH.test(file)) return err({ reason: "MARKER_IS_RESERVED", file });
    const patterns = patternsFor(agentType);
    return patterns ? judgeFenced({ file, cwd, patterns }) : ok(permitUnfenced(file));
  });
}
