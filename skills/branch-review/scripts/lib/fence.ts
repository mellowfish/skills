// The write fence's rules, shared by the hook (`write-fence.ts`) and by `prepare`, which checks
// that the findings file it names is one the merger will be allowed to write.
// Imported on every write where the plugin is enabled, so it stays small and loads nothing else.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Where every run's working files go, relative to the repo root. */
export const RUNS_DIR = ".branch-review";

/** The plugin the agents ship in; Claude Code reports a plugin agent as `<plugin>:<agent>`. */
export const PLUGIN = "review";

/** The findings file's shape: the only place outside the run directory the merger may write. */
export const FINDINGS_PATTERN = "**/planning/**/*-code-review*.md";

/** Anything inside a run directory, but not a file at the top of `RUNS_DIR`, such as its `.gitignore`. */
const RUN_FILES = `${RUNS_DIR}/*/**`;

/**
 * Repo-relative globs each agent may write (see `globMatch`).
 * An agent not listed here, and the main session, are not fenced.
 */
export const FENCED: Record<string, readonly string[]> = {
  "review-context": [RUN_FILES, ".ai/review-calibration.md"],
  "code-reviewer": [RUN_FILES],
  "review-merger": [RUN_FILES, FINDINGS_PATTERN],
  "finding-sweeper": [RUN_FILES],
};

/** The file the main session writes into a run directory to prove the hook fires. */
export const PROBE = "fence-probe.md";
/** The file the hook writes beside the probe when it sees it; never writable through a tool. */
export const ARMED = "fence-armed";

const PROBE_RE = new RegExp(`^(.+/${escape(RUNS_DIR)}/[^/]+)/${escape(PROBE)}$`);
const ARMED_RE = new RegExp(`/${escape(RUNS_DIR)}/[^/]+/${escape(ARMED)}$`);

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Whole-string glob match: `*` matches within one path segment, `**` followed by `/` matches zero
// or more whole segments, and any other `**` matches anything, `/` included.
export function globMatch(pattern: string, s: string): boolean {
  const body = pattern
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) =>
      part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : escape(part)
    )
    .join("");
  return new RegExp(`^${body}$`).test(s);
}

export type Verdict =
  | { kind: "allow" }
  | { kind: "deny"; reason: string }
  /** Allow the write, and record that the hook fired in this run directory. */
  | { kind: "arm"; runDir: string };

const deny = (reason: string): Verdict => ({ kind: "deny", reason });

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** The repo root containing `cwd`, symlink-free, or null outside a repository. */
function repoRoot(cwd: string): string | null {
  try {
    const top = execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return top ? fs.realpathSync(top) : null;
  } catch {
    return null;
  }
}

/**
 * `file` in the same symlink-free form as the root, by resolving its deepest existing ancestor:
 * `/tmp` vs `/private/tmp` matches, and a symlinked directory pointing outside the repo doesn't.
 */
export function resolveFile(file: string): string {
  let dir = path.dirname(file);
  let rest = path.basename(file);
  while (!fs.existsSync(dir)) {
    rest = `${path.basename(dir)}/${rest}`;
    dir = path.dirname(dir);
  }
  return `${fs.realpathSync(dir)}/${rest}`;
}

/** The verdict on one PreToolUse call to Write or Edit. Throws only on a bug; callers deny then. */
export function judge(input: unknown): Verdict {
  if (typeof input !== "object" || input === null) return deny("hook input is not a JSON object");
  const rec = input as Record<string, unknown>;
  const toolInput = rec.tool_input;
  const file =
    typeof toolInput === "object" && toolInput !== null
      ? str((toolInput as Record<string, unknown>).file_path)
      : undefined;
  const agentType = str(rec.agent_type);

  if (file && ARMED_RE.test(file)) return deny(`${file} is written only by the fence itself`);

  const agent = agentType?.startsWith(`${PLUGIN}:`) ? agentType.slice(PLUGIN.length + 1) : null;
  const patterns = agent ? FENCED[agent] : undefined;
  if (!patterns) {
    // The main session, or an agent this fence doesn't cover: let it through, noting a probe.
    const probe = file ? PROBE_RE.exec(file) : null;
    if (probe?.[1] && fs.existsSync(path.join(probe[1], "manifest.md")))
      return { kind: "arm", runDir: probe[1] };
    return { kind: "allow" };
  }

  if (!file) return deny("hook input has no tool_input.file_path");
  const cwd = str(rec.cwd);
  if (!cwd) return deny("hook input has no cwd");
  const root = repoRoot(cwd);
  if (!root) return deny(`cwd ${cwd} is not inside a git repository`);

  if (!path.isAbsolute(file)) return deny(`${file} is not an absolute path`);
  if (file.split("/").some((seg) => seg === "." || seg === ".."))
    return deny(`${file} contains a . or .. segment`);
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    return deny(`${file} is a symlink`);

  const resolved = resolveFile(file);
  const prefix = `${root}/`;
  if (resolved.startsWith(prefix)) {
    const rel = resolved.slice(prefix.length);
    if (patterns.some((p) => globMatch(p, rel))) return { kind: "allow" };
  }
  return deny(`${file} is outside ${patterns.join(", ")}`);
}
