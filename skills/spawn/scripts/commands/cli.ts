import { type Exec, realExec } from "../lib/exec.ts";
import { type Config, loadConfig } from "../machine/config.ts";
import { type Context, type Io, openContext } from "../machine/context.ts";
import { type Refusal, describeRefusal, refuse } from "../machine/refusal.ts";
import { pause } from "../machine/report.ts";
import { type Clock, REAPER_VERB } from "../reap/selfReap.ts";
import { selfReaper } from "../reap/selfReaper.ts";
import { type Result, ok } from "../shared/result.ts";
import { WATCHER_VERB, reportWatch } from "../watch/watch.ts";
import { watcher } from "../watch/watcher.ts";
import { type Parsed, type Spec, parseArgs } from "./args.ts";
import { LIST, REAP, RENAME, RESTART, RESUME, ROOTS, SETUP, START, STOP } from "./flags.ts";
import { listAll } from "./list.ts";
import { printTable } from "./listTable.ts";
import { refuseRelativePaths } from "./missingCwd.ts";
import { parseReap, reapVerb } from "./reapVerb.ts";
import { renameSession } from "./rename.ts";
import { resumeVerb } from "./resumeVerb.ts";
import { rootsVerb } from "./rootsVerb.ts";
import { parseKind } from "./selection.ts";
import { setup } from "./setup.ts";
import { startVerb } from "./startVerb.ts";
import { restartVerb, stopVerb } from "./stopVerbs.ts";
import { USAGE } from "./usage.ts";

export const stdio: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

const VERBS = [
  "list",
  "start",
  "resume",
  "stop",
  "restart",
  "reap",
  "rename",
  "roots",
  "setup",
  "help",
] as const;

type Verb = (typeof VERBS)[number];

const asVerb = (typed: string): Verb | undefined => VERBS.find((verb) => verb === typed);

const HELP_FLAGS = ["--help", "-h"];

/** What a test may stand in for; each is the real thing when absent. */
export interface Deps {
  exec?: Exec;
  config?: Config;
  cwd?: string;
  /** The folder the command was typed in no longer exists, so this is running from another. */
  cwdGone?: boolean;
  now?: () => Date;
  nodeVersion?: string;
  /** The process `reap --self` finds its session from. */
  pid?: string;
  sleep?: (milliseconds: number) => void;
}

type ExitCode = Result<number, Refusal>;

interface Call {
  argv: string[];
  io: Io;
  deps: Deps;
}

interface VerbCall extends Call {
  verb: Verb;
}

const machineOf = ({ exec = realExec, config = loadConfig() }: Deps) => ({ exec, config });

const nowOf = ({ now = () => new Date() }: Deps) => now;

const clockOf = (deps: Deps): Clock => ({
  now: () => nowOf(deps)().getTime(),
  sleep: deps.sleep ?? pause,
});

const inContext = ({ io, deps }: Pick<Call, "io" | "deps">) =>
  openContext({ io, cwd: deps.cwd, ...machineOf(deps) });

/** Refuses whatever the verb does not say it `takes`, and returns nothing it left out. */
function parsed<OwnSpec extends Spec, Taken extends "positionals" | "rest" = never>({
  argv,
  deps,
  verb,
  spec,
  takes = [],
}: Pick<VerbCall, "argv" | "deps" | "verb"> & { spec: OwnSpec; takes?: Taken[] }): Result<
  Pick<Parsed<OwnSpec>, "flags" | Taken>,
  Refusal
> {
  const taken: string[] = takes;
  return parseArgs({ argv, spec, verb }).andThen((args): Result<Parsed<OwnSpec>, Refusal> => {
    const [word] = args.positionals;
    if (word !== undefined && !taken.includes("positionals"))
      return refuse({ reason: "UNEXPECTED_WORD", verb, word });
    if (args.rest.length && !taken.includes("rest"))
      return refuse({ reason: "NOTHING_AFTER_DASHES", verb });
    return deps.cwdGone ? refuseRelativePaths({ verb, ...args }).map(() => args) : ok(args);
  });
}

function runList({ call, context }: { call: VerbCall; context: Context }) {
  return ({ flags }: Pick<Parsed<typeof LIST>, "flags">): ExitCode =>
    parseKind({ verb: "list", kind: flags.kind }).map((kind) => {
      const { available = false, disconnected = false } = flags;
      const options = { available, kind, disconnected };
      const rows = listAll({ context, options });
      if (flags.json) context.io.out(`${JSON.stringify(rows, null, 2)}\n`);
      else {
        printTable({ context, rows, options });
        reportWatch({ context, clock: clockOf(call.deps) });
      }
      return 0;
    });
}

function runReap(call: VerbCall): ExitCode {
  const { pid = String(process.pid) } = call.deps;
  return parsed({ ...call, spec: REAP })
    .andThen(({ flags }) => parseReap(flags))
    .andThen((request) =>
      inContext(call).andThen((context) =>
        reapVerb({ context, request, pid, clock: clockOf(call.deps) })
      )
    );
}

function runRename(call: VerbCall): ExitCode {
  return parsed({ ...call, spec: RENAME, takes: ["positionals"] }).andThen(
    ({ flags, positionals }) =>
      inContext(call).andThen((context): ExitCode => {
        const [from, to, ...others] = positionals;
        if (from === undefined || to === undefined || others.length)
          return refuse({ reason: "RENAME_USAGE" });
        return renameSession({ context, from, to, dry: flags["dry-run"] === true }).map(() => 0);
      })
  );
}

function runRoots(call: VerbCall): ExitCode {
  const { io, deps } = call;
  return parsed({ ...call, spec: ROOTS, takes: ["positionals"] }).andThen(
    ({ flags, positionals: words }) => {
      const { config } = machineOf(deps);
      return rootsVerb({ io, config, words, flags, cwd: deps.cwd ?? process.cwd() }).map(() => 0);
    }
  );
}

function runSetup(call: VerbCall): ExitCode {
  const { io, deps } = call;
  return parsed({ ...call, spec: SETUP }).andThen(({ flags }) => {
    const { root: roots = [], link, "dry-run": dry = false } = flags;
    const { cwd = process.cwd(), nodeVersion } = deps;
    return setup({ io, ...machineOf(deps), roots, link, cwd, nodeVersion, dry });
  });
}

function runVerbCall(call: VerbCall): ExitCode {
  const { deps } = call;
  const clock = clockOf(deps);
  switch (call.verb) {
    case "list":
      return parsed({ ...call, spec: LIST }).andThen((args) =>
        inContext(call).andThen((context) => runList({ call, context })(args))
      );
    case "start":
      return parsed({ ...call, spec: START, takes: ["rest"] }).andThen(({ flags, rest: extra }) =>
        inContext(call).andThen((context) => startVerb({ context, flags, extra, now: nowOf(deps) }))
      );
    case "resume":
      return parsed({ ...call, spec: RESUME, takes: ["rest"] }).andThen(({ flags, rest: extra }) =>
        inContext(call).andThen((context) => resumeVerb({ context, flags, extra, clock }))
      );
    case "stop":
      return parsed({ ...call, spec: STOP }).andThen(({ flags }) =>
        inContext(call).andThen((context) => stopVerb({ context, flags }))
      );
    case "restart":
      return parsed({ ...call, spec: RESTART, takes: ["rest"] }).andThen(({ flags, rest: extra }) =>
        inContext(call).andThen((context) => restartVerb({ context, flags, extra, clock }))
      );
    case "reap":
      return runReap(call);
    case "rename":
      return runRename(call);
    case "roots":
      return runRoots(call);
    case "setup":
      return runSetup(call);
    case "help":
      return printHelp(call.io);
  }
}

function printHelp(io: Io): ExitCode {
  io.out(USAGE);
  return ok(0);
}

/** The two verbs this tool runs itself under, detached. */
function runDetached({ argv: [verb, argument = ""], deps }: Call): ExitCode | undefined {
  const clock = clockOf(deps);
  const fresh = (io: Io) => openContext({ io, ...machineOf(deps) });
  if (verb === REAPER_VERB) return selfReaper({ file: argument, fresh, clock });
  if (verb !== WATCHER_VERB) return undefined;
  const { watchFile: file } = machineOf(deps).config;
  return ok(watcher({ name: argument, file, fresh, clock }));
}

function runCommand(call: Call): ExitCode {
  const { io } = call;
  const [typed = "help", ...argv] = call.argv;
  const end = argv.indexOf("--");
  const own = end < 0 ? argv : argv.slice(0, end);
  if ([typed, ...own].some((word) => HELP_FLAGS.includes(word))) return printHelp(io);
  const detached = runDetached(call);
  if (detached) return detached;
  const verb = asVerb(typed);
  if (!verb) return refuse({ reason: "UNKNOWN_VERB", verb: typed, verbs: VERBS });
  if ((verb === "restart" || verb === "resume") && own.includes("--continue"))
    return refuse({ reason: "CONTINUE_NOT_NEEDED", verb });
  return runVerbCall({ ...call, argv, verb });
}

export async function run({
  argv,
  io = stdio,
  deps = {},
}: {
  argv: string[];
  io?: Io;
  deps?: Deps;
}): Promise<number> {
  return runCommand({ argv, io, deps }).match(
    (exitCode) => exitCode,
    (refusal) => {
      io.err(`sessions: ${describeRefusal(refusal)}\n`);
      return 1;
    }
  );
}
