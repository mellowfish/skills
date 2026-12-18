/**
 * `sessions setup`: one verb that reports what is in place and does what it is asked, never
 * prompting. With no flags it is a health check; with `--root` and `--link` it does those first and
 * then reports, so one call both fixes and confirms. Safe to rerun.
 *
 * What it checks: Node, tmux, the harness binary, the `sessions` command on PATH, and the optional
 * pieces — roots, the account map, the `worktree-created` hook. An optional piece that is absent is
 * never "missing"; one that is present but broken is.
 */
import fs from "node:fs";
import path from "node:path";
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
  const [maj = 0, min = 0] = version.split(".").map(Number);
  if (maj >= 24) return true;
  return NODE_FLOORS.some(([m, n]) => maj === m && min >= n);
}

type State = "ok" | "missing" | "optional";

interface Check {
  state: State;
  what: string;
  /** The command or step that fixes it, for a missing or optional piece. */
  fix?: string;
}

export interface SetupIo {
  out(s: string): void;
}

const realpath = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return undefined;
  }
};

function pathDirs(cfg: Config): string[] {
  return (cfg.env.PATH ?? "").split(":").filter(Boolean);
}

/** The first `sessions` a shell would run, or undefined. */
function onPath(cfg: Config): string | undefined {
  for (const d of pathDirs(cfg)) {
    const f = path.join(d, "sessions");
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (fs.statSync(f).isFile()) return f;
    } catch {
      // Not here; keep looking.
    }
  }
  return undefined;
}

/** The launcher a link should point at: the harness's stable copy of this one, when it has one. */
export function linkTarget(cfg: Config): string {
  return cfg.harness.stablePath?.(cfg.launcher) ?? cfg.launcher;
}

/** Whether `f` runs this install's launcher, through whichever path it was linked by. */
function isOurs(cfg: Config, f: string): boolean {
  const real = realpath(f);
  return real !== undefined && [cfg.launcher, linkTarget(cfg)].some((p) => realpath(p) === real);
}

/**
 * Where to suggest linking: beside a `sessions` already on PATH, which the link replaces, else a
 * usual per-user bin folder already on PATH, else the first of those.
 */
function suggestedLinkDir(cfg: Config, found?: string): string {
  if (found) return tilde(cfg, path.dirname(found));
  const usual = [path.join(cfg.home, ".local", "bin"), path.join(cfg.home, "bin")];
  const dirs = pathDirs(cfg);
  return tilde(cfg, usual.find((d) => dirs.includes(d)) ?? usual[0]!);
}

function checks(exec: Exec, cfg: Config, nodeVersion: string): Check[] {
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
  const tmux = exec.run("tmux", ["-V"]);
  out.push(
    tmux.code === 0
      ? { state: "ok", what: tmux.stdout.trim() || "tmux" }
      : { state: "missing", what: "tmux", fix: "brew install tmux" }
  );
  const why = cfg.harness.notRunnable();
  out.push(
    why
      ? { state: "missing", what: why }
      : { state: "ok", what: `${cfg.harness.name} at ${tilde(cfg, cfg.harness.bin)}` }
  );

  const found = onPath(cfg);
  const link = `sessions setup --link ${suggestedLinkDir(cfg, found)}`;
  if (!found)
    out.push({
      state: "missing",
      what: "the sessions command on PATH",
      fix: `${link} (a folder on PATH)`,
    });
  else if (!isOurs(cfg, found))
    out.push({
      state: "missing",
      what: `the sessions command on PATH is ${tilde(cfg, found)}, which runs ${tilde(cfg, realpath(found) ?? found)}, not this skill's ${tilde(cfg, linkTarget(cfg))}`,
      fix: `remove it, then ${link}`,
    });
  else out.push({ state: "ok", what: `sessions on PATH at ${tilde(cfg, found)}` });

  const roots = readRoots(cfg);
  out.push(
    roots.length
      ? {
          state: "ok",
          // Depth and label too, so a `roots add` after setup shows here as done.
          what: `roots: ${roots
            .map(
              (r) =>
                `${r.name} (${[tilde(cfg, r.path), ...(r.depth !== 1 ? [`depth ${r.depth}`] : []), ...(r.label ? [`label ${r.label}`] : [])].join(", ")})`
            )
            .join(", ")}`,
        }
      : {
          state: "optional",
          what: "roots: none, so a folder is started by its path",
          fix: "name the folders above several projects: sessions setup --root <name>=<path>",
        }
  );

  const map = tilde(cfg, cfg.accountsFile);
  try {
    const accts = loadAccounts(cfg);
    out.push(
      accts.implicit
        ? {
            state: "optional",
            what: `account map: none (${map}) — sessions run on whichever login the environment selects`,
          }
        : { state: "ok", what: `accounts: ${accts.list.map((a) => a.name).join(", ")} (${map})` }
    );
  } catch (e) {
    if (!(e instanceof SessionsError)) throw e;
    out.push({ state: "missing", what: `account map: ${e.message}` });
  }

  const hook = tilde(cfg, cfg.worktreeCreatedHook);
  const hs = hookState(cfg.worktreeCreatedHook);
  out.push(
    hs === "ready"
      ? { state: "ok", what: `worktree-created hook: ${hook}` }
      : hs === "absent"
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
function link(io: SetupIo, cfg: Config, typed: string, cwd: string, dry: boolean) {
  const dir = expandPath(cfg, typed, cwd);
  const dest = path.join(dir, "sessions");
  const target = linkTarget(cfg);
  if (!dry) fs.mkdirSync(dir, { recursive: true });
  let stat: fs.Stats | undefined;
  try {
    stat = fs.lstatSync(dest);
  } catch {
    stat = undefined;
  }
  if (stat && isOurs(cfg, dest) && fs.readlinkSync(dest) === target) {
    io.out(`=> ${tilde(cfg, dest)} already links to ${tilde(cfg, target)}\n`);
  } else if (stat?.isSymbolicLink() && (isOurs(cfg, dest) || realpath(dest) === undefined)) {
    // Ours by another path, or dangling: repointing it loses nothing.
    const was = fs.readlinkSync(dest);
    if (!dry) {
      fs.unlinkSync(dest); // not rmSync, which leaves a dangling link in place on some Node 24 builds
      fs.symlinkSync(target, dest);
    }
    io.out(
      `=> ${dry ? "would repoint" : "repointed"} ${tilde(cfg, dest)} from ${tilde(cfg, was)} to ${tilde(cfg, target)}\n`
    );
  } else if (stat) {
    throw new SessionsError(
      `setup --link: ${tilde(cfg, dest)} is already there and is not this skill's launcher — remove it, or link into another folder`
    );
  } else {
    if (!dry) fs.symlinkSync(target, dest);
    io.out(`=> ${dry ? "would link" : "linked"} ${tilde(cfg, dest)} -> ${tilde(cfg, target)}\n`);
  }
  if (!pathDirs(cfg).includes(dir))
    io.out(
      `=> ${tilde(cfg, dir)} is not on PATH — add it in your shell's startup file, or a shell will not find sessions\n`
    );
}

/** `--root <name>=<path>`, repeatable. */
function roots(io: SetupIo, cfg: Config, specs: string[], cwd: string, dry: boolean) {
  for (const spec of specs) {
    const eq = spec.indexOf("=");
    if (eq <= 0)
      throw new SessionsError(
        `setup --root: takes <name>=<path>, not '${spec}' — such as --root code=~/code`
      );
    const { root, replaced } = addRoot(cfg, {
      name: spec.slice(0, eq),
      path: spec.slice(eq + 1),
      cwd,
      dry,
    });
    const did = dry ? (replaced ? "would replace" : "would add") : replaced ? "replaced" : "added";
    io.out(`=> ${did} root ${root.name}: ${tilde(cfg, root.path)}\n`);
  }
}

/** Do what the flags ask, then report. Exit 1 while anything is missing. */
export function setup(
  io: SetupIo,
  exec: Exec,
  cfg: Config,
  o: { roots: string[]; link?: string; cwd: string; nodeVersion?: string; dry?: boolean }
): number {
  // Each root is reported as it is added, so one refused after another leaves nothing unsaid, and
  // a rerun replaces rather than duplicates.
  // A dry run checks and reports each change it would make, and the report below shows the machine
  // as it stands, before any of them.
  const dry = o.dry === true;
  roots(io, cfg, o.roots, o.cwd, dry);
  if (o.link !== undefined) link(io, cfg, o.link, o.cwd, dry);

  const all = checks(exec, cfg, o.nodeVersion ?? process.versions.node);
  const w = Math.max(...all.map((c) => c.state.length));
  for (const c of all) io.out(`${c.state.padEnd(w)}  ${c.what}${c.fix ? ` — ${c.fix}` : ""}\n`);
  const missing = all.filter((c) => c.state === "missing").length;
  io.out(
    missing
      ? `=> ${missing} missing — fix ${missing === 1 ? "it" : "them"}, then run sessions setup again\n`
      : "=> ready\n"
  );
  return missing ? 1 : 0;
}
