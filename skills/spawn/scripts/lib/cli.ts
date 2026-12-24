/**
 * The command shell: verb dispatch, flags and help. Returns an exit code rather than exiting, so
 * tests drive it in-process with a fake machine.
 *
 * Every verb but `reap` and `rename` covers both kinds of session. A call is a worktree call when it
 * carries `--label` or `--path`, or — on `start` — any flag only a worktree has; `--dir` alone is
 * the folder's primary session. `reap`, the verb that removes worktrees, is worktree-only, and
 * `rename` primary-only. `roots` keeps the roots file and `setup` reports and fixes what the tool
 * needs; neither needs tmux or the harness to run.
 */
import { loadAccounts } from "./accounts.ts";
import { type Spec, parseArgs } from "./args.ts";
import { type Config, SessionsError, loadConfig } from "./config.ts";
import { type Exec, realExec } from "./exec.ts";
import { tilde } from "./folders.ts";
import { type Kind, listAll, printTable } from "./list.ts";
import { runVerb } from "./pass.ts";
import {
  type Context,
  type Io,
  type Target,
  planRestart,
  planStart,
  planStop,
  renameSession,
  restartTargets,
  rosterTargets,
  runningTargets,
  startTargets,
  stopTargets,
} from "./primary.ts";
import { type BranchChoice, reapTarget, reapWorktree, refuseReapAll } from "./reap.ts";
import { Registry } from "./registry.ts";
import { VERBS as PASS, type Planned, info, pause } from "./report.ts";
import { addRoot, readRoots, removeRoot } from "./roots.ts";
import { rosterSync } from "./roster.ts";
import { type Clock, REAPER_VERB, reapSelf, selfReaper } from "./selfReap.ts";
import { setup } from "./setup.ts";
import { USAGE } from "./usage.ts";
import { WATCHER_VERB, reportWatch, watcher } from "./watch.ts";
import {
  planRestartWorktrees,
  planResume,
  planStopWorktrees,
  runningWorktreeSessions,
  selectWorktrees,
  sessionsForLabels,
  startWorktree,
} from "./worktree.ts";

export type { Io };
export { USAGE };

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
];

const DRY = { type: "boolean", short: "n" } as const;
const DIR = { type: "string", repeat: true } as const;
const STRING = { type: "string" } as const;
const BOOLEAN = { type: "boolean" } as const;

const SPECS: Record<string, Spec> = {
  list: { kind: STRING, disconnected: BOOLEAN, available: BOOLEAN, json: BOOLEAN },
  start: {
    dir: DIR,
    session: STRING,
    label: STRING,
    path: STRING,
    continue: BOOLEAN,
    prompt: STRING,
    account: STRING,
    brief: STRING,
    branch: STRING,
    checkout: STRING,
    base: STRING,
    pr: STRING,
    name: STRING,
    "no-fetch": BOOLEAN,
    install: STRING,
    "dry-run": DRY,
  },
  resume: {
    all: BOOLEAN,
    dir: DIR,
    label: DIR,
    path: DIR,
    kind: STRING,
    reattach: BOOLEAN,
    prompt: STRING,
    account: STRING,
    "dry-run": DRY,
  },
  stop: {
    all: BOOLEAN,
    dir: DIR,
    label: DIR,
    kind: STRING,
    force: BOOLEAN,
    "dry-run": DRY,
  },
  reap: {
    all: BOOLEAN,
    self: BOOLEAN,
    dir: DIR,
    label: DIR,
    path: DIR,
    "delete-branch": BOOLEAN,
    "keep-branch": BOOLEAN,
    force: BOOLEAN,
    "dry-run": DRY,
  },
  restart: {
    all: BOOLEAN,
    dir: DIR,
    label: DIR,
    kind: STRING,
    force: BOOLEAN,
    prompt: STRING,
    account: STRING,
    "dry-run": DRY,
  },
  rename: { "dry-run": DRY },
  roots: { depth: STRING, label: STRING, "dry-run": DRY },
  setup: { root: { type: "string", repeat: true }, link: STRING, "dry-run": DRY },
};

/** The verbs that take words of their own: `rename <from> <to>`, `roots add <name> <path>`. */
const POSITIONAL = ["rename", "roots"];

/** Flags that only a worktree start has; any of them makes a `start` a worktree call. */
const WORKTREE_START_FLAGS = [
  "label",
  "path",
  "brief",
  "branch",
  "checkout",
  "base",
  "pr",
  "name",
  "no-fetch",
  "install",
];

export interface Deps {
  exec?: Exec;
  config?: Config;
  cwd?: string;
  /** The clock, for the timestamp a label-less start falls back to. */
  now?: () => Date;
  /** The Node version `setup` judges, when not this process's. */
  nodeVersion?: string;
  /** The process `reap --self` finds its session from, when not this one. */
  pid?: string;
  /** Blocks for a while, for the waits of `reap --self` and of the watcher. */
  sleep?: (milliseconds: number) => void;
}

/** Read the machine once: accounts, the registry, and the roster refreshed from what is live. */
function makeContext({ io, exec, config }: { io: Io; exec: Exec; config: Config }): Context {
  const why = config.harness.notRunnable();
  if (why) throw new SessionsError(`${why} (\`sessions setup\` checks everything it needs)`);
  if (exec.run({ command: "tmux", args: ["-V"] }).code !== 0)
    throw new SessionsError(
      "tmux is not installed — brew install tmux (`sessions setup` checks everything it needs)"
    );
  const accounts = loadAccounts(config);
  const registry = Registry.load({ exec, config, accounts });
  // Capture renames before anything else: a name changed in the UI shows up only in the
  // registry, and only while that session lives, so every run is a chance to write it down.
  rosterSync({ exec, config, accounts, registry });
  return { exec, config, accounts, registry, io };
}

const clockOf = (deps: Deps): Clock => ({
  now: () => (deps.now?.() ?? new Date()).getTime(),
  sleep: deps.sleep ?? pause,
});

const stringOrUndefined = (value: unknown) => (typeof value === "string" ? value : undefined);
const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);

/** One prompt sent to several sessions is never what anyone means, so it is refused outright. */
function refusePromptBroadcast(verb: string): never {
  throw new SessionsError(
    `${verb}: --prompt needs exactly one session — name one --dir (or one --label/--path), not a set`
  );
}

function kindOf({ verb, value }: { verb: string; value: unknown }): Kind | undefined {
  if (value === undefined) return undefined;
  if (value === "primary" || value === "worktree") return value;
  throw new SessionsError(`${verb}: --kind takes primary or worktree, not '${String(value)}'`);
}

/**
 * What a verb was asked to act on: everything (`--all`, narrowed by `--kind`), or named folders, or
 * — for a worktree call — named labels/paths. Exactly one of those, never a mix.
 */
function selectionFrom({ verb, flags }: { verb: string; flags: Record<string, unknown> }) {
  const labels = list(flags.label);
  const paths = list(flags.path);
  const kind = kindOf({ verb, value: flags.kind });
  const all = flags.all === true;
  const repos = list(flags.dir);
  if (all && (repos.length || labels.length || paths.length))
    throw new SessionsError(
      `${verb}: --all and --dir/--label/--path together — pass one or the other`
    );
  if (!all && kind && !(verb === "resume" && repos.length))
    throw new SessionsError(
      `${verb}: --kind narrows --all${verb === "resume" ? " (or one --dir's worktrees)" : ""} — add it, or drop --kind`
    );
  const named = labels.length || paths.length ? labels.length + paths.length : repos.length;
  const sweep = !labels.length && !paths.length && kind === "worktree";
  if (flags.prompt !== undefined && (all || named > 1 || sweep)) refusePromptBroadcast(verb);
  const worktree =
    labels.length > 0 || paths.length > 0 || (verb === "resume" && kind === "worktree" && !all);
  if (worktree && kind === "primary")
    throw new SessionsError(
      `${verb}: --label/--path name worktrees, which --kind primary excludes`
    );
  if (!all && !worktree && !repos.length)
    throw new SessionsError(
      verb === "resume"
        ? "resume: name --dir, --label with --dir, --path, or pass --all"
        : `${verb}: name at least one --dir or --label, or pass --all`
    );
  return { all, repos, labels, paths, kind, worktree };
}

/** `roots add <name> <path> [--depth N] [--label L]`, `roots remove <name>`, `roots list`. */
function roots({
  io,
  config,
  words,
  flags,
  cwd,
}: {
  io: Io;
  config: Config;
  words: string[];
  flags: Record<string, unknown>;
  cwd: string;
}): number {
  const [action, ...args] = words;
  const flagged = flags.depth !== undefined || flags.label !== undefined;
  const dry = flags["dry-run"] === true;
  if (action === "add") {
    if (args.length !== 2)
      throw new SessionsError(
        "roots add: takes a name and a path — sessions roots add <name> <path>"
      );
    const { root, replaced } = addRoot({
      config,
      name: args[0]!,
      path: args[1]!,
      depth: stringOrUndefined(flags.depth),
      label: stringOrUndefined(flags.label),
      cwd,
      dry,
    });
    const did = dry ? (replaced ? "would replace" : "would add") : replaced ? "replaced" : "added";
    io.out(`=> ${did} root ${root.name}: ${tilde({ config, path: root.path })}\n`);
    return 0;
  }
  if (flagged) throw new SessionsError("roots: --depth and --label go with `roots add`");
  if (action === "remove") {
    if (args.length !== 1)
      throw new SessionsError("roots remove: takes one name — sessions roots remove <name>");
    const root = removeRoot({ config, name: args[0]!, dry });
    io.out(
      `=> ${dry ? "would remove" : "removed"} root ${root.name} (${tilde({ config, path: root.path })}); its folders' sessions are untouched\n`
    );
    return 0;
  }
  if (action === "list" || action === undefined) {
    if (args.length) throw new SessionsError("roots list: takes nothing more");
    if (dry) throw new SessionsError("roots list: writes nothing, so it takes no --dry-run");
    const all = readRoots(config);
    if (!all.length) {
      io.out(
        "=> no roots — a folder is started by its path, or register the folder above several with `sessions roots add <name> <path>`\n"
      );
      return 0;
    }
    const width = Math.max(4, ...all.map((root) => root.name.length));
    for (const root of all)
      io.out(
        `${root.name.padEnd(width)} ${tilde({ config, path: root.path })}${root.depth !== 1 ? ` (depth ${root.depth})` : ""}${root.label ? ` label "${root.label}"` : ""}\n`
      );
    return 0;
  }
  throw new SessionsError(`roots: takes add, remove or list, not '${action}'`);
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
  const [verb, ...rest] = argv;
  try {
    if (verb === undefined || verb === "help" || verb === "--help" || verb === "-h") {
      io.out(USAGE);
      return 0;
    }
    const own = rest.indexOf("--") < 0 ? rest : rest.slice(0, rest.indexOf("--"));
    if (own.includes("--help") || own.includes("-h")) {
      io.out(USAGE);
      return 0;
    }
    if (verb === REAPER_VERB) {
      const exec = deps.exec ?? realExec;
      const config = deps.config ?? loadConfig();
      return selfReaper({
        file: rest[0] ?? "",
        fresh: (own) => makeContext({ io: own, exec, config }),
        clock: clockOf(deps),
      });
    }
    if (verb === WATCHER_VERB) {
      const exec = deps.exec ?? realExec;
      const config = deps.config ?? loadConfig();
      return watcher({
        name: rest[0] ?? "",
        file: config.watchFile,
        fresh: (own) => makeContext({ io: own, exec, config }),
        clock: clockOf(deps),
      });
    }
    if (!VERBS.includes(verb))
      throw new SessionsError(`unknown verb '${verb}' — it takes: ${VERBS.join(", ")}`);
    if ((verb === "restart" || verb === "resume") && own.includes("--continue"))
      throw new SessionsError(
        `${verb}: --continue is not needed — ${verb} always resumes the conversation; drop it`
      );

    const {
      flags,
      positionals: words,
      rest: extra,
    } = parseArgs({ argv: rest, spec: SPECS[verb]!, verb });
    if (words.length && !POSITIONAL.includes(verb))
      throw new SessionsError(
        `${verb}: unexpected '${words[0]}' — every argument is a flag (see \`sessions help\`)`
      );
    if (
      (verb === "list" || verb === "reap" || verb === "setup" || POSITIONAL.includes(verb)) &&
      extra.length
    )
      throw new SessionsError(
        `${verb}: takes nothing after -- — that is for the harness's args on a launch`
      );
    if (verb === "reap") {
      if (flags.all) refuseReapAll();
      if (flags["delete-branch"] && flags["keep-branch"])
        throw new SessionsError("reap: --delete-branch and --keep-branch together — pass one");
      const named = [flags.dir, flags.label, flags.path].some((value) => list(value).length > 0);
      if (flags.self && (named || flags.force))
        throw new SessionsError(
          "reap: --self is the session running the command, so it takes no --label, --dir, --path or --force"
        );
      if (!flags.self && !list(flags.label).length && !list(flags.path).length)
        throw new SessionsError(
          "reap: name one --label (a session or worktree, without the wts- prefix) or --path (see `sessions list`), or pass --self from inside one"
        );
      if (list(flags.label).length && list(flags.path).length)
        throw new SessionsError("reap: --label and --path together — name the worktree one way");
      // Each worktree is judged on its own, and a branch flag is a person's answer about one.
      if (list(flags.label).length + list(flags.path).length > 1)
        throw new SessionsError(
          "reap: takes one worktree at a time — judge each, then reap it in its own command"
        );
    }
    const exec = deps.exec ?? realExec;
    const config = deps.config ?? loadConfig();
    if (verb === "roots")
      return roots({ io, config, words, flags, cwd: deps.cwd ?? process.cwd() });
    if (verb === "setup")
      return setup({
        io,
        exec,
        config,
        roots: list(flags.root),
        link: stringOrUndefined(flags.link),
        cwd: deps.cwd ?? process.cwd(),
        nodeVersion: deps.nodeVersion,
        dry: flags["dry-run"] === true,
      });
    const context = makeContext({ io, exec, config });
    const dry = flags["dry-run"] === true;
    const cwd = deps.cwd;

    switch (verb) {
      case "list": {
        const kind = kindOf({ verb, value: flags.kind });
        const options = {
          available: flags.available === true,
          kind,
          disconnected: flags.disconnected === true,
        };
        const rows = listAll({ context, ...options });
        if (flags.json) io.out(`${JSON.stringify(rows, null, 2)}\n`);
        else {
          printTable({ context, rows, ...options });
          reportWatch({ context, clock: clockOf(deps) });
        }
        return 0;
      }
      case "start": {
        const hasWorktreeFlag = WORKTREE_START_FLAGS.some((name) => name in flags);
        const repos = list(flags.dir);
        if (hasWorktreeFlag && flags.session !== undefined)
          throw new SessionsError(
            "start: --session names a primary session — a worktree's is named by its --label"
          );
        if (flags.prompt !== undefined && repos.length > 1) refusePromptBroadcast(verb);
        if (hasWorktreeFlag) {
          if (flags.continue)
            throw new SessionsError(
              "start: --continue is refused for a worktree — a fresh worktree has no conversation; `sessions resume` continues an existing one"
            );
          if (repos.length !== 1)
            throw new SessionsError(
              `start: a worktree start takes exactly one --dir${repos.length ? ` (got ${repos.length})` : ""}`
            );
          startWorktree({
            context,
            repo: repos[0]!,
            label: stringOrUndefined(flags.label),
            prompt: stringOrUndefined(flags.prompt),
            brief: stringOrUndefined(flags.brief),
            branch: stringOrUndefined(flags.branch),
            checkout: stringOrUndefined(flags.checkout),
            base: stringOrUndefined(flags.base),
            pr: stringOrUndefined(flags.pr),
            name: stringOrUndefined(flags.name),
            account: stringOrUndefined(flags.account),
            path: stringOrUndefined(flags.path),
            install: stringOrUndefined(flags.install),
            noFetch: flags["no-fetch"] === true,
            dry,
            extra,
            cwd,
            now: deps.now,
          });
          return 0;
        }
        if (!repos.length)
          throw new SessionsError(
            "start: name at least one --dir — or `sessions resume --all` to bring back the roster"
          );
        return runVerb({
          context,
          verb: PASS.start,
          plans: planStart({
            context,
            targets: startTargets({
              context,
              typed: repos,
              session: stringOrUndefined(flags.session),
              cwd,
            }),
            continueConversation: flags.continue === true,
            prompt: stringOrUndefined(flags.prompt),
            dry,
            account: stringOrUndefined(flags.account),
            extra,
            fromRoster: false,
          }),
          dry,
        });
      }
      case "resume": {
        const selection = selectionFrom({ verb, flags });
        const worktreeOptions = {
          reattach: flags.reattach === true,
          prompt: stringOrUndefined(flags.prompt),
          account: stringOrUndefined(flags.account),
          extra,
          dry,
        };
        const startPrimaries = ({
          targets,
          fromRoster,
        }: {
          targets: Target[];
          fromRoster: boolean;
        }) =>
          planStart({
            context,
            targets,
            continueConversation: true,
            prompt: stringOrUndefined(flags.prompt),
            dry,
            account: stringOrUndefined(flags.account),
            extra,
            fromRoster,
          });
        if (
          flags.reattach &&
          !selection.worktree &&
          !(selection.all && selection.kind !== "primary")
        )
          throw new SessionsError(
            "resume: --reattach is for worktrees — add --kind worktree, --label or --path"
          );
        if (selection.worktree) {
          const override = selection.paths.length > 0 && selection.labels.length > 0;
          if (selection.labels.length && !selection.paths.length && selection.repos.length !== 1)
            throw new SessionsError(
              "resume: --label needs exactly one --dir to find the worktree in — or use --path"
            );
          if (override && (selection.paths.length !== 1 || selection.labels.length !== 1))
            throw new SessionsError(
              "resume: --path with --label names one worktree's session — one --path, one --label"
            );
          const candidates = selectWorktrees({ context, selection, cwd });
          const plans = planResume({
            context,
            candidates,
            ...worktreeOptions,
            labelOverride: override ? selection.labels[0] : undefined,
            sweep: !selection.labels.length && !selection.paths.length,
          });
          return runVerb({ context, verb: PASS.resume, plans, dry });
        }
        if (!selection.all)
          return runVerb({
            context,
            verb: PASS.resume,
            plans: startPrimaries({
              targets: startTargets({ context, typed: selection.repos, cwd }),
              fromRoster: false,
            }),
            dry,
          });
        const plans: Planned[] = [];
        if (selection.kind !== "worktree") {
          let repos: Target[] = [];
          try {
            repos = rosterTargets(context);
          } catch (error) {
            // An empty roster is only an error when it is all that was asked for.
            if (selection.kind === "primary" || !(error instanceof SessionsError)) throw error;
            io.out("=> the roster is empty — no primary sessions to resume\n");
          }
          plans.push(...startPrimaries({ targets: repos, fromRoster: true }));
        }
        if (selection.kind !== "primary") {
          const candidates = selectWorktrees({
            context,
            selection: { all: true, repos: [], labels: [], paths: [] },
            cwd,
          });
          if (!candidates.length)
            info({
              context,
              text: "no linked worktrees in the repos on the roster or under a root",
            });
          else plans.push(...planResume({ context, candidates, ...worktreeOptions, sweep: true }));
        }
        return runVerb({
          context,
          verb: PASS.resume,
          plans,
          dry,
          ordered: true,
          kind: selection.kind,
          watch: clockOf(deps),
        });
      }
      case "stop": {
        const selection = selectionFrom({ verb, flags });
        const options = { force: flags.force === true, dry };
        const plans: Planned[] = [];
        if (selection.worktree)
          plans.push(
            ...planStopWorktrees({
              context,
              sessions: sessionsForLabels({
                context,
                labels: selection.labels,
                repos: selection.repos,
                cwd,
              }),
              ...options,
            })
          );
        else {
          if (selection.kind !== "worktree") {
            const targets = selection.all
              ? runningTargets(context)
              : stopTargets({ context, typed: selection.repos, cwd });
            if (selection.all && !targets.length)
              info({ context, text: "no ps- sessions running" });
            else plans.push(...planStop({ context, targets, ...options }));
          }
          if (selection.all && selection.kind !== "primary") {
            const sessions = runningWorktreeSessions(context);
            if (!sessions.length) info({ context, text: "no wts- sessions running" });
            else plans.push(...planStopWorktrees({ context, sessions, ...options }));
          }
        }
        return runVerb({
          context,
          verb: PASS.stop,
          plans,
          dry,
          ordered: selection.all,
          kind: selection.kind,
        });
      }
      case "reap": {
        const branch: BranchChoice | undefined = flags["delete-branch"]
          ? "delete"
          : flags["keep-branch"]
            ? "keep"
            : undefined;
        if (flags.self)
          return reapSelf({
            context,
            dry,
            choice: branch,
            pid: deps.pid ?? String(process.pid),
            clock: clockOf(deps),
          });
        const [worktreePath] = list(flags.path);
        const repos = list(flags.dir);
        const target = reapTarget({
          context,
          selection:
            worktreePath !== undefined
              ? { path: worktreePath, repos }
              : { label: list(flags.label)[0]!, repos },
          cwd,
        });
        if (!target) return 0;
        return reapWorktree({ context, target, force: flags.force === true, dry, branch }) ? 0 : 1;
      }
      case "rename": {
        if (words.length !== 2)
          throw new SessionsError("rename: takes two names — sessions rename <session> <new name>");
        renameSession({ context, fromTyped: words[0]!, toTyped: words[1]!, dry });
        return 0;
      }
      case "restart": {
        const selection = selectionFrom({ verb, flags });
        const options = {
          force: flags.force === true,
          dry,
          account: stringOrUndefined(flags.account),
          prompt: stringOrUndefined(flags.prompt),
          extra,
        };
        const plans: Planned[] = [];
        if (selection.worktree)
          plans.push(
            ...planRestartWorktrees({
              context,
              sessions: sessionsForLabels({
                context,
                labels: selection.labels,
                repos: selection.repos,
                cwd,
              }),
              ...options,
            })
          );
        else {
          if (selection.kind !== "worktree") {
            const targets = selection.all
              ? runningTargets(context)
              : restartTargets({ context, typed: selection.repos, cwd });
            if (selection.all && !targets.length)
              info({ context, text: "no ps- sessions running" });
            else plans.push(...planRestart({ context, targets, ...options }));
          }
          if (selection.all && selection.kind !== "primary") {
            const sessions = runningWorktreeSessions(context);
            if (!sessions.length) info({ context, text: "no wts- sessions running" });
            else plans.push(...planRestartWorktrees({ context, sessions, ...options }));
          }
        }
        return runVerb({
          context,
          verb: PASS.restart,
          plans,
          dry,
          ordered: selection.all,
          kind: selection.kind,
          // Said once, so nobody re-runs anything.
          note: context.config.harness.restartNote,
          watch: selection.all ? clockOf(deps) : undefined,
        });
      }
    }
    throw new SessionsError(`unknown verb '${verb}'`);
  } catch (error) {
    if (error instanceof SessionsError) {
      io.err(`sessions: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
