import { type Exec } from "../lib/exec.ts";
import { realPath, tilde } from "../lib/paths.ts";
import { loadAccounts } from "../machine/accounts.ts";
import { type Config } from "../machine/config.ts";
import { type Io } from "../machine/context.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import { type NewRoot, type Root, addRoot, readRoots } from "../machine/roots.ts";
import { type Result, ok, safeTry } from "../shared/result.ts";
import { hookState } from "../worktree/hook.ts";
import {
  commandOnPath,
  isOurLauncher,
  linkLauncher,
  linkTarget,
  suggestedLinkDir,
} from "./launcherLink.ts";

/** The first release on each line that strips types without a flag. */
const NODE_FLOORS = [
  { major: 22, minor: 18 },
  { major: 23, minor: 6 },
];

export function nodeOk(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major >= 24 || NODE_FLOORS.some((floor) => major === floor.major && minor >= floor.minor);
}

interface Check {
  /** An optional piece that is absent is never missing; one that is there and broken is. */
  state: "ok" | "missing" | "optional";
  what: string;
  fix?: string;
}

const checkNode = (version: string): Check =>
  nodeOk(version)
    ? { state: "ok", what: `node ${version}` }
    : {
        state: "missing",
        what: `node ${version} is too old to run the CLI`,
        fix: "install Node 22.18 or later",
      };

function checkTmux(exec: Exec): Check {
  const { code, stdout } = exec.run({ command: "tmux", args: ["-V"] });
  return code === 0
    ? { state: "ok", what: stdout.trim() || "tmux" }
    : { state: "missing", what: "tmux", fix: "brew install tmux" };
}

function checkHarness(config: Config): Check {
  const { harness } = config;
  const why = harness.notRunnable();
  if (why) return { state: "missing", what: why };
  return { state: "ok", what: `${harness.name} at ${tilde({ config, path: harness.bin })}` };
}

function checkCommand(config: Config): Check {
  const show = (path: string) => tilde({ config, path });
  const found = commandOnPath(config);
  const link = `sessions setup --link ${suggestedLinkDir({ config, found })}`;
  if (!found)
    return {
      state: "missing",
      what: "the sessions command on PATH",
      fix: `${link} (a folder on PATH)`,
    };
  if (isOurLauncher({ config, file: found }))
    return { state: "ok", what: `sessions on PATH at ${show(found)}` };
  const runs = show(realPath(found) ?? found);
  return {
    state: "missing",
    what: `the sessions command on PATH is ${show(found)}, which runs ${runs}, not this skill's ${show(linkTarget(config))}`,
    fix: `remove it, then ${link}`,
  };
}

function checkRoots({ config, roots }: { config: Config; roots: Root[] }): Check {
  if (!roots.length)
    return {
      state: "optional",
      what: "roots: none, so a folder is started by its path",
      fix: "name the folders above several projects: sessions setup --root <name>=<path>",
    };
  const shown = roots.map(({ name, path, depth, label }) => {
    const details = [
      tilde({ config, path }),
      depth !== 1 && `depth ${depth}`,
      label && `label ${label}`,
    ];
    return `${name} (${details.filter(Boolean).join(", ")})`;
  });
  return { state: "ok", what: `roots: ${shown.join(", ")}` };
}

function checkAccounts(config: Config): Check {
  const map = tilde({ config, path: config.accountsFile });
  return loadAccounts(config).match<Check>(
    ({ implicit, list }) =>
      implicit
        ? {
            state: "optional",
            what: `account map: none (${map}) — sessions run on whichever login the environment selects`,
          }
        : { state: "ok", what: `accounts: ${list.map(({ name }) => name).join(", ")} (${map})` },
    (refusal) => ({ state: "missing", what: `account map: ${describeRefusal(refusal)}` })
  );
}

function checkHook(config: Config): Check {
  const hook = tilde({ config, path: config.worktreeCreatedHook });
  switch (hookState(config.worktreeCreatedHook)) {
    case "ready":
      return { state: "ok", what: `worktree-created hook: ${hook}` };
    case "absent":
      return { state: "optional", what: `worktree-created hook: none (${hook})` };
    case "not-executable":
      return {
        state: "missing",
        what: `worktree-created hook ${hook} is not executable, so it never runs`,
        fix: `chmod +x ${hook}`,
      };
  }
}

export function describeRootAdded({
  config,
  root,
  replaced,
  dry,
}: {
  config: Config;
  root: Root;
  replaced: boolean;
  dry: boolean;
}): string {
  const did = replaced ? "replace" : "add";
  const verb = dry ? `would ${did}` : { add: "added", replace: "replaced" }[did];
  return `=> ${verb} root ${root.name}: ${tilde({ config, path: root.path })}\n`;
}

function parseRootSpec(spec: string): Result<NewRoot, Refusal> {
  const equalsAt = spec.indexOf("=");
  return equalsAt > 0
    ? ok({ name: spec.slice(0, equalsAt), path: spec.slice(equalsAt + 1) })
    : refuse({ reason: "SETUP_ROOT_MALFORMED", spec });
}

interface SetupOptions {
  io: Pick<Io, "out">;
  exec: Exec;
  config: Config;
  roots: string[];
  link?: string;
  cwd: string;
  nodeVersion?: string;
  dry: boolean;
}

function addRoots({ io, config, roots, cwd, dry }: SetupOptions): Result<void, Refusal> {
  return safeTry<void, Refusal>(function* () {
    for (const spec of roots) {
      const added = yield* parseRootSpec(spec).andThen((root) =>
        addRoot({ config, cwd, dry, ...root })
      );
      io.out(describeRootAdded({ config, dry, ...added }));
    }
    return ok();
  });
}

function reportChecks({ io, checks }: { io: Pick<Io, "out">; checks: Check[] }): number {
  const width = Math.max(...checks.map(({ state }) => state.length));
  for (const { state, what, fix } of checks)
    io.out(`${state.padEnd(width)}  ${what}${fix ? ` — ${fix}` : ""}\n`);
  const missing = checks.filter(({ state }) => state === "missing").length;
  const advice = `${missing} missing — fix ${missing === 1 ? "it" : "them"}, then run sessions setup again`;
  io.out(missing ? `=> ${advice}\n` : "=> ready\n");
  return missing ? 1 : 0;
}

/** Do what the flags ask, then report the machine as it stands. Never prompts. */
export function setup(options: SetupOptions): Result<number, Refusal> {
  const { io, exec, config, link: typed, cwd, dry } = options;
  const { nodeVersion = process.versions.node } = options;
  return safeTry<number, Refusal>(function* () {
    yield* addRoots(options);
    if (typed !== undefined) yield* linkLauncher({ io, config, typed, cwd, dry });
    const roots = yield* readRoots(config);
    const checks = [
      checkNode(nodeVersion),
      checkTmux(exec),
      checkHarness(config),
      checkCommand(config),
      checkRoots({ config, roots }),
      checkAccounts(config),
      checkHook(config),
    ];
    return ok(reportChecks({ io, checks }));
  });
}
