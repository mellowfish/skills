/**
 * `sessions setup`: one verb that reports what is in place and does what it is asked, never
 * prompting. With no flags it is a health check; with `--root` and `--link` it does those first and
 * then reports, so one call both fixes and confirms. Safe to rerun.
 *
 * What it checks: Node, tmux, the harness binary, the `sessions` command on PATH, and the optional
 * pieces — roots, the account map, the `worktree-created` hook. An optional piece that is absent is
 * never "missing"; one that is present but broken is.
 */
import {
  type Stats,
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { loadAccounts } from "./accounts.ts";
import { type Config, SessionsError } from "./config.ts";
import type { Exec } from "./exec.ts";
import { tilde } from "./folders.ts";
import { hookState } from "./hook.ts";
import { addRoot, expandPath, readRoots } from "./roots.ts";

/** The first Node release that strips types without a flag, on each line that has it. */
const NODE_FLOORS: [number, number][] = [
  [22, 18],
  [23, 6],
];

export function nodeOk(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  if (major >= 24) return true;
  return NODE_FLOORS.some(
    ([floorMajor, floorMinor]) => major === floorMajor && minor >= floorMinor
  );
}

type State = "ok" | "missing" | "optional";

interface Check {
  state: State;
  what: string;
  /** The command or step that fixes it, for a missing or optional piece. */
  fix?: string;
}

export interface SetupOutput {
  out(text: string): void;
}

const realpath = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

function pathDirs(config: Config): string[] {
  return (config.env.PATH ?? "").split(":").filter(Boolean);
}

/** The first `sessions` a shell would run, or undefined. */
function onPath(config: Config): string | undefined {
  for (const dir of pathDirs(config)) {
    const file = join(dir, "sessions");
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // Not here; keep looking.
    }
  }
  return undefined;
}

/** The launcher a link should point at: the harness's stable copy of this one, when it has one. */
export function linkTarget(config: Config): string {
  return config.harness.stablePath?.(config.launcher) ?? config.launcher;
}

/** Whether `file` runs this install's launcher, through whichever path it was linked by. */
function isOurs({ config, file }: { config: Config; file: string }): boolean {
  const real = realpath(file);
  return (
    real !== undefined &&
    [config.launcher, linkTarget(config)].some((path) => realpath(path) === real)
  );
}

/**
 * Where to suggest linking: beside a `sessions` already on PATH, which the link replaces, else a
 * usual per-user bin folder already on PATH, else the first of those.
 */
function suggestedLinkDir({ config, found }: { config: Config; found?: string }): string {
  if (found) return tilde({ config, path: dirname(found) });
  const usual = [join(config.home, ".local", "bin"), join(config.home, "bin")];
  const dirs = pathDirs(config);
  return tilde({ config, path: usual.find((dir) => dirs.includes(dir)) ?? usual[0]! });
}

function checks({
  exec,
  config,
  nodeVersion,
}: {
  exec: Exec;
  config: Config;
  nodeVersion: string;
}): Check[] {
  const out: Check[] = [];
  out.push(
    nodeOk(nodeVersion)
      ? { state: "ok", what: `node ${nodeVersion}` }
      : {
          state: "missing",
          what: `node ${nodeVersion} is too old to run the CLI`,
          fix: "install Node 22.18 or later",
        }
  );
  const tmux = exec.run({ command: "tmux", args: ["-V"] });
  out.push(
    tmux.code === 0
      ? { state: "ok", what: tmux.stdout.trim() || "tmux" }
      : { state: "missing", what: "tmux", fix: "brew install tmux" }
  );
  const why = config.harness.notRunnable();
  out.push(
    why
      ? { state: "missing", what: why }
      : {
          state: "ok",
          what: `${config.harness.name} at ${tilde({ config, path: config.harness.bin })}`,
        }
  );

  const found = onPath(config);
  const link = `sessions setup --link ${suggestedLinkDir({ config, found })}`;
  if (!found)
    out.push({
      state: "missing",
      what: "the sessions command on PATH",
      fix: `${link} (a folder on PATH)`,
    });
  else if (!isOurs({ config, file: found }))
    out.push({
      state: "missing",
      what: `the sessions command on PATH is ${tilde({ config, path: found })}, which runs ${tilde({ config, path: realpath(found) ?? found })}, not this skill's ${tilde({ config, path: linkTarget(config) })}`,
      fix: `remove it, then ${link}`,
    });
  else out.push({ state: "ok", what: `sessions on PATH at ${tilde({ config, path: found })}` });

  const roots = readRoots(config);
  out.push(
    roots.length
      ? {
          state: "ok",
          // Depth and label too, so a `roots add` after setup shows here as done.
          what: `roots: ${roots
            .map(
              (root) =>
                `${root.name} (${[tilde({ config, path: root.path }), ...(root.depth !== 1 ? [`depth ${root.depth}`] : []), ...(root.label ? [`label ${root.label}`] : [])].join(", ")})`
            )
            .join(", ")}`,
        }
      : {
          state: "optional",
          what: "roots: none, so a folder is started by its path",
          fix: "name the folders above several projects: sessions setup --root <name>=<path>",
        }
  );

  const map = tilde({ config, path: config.accountsFile });
  try {
    const accounts = loadAccounts(config);
    out.push(
      accounts.implicit
        ? {
            state: "optional",
            what: `account map: none (${map}) — sessions run on whichever login the environment selects`,
          }
        : {
            state: "ok",
            what: `accounts: ${accounts.list.map((account) => account.name).join(", ")} (${map})`,
          }
    );
  } catch (error) {
    if (!(error instanceof SessionsError)) throw error;
    out.push({ state: "missing", what: `account map: ${error.message}` });
  }

  const hook = tilde({ config, path: config.worktreeCreatedHook });
  const hookStatus = hookState(config.worktreeCreatedHook);
  out.push(
    hookStatus === "ready"
      ? { state: "ok", what: `worktree-created hook: ${hook}` }
      : hookStatus === "absent"
        ? { state: "optional", what: `worktree-created hook: none (${hook})` }
        : {
            state: "missing",
            what: `worktree-created hook ${hook} is not executable, so it never runs`,
            fix: `chmod +x ${hook}`,
          }
  );
  return out;
}

/** `--link <dir>`: put a `sessions` symlink in `dir`, or say it is there already. */
function link({
  io,
  config,
  typed,
  cwd,
  dry,
}: {
  io: SetupOutput;
  config: Config;
  typed: string;
  cwd: string;
  dry: boolean;
}) {
  const dir = expandPath({ config, path: typed, cwd });
  const destination = join(dir, "sessions");
  const target = linkTarget(config);
  if (!dry) mkdirSync(dir, { recursive: true });
  let stat: Stats | undefined;
  try {
    stat = lstatSync(destination);
  } catch {
    stat = undefined;
  }
  if (stat && isOurs({ config, file: destination }) && readlinkSync(destination) === target) {
    io.out(
      `=> ${tilde({ config, path: destination })} already links to ${tilde({ config, path: target })}\n`
    );
  } else if (
    stat?.isSymbolicLink() &&
    (isOurs({ config, file: destination }) || realpath(destination) === undefined)
  ) {
    // Ours by another path, or dangling: repointing it loses nothing.
    const was = readlinkSync(destination);
    if (!dry) {
      unlinkSync(destination); // not rmSync, which leaves a dangling link in place on some Node 24 builds
      symlinkSync(target, destination);
    }
    io.out(
      `=> ${dry ? "would repoint" : "repointed"} ${tilde({ config, path: destination })} from ${tilde({ config, path: was })} to ${tilde({ config, path: target })}\n`
    );
  } else if (stat) {
    throw new SessionsError(
      `setup --link: ${tilde({ config, path: destination })} is already there and is not this skill's launcher — remove it, or link into another folder`
    );
  } else {
    if (!dry) symlinkSync(target, destination);
    io.out(
      `=> ${dry ? "would link" : "linked"} ${tilde({ config, path: destination })} -> ${tilde({ config, path: target })}\n`
    );
  }
  if (!pathDirs(config).includes(dir))
    io.out(
      `=> ${tilde({ config, path: dir })} is not on PATH — add it in your shell's startup file, or a shell will not find sessions\n`
    );
}

/** `--root <name>=<path>`, repeatable. */
function roots({
  io,
  config,
  specs,
  cwd,
  dry,
}: {
  io: SetupOutput;
  config: Config;
  specs: string[];
  cwd: string;
  dry: boolean;
}) {
  for (const spec of specs) {
    const equalsAt = spec.indexOf("=");
    if (equalsAt <= 0)
      throw new SessionsError(
        `setup --root: takes <name>=<path>, not '${spec}' — such as --root code=~/code`
      );
    const { root, replaced } = addRoot({
      config,
      name: spec.slice(0, equalsAt),
      path: spec.slice(equalsAt + 1),
      cwd,
      dry,
    });
    const did = dry ? (replaced ? "would replace" : "would add") : replaced ? "replaced" : "added";
    io.out(`=> ${did} root ${root.name}: ${tilde({ config, path: root.path })}\n`);
  }
}

/** Do what the flags ask, then report. Exit 1 while anything is missing. */
export function setup({
  io,
  exec,
  config,
  ...options
}: {
  io: SetupOutput;
  exec: Exec;
  config: Config;
  roots: string[];
  link?: string;
  cwd: string;
  nodeVersion?: string;
  dry?: boolean;
}): number {
  // Each root is reported as it is added, so one refused after another leaves nothing unsaid, and
  // a rerun replaces rather than duplicates.
  // A dry run checks and reports each change it would make, and the report below shows the machine
  // as it stands, before any of them.
  const dry = options.dry === true;
  roots({ io, config, specs: options.roots, cwd: options.cwd, dry });
  if (options.link !== undefined) link({ io, config, typed: options.link, cwd: options.cwd, dry });

  const all = checks({ exec, config, nodeVersion: options.nodeVersion ?? process.versions.node });
  const width = Math.max(...all.map((check) => check.state.length));
  for (const check of all)
    io.out(`${check.state.padEnd(width)}  ${check.what}${check.fix ? ` — ${check.fix}` : ""}\n`);
  const missing = all.filter((check) => check.state === "missing").length;
  io.out(
    missing
      ? `=> ${missing} missing — fix ${missing === 1 ? "it" : "them"}, then run sessions setup again\n`
      : "=> ready\n"
  );
  return missing ? 1 : 0;
}
