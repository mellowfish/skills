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
  type Ctx,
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
import { type Clock, REAPER_VERB, reapSelf, selfReaper } from "./self-reap.ts";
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
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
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
const STR = { type: "string" } as const;
const BOOL = { type: "boolean" } as const;

const SPECS: Record<string, Spec> = {
  list: { kind: STR, disconnected: BOOL, available: BOOL, json: BOOL },
  start: {
    dir: DIR,
    session: STR,
    label: STR,
    path: STR,
    continue: BOOL,
    prompt: STR,
    account: STR,
    brief: STR,
    branch: STR,
    checkout: STR,
    base: STR,
    pr: STR,
    name: STR,
    "no-fetch": BOOL,
    install: STR,
    "dry-run": DRY,
  },
  resume: {
    all: BOOL,
    dir: DIR,
    label: DIR,
    path: DIR,
    kind: STR,
    reattach: BOOL,
    prompt: STR,
    account: STR,
    "dry-run": DRY,
  },
  stop: {
    all: BOOL,
    dir: DIR,
    label: DIR,
    kind: STR,
    force: BOOL,
    "dry-run": DRY,
  },
  reap: {
    all: BOOL,
    self: BOOL,
    dir: DIR,
    label: DIR,
    path: DIR,
    "delete-branch": BOOL,
    "keep-branch": BOOL,
    force: BOOL,
    "dry-run": DRY,
  },
  restart: {
    all: BOOL,
    dir: DIR,
    label: DIR,
    kind: STR,
    force: BOOL,
    prompt: STR,
    account: STR,
    "dry-run": DRY,
  },
  rename: { "dry-run": DRY },
  roots: { depth: STR, label: STR, "dry-run": DRY },
  setup: { root: { type: "string", repeat: true }, link: STR, "dry-run": DRY },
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
  cfg?: Config;
  cwd?: string;
  /** The clock, for the timestamp a label-less start falls back to. */
  now?: () => Date;
  /** The Node version `setup` judges, when not this process's. */
  nodeVersion?: string;
  /** The process `reap --self` finds its session from, when not this one. */
  pid?: string;
  /** Blocks for a while, for the waits of `reap --self` and of the watcher. */
  sleep?: (ms: number) => void;
}

/** Read the machine once: accounts, the registry, and the roster refreshed from what is live. */
function context(io: Io, exec: Exec, cfg: Config): Ctx {
  const why = cfg.harness.notRunnable();
  if (why) throw new SessionsError(`${why} (\`sessions setup\` checks everything it needs)`);
  if (exec.run("tmux", ["-V"]).code !== 0)
    throw new SessionsError(
      "tmux is not installed — brew install tmux (`sessions setup` checks everything it needs)"
    );
  const accts = loadAccounts(cfg);
  const reg = Registry.load(exec, cfg, accts);
  // Capture renames before anything else: a name changed in the UI shows up only in the
  // registry, and only while that session lives, so every run is a chance to write it down.
  rosterSync(exec, cfg, accts, reg);
  return { exec, cfg, accts, reg, io };
}

const clockOf = (deps: Deps): Clock => ({
  now: () => (deps.now?.() ?? new Date()).getTime(),
  sleep: deps.sleep ?? pause,
});

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

/** One prompt sent to several sessions is never what anyone means, so it is refused outright. */
function refusePromptBroadcast(verb: string): never {
  throw new SessionsError(
    `${verb}: --prompt needs exactly one session — name one --dir (or one --label/--path), not a set`
  );
}

function kindOf(verb: string, v: unknown): Kind | undefined {
  if (v === undefined) return undefined;
  if (v === "primary" || v === "worktree") return v;
  throw new SessionsError(`${verb}: --kind takes primary or worktree, not '${String(v)}'`);
}

/**
 * What a verb was asked to act on: everything (`--all`, narrowed by `--kind`), or named folders, or
 * — for a worktree call — named labels/paths. Exactly one of those, never a mix.
 */
function selection(verb: string, f: Record<string, unknown>) {
  const labels = list(f.label);
  const paths = list(f.path);
  const kind = kindOf(verb, f.kind);
  const all = f.all === true;
  const repos = list(f.dir);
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
  if (f.prompt !== undefined && (all || named > 1 || sweep)) refusePromptBroadcast(verb);
  const wt =
    labels.length > 0 || paths.length > 0 || (verb === "resume" && kind === "worktree" && !all);
  if (wt && kind === "primary")
    throw new SessionsError(
      `${verb}: --label/--path name worktrees, which --kind primary excludes`
    );
  if (!all && !wt && !repos.length)
    throw new SessionsError(
      verb === "resume"
        ? "resume: name --dir, --label with --dir, --path, or pass --all"
        : `${verb}: name at least one --dir or --label, or pass --all`
    );
  return { all, repos, labels, paths, kind, wt };
}

/** `roots add <name> <path> [--depth N] [--label L]`, `roots remove <name>`, `roots list`. */
function roots(
  io: Io,
  cfg: Config,
  words: string[],
  f: Record<string, unknown>,
  cwd: string
): number {
  const [sub, ...args] = words;
  const flagged = f.depth !== undefined || f.label !== undefined;
  const dry = f["dry-run"] === true;
  if (sub === "add") {
    if (args.length !== 2)
      throw new SessionsError(
        "roots add: takes a name and a path — sessions roots add <name> <path>"
      );
    const { root, replaced } = addRoot(cfg, {
      name: args[0]!,
      path: args[1]!,
      depth: str(f.depth),
      label: str(f.label),
      cwd,
      dry,
    });
    const did = dry ? (replaced ? "would replace" : "would add") : replaced ? "replaced" : "added";
    io.out(`=> ${did} root ${root.name}: ${tilde(cfg, root.path)}\n`);
    return 0;
  }
  if (flagged) throw new SessionsError("roots: --depth and --label go with `roots add`");
  if (sub === "remove") {
    if (args.length !== 1)
      throw new SessionsError("roots remove: takes one name — sessions roots remove <name>");
    const root = removeRoot(cfg, args[0]!, dry);
    io.out(
      `=> ${dry ? "would remove" : "removed"} root ${root.name} (${tilde(cfg, root.path)}); its folders' sessions are untouched\n`
    );
    return 0;
  }
  if (sub === "list" || sub === undefined) {
    if (args.length) throw new SessionsError("roots list: takes nothing more");
    if (dry) throw new SessionsError("roots list: writes nothing, so it takes no --dry-run");
    const all = readRoots(cfg);
    if (!all.length) {
      io.out(
        "=> no roots — a folder is started by its path, or register the folder above several with `sessions roots add <name> <path>`\n"
      );
      return 0;
    }
    const w = Math.max(4, ...all.map((r) => r.name.length));
    for (const r of all)
      io.out(
        `${r.name.padEnd(w)} ${tilde(cfg, r.path)}${r.depth !== 1 ? ` (depth ${r.depth})` : ""}${r.label ? ` label "${r.label}"` : ""}\n`
      );
    return 0;
  }
  throw new SessionsError(`roots: takes add, remove or list, not '${sub}'`);
}

export async function run(argv: string[], io: Io = stdio, deps: Deps = {}): Promise<number> {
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
      const cfg = deps.cfg ?? loadConfig();
      return selfReaper(rest[0] ?? "", (own) => context(own, exec, cfg), clockOf(deps));
    }
    if (verb === WATCHER_VERB) {
      const exec = deps.exec ?? realExec;
      const cfg = deps.cfg ?? loadConfig();
      return watcher(rest[0] ?? "", cfg.watchFile, (own) => context(own, exec, cfg), clockOf(deps));
    }
    if (!VERBS.includes(verb))
      throw new SessionsError(`unknown verb '${verb}' — it takes: ${VERBS.join(", ")}`);
    if ((verb === "restart" || verb === "resume") && own.includes("--continue"))
      throw new SessionsError(
        `${verb}: --continue is not needed — ${verb} always resumes the conversation; drop it`
      );

    const { flags: f, positionals: words, rest: extra } = parseArgs(rest, SPECS[verb]!, verb);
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
      if (f.all) refuseReapAll();
      if (f["delete-branch"] && f["keep-branch"])
        throw new SessionsError("reap: --delete-branch and --keep-branch together — pass one");
      const named = [f.dir, f.label, f.path].some((v) => list(v).length > 0);
      if (f.self && (named || f.force))
        throw new SessionsError(
          "reap: --self is the session running the command, so it takes no --label, --dir, --path or --force"
        );
      if (!f.self && !list(f.label).length && !list(f.path).length)
        throw new SessionsError(
          "reap: name one --label (a session or worktree, without the wts- prefix) or --path (see `sessions list`), or pass --self from inside one"
        );
      if (list(f.label).length && list(f.path).length)
        throw new SessionsError("reap: --label and --path together — name the worktree one way");
      // Each worktree is judged on its own, and a branch flag is a person's answer about one.
      if (list(f.label).length + list(f.path).length > 1)
        throw new SessionsError(
          "reap: takes one worktree at a time — judge each, then reap it in its own command"
        );
    }
    const exec = deps.exec ?? realExec;
    const cfg = deps.cfg ?? loadConfig();
    if (verb === "roots") return roots(io, cfg, words, f, deps.cwd ?? process.cwd());
    if (verb === "setup")
      return setup(io, exec, cfg, {
        roots: list(f.root),
        link: str(f.link),
        cwd: deps.cwd ?? process.cwd(),
        nodeVersion: deps.nodeVersion,
        dry: f["dry-run"] === true,
      });
    const ctx = context(io, exec, cfg);
    const dry = f["dry-run"] === true;
    const cwd = deps.cwd;

    switch (verb) {
      case "list": {
        const kind = kindOf(verb, f.kind);
        const o = { available: f.available === true, kind, disconnected: f.disconnected === true };
        const rows = listAll(ctx, o);
        if (f.json) io.out(`${JSON.stringify(rows, null, 2)}\n`);
        else {
          printTable(ctx, rows, o);
          reportWatch(ctx, clockOf(deps));
        }
        return 0;
      }
      case "start": {
        const wtStart = WORKTREE_START_FLAGS.some((k) => k in f);
        const repos = list(f.dir);
        if (wtStart && f.session !== undefined)
          throw new SessionsError(
            "start: --session names a primary session — a worktree's is named by its --label"
          );
        if (f.prompt !== undefined && repos.length > 1) refusePromptBroadcast(verb);
        if (wtStart) {
          if (f.continue)
            throw new SessionsError(
              "start: --continue is refused for a worktree — a fresh worktree has no conversation; `sessions resume` continues an existing one"
            );
          if (repos.length !== 1)
            throw new SessionsError(
              `start: a worktree start takes exactly one --dir${repos.length ? ` (got ${repos.length})` : ""}`
            );
          startWorktree(ctx, {
            repo: repos[0]!,
            label: str(f.label),
            prompt: str(f.prompt),
            brief: str(f.brief),
            branch: str(f.branch),
            checkout: str(f.checkout),
            base: str(f.base),
            pr: str(f.pr),
            name: str(f.name),
            account: str(f.account),
            path: str(f.path),
            install: str(f.install),
            noFetch: f["no-fetch"] === true,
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
        return runVerb(
          ctx,
          PASS.start,
          planStart(ctx, startTargets(ctx, repos, { session: str(f.session), cwd }), {
            cont: f.continue === true,
            prompt: str(f.prompt),
            dry,
            account: str(f.account),
            extra,
            fromRoster: false,
          }),
          { dry }
        );
      }
      case "resume": {
        const sel = selection(verb, f);
        const wtOpts = {
          reattach: f.reattach === true,
          prompt: str(f.prompt),
          account: str(f.account),
          extra,
          dry,
        };
        const prim = (targets: Target[], fromRoster: boolean) =>
          planStart(ctx, targets, {
            cont: true,
            prompt: str(f.prompt),
            dry,
            account: str(f.account),
            extra,
            fromRoster,
          });
        if (f.reattach && !sel.wt && !(sel.all && sel.kind !== "primary"))
          throw new SessionsError(
            "resume: --reattach is for worktrees — add --kind worktree, --label or --path"
          );
        if (sel.wt) {
          const override = sel.paths.length > 0 && sel.labels.length > 0;
          if (sel.labels.length && !sel.paths.length && sel.repos.length !== 1)
            throw new SessionsError(
              "resume: --label needs exactly one --dir to find the worktree in — or use --path"
            );
          if (override && (sel.paths.length !== 1 || sel.labels.length !== 1))
            throw new SessionsError(
              "resume: --path with --label names one worktree's session — one --path, one --label"
            );
          const cands = selectWorktrees(ctx, sel, cwd);
          const plans = planResume(ctx, cands, {
            ...wtOpts,
            labelOverride: override ? sel.labels[0] : undefined,
            sweep: !sel.labels.length && !sel.paths.length,
          });
          return runVerb(ctx, PASS.resume, plans, { dry });
        }
        if (!sel.all)
          return runVerb(ctx, PASS.resume, prim(startTargets(ctx, sel.repos, { cwd }), false), {
            dry,
          });
        const plans: Planned[] = [];
        if (sel.kind !== "worktree") {
          let repos: Target[] = [];
          try {
            repos = rosterTargets(ctx);
          } catch (e) {
            // An empty roster is only an error when it is all that was asked for.
            if (sel.kind === "primary" || !(e instanceof SessionsError)) throw e;
            io.out("=> the roster is empty — no primary sessions to resume\n");
          }
          plans.push(...prim(repos, true));
        }
        if (sel.kind !== "primary") {
          const cands = selectWorktrees(ctx, { all: true, repos: [], labels: [], paths: [] }, cwd);
          if (!cands.length)
            info(ctx, "no linked worktrees in the repos on the roster or under a root");
          else plans.push(...planResume(ctx, cands, { ...wtOpts, sweep: true }));
        }
        return runVerb(ctx, PASS.resume, plans, {
          dry,
          ordered: true,
          kind: sel.kind,
          watch: clockOf(deps),
        });
      }
      case "stop": {
        const sel = selection(verb, f);
        const o = { force: f.force === true, dry };
        const plans: Planned[] = [];
        if (sel.wt)
          plans.push(
            ...planStopWorktrees(ctx, sessionsForLabels(ctx, sel.labels, sel.repos, cwd), o)
          );
        else {
          if (sel.kind !== "worktree") {
            const targets = sel.all ? runningTargets(ctx) : stopTargets(ctx, sel.repos, cwd);
            if (sel.all && !targets.length) info(ctx, "no ps- sessions running");
            else plans.push(...planStop(ctx, targets, o));
          }
          if (sel.all && sel.kind !== "primary") {
            const sessions = runningWorktreeSessions(ctx);
            if (!sessions.length) info(ctx, "no wts- sessions running");
            else plans.push(...planStopWorktrees(ctx, sessions, o));
          }
        }
        return runVerb(ctx, PASS.stop, plans, { dry, ordered: sel.all, kind: sel.kind });
      }
      case "reap": {
        const branch: BranchChoice | undefined = f["delete-branch"]
          ? "delete"
          : f["keep-branch"]
            ? "keep"
            : undefined;
        if (f.self)
          return reapSelf(ctx, {
            dry,
            choice: branch,
            pid: deps.pid ?? String(process.pid),
            clock: clockOf(deps),
          });
        const [wtPath] = list(f.path);
        const repos = list(f.dir);
        const target = reapTarget(
          ctx,
          wtPath !== undefined ? { path: wtPath, repos } : { label: list(f.label)[0]!, repos },
          cwd
        );
        if (!target) return 0;
        return reapWorktree(ctx, target, { force: f.force === true, dry, branch }) ? 0 : 1;
      }
      case "rename": {
        if (words.length !== 2)
          throw new SessionsError("rename: takes two names — sessions rename <session> <new name>");
        renameSession(ctx, words[0]!, words[1]!, dry);
        return 0;
      }
      case "restart": {
        const sel = selection(verb, f);
        const o = {
          force: f.force === true,
          dry,
          account: str(f.account),
          prompt: str(f.prompt),
          extra,
        };
        const plans: Planned[] = [];
        if (sel.wt)
          plans.push(
            ...planRestartWorktrees(ctx, sessionsForLabels(ctx, sel.labels, sel.repos, cwd), o)
          );
        else {
          if (sel.kind !== "worktree") {
            const targets = sel.all ? runningTargets(ctx) : restartTargets(ctx, sel.repos, cwd);
            if (sel.all && !targets.length) info(ctx, "no ps- sessions running");
            else plans.push(...planRestart(ctx, targets, o));
          }
          if (sel.all && sel.kind !== "primary") {
            const sessions = runningWorktreeSessions(ctx);
            if (!sessions.length) info(ctx, "no wts- sessions running");
            else plans.push(...planRestartWorktrees(ctx, sessions, o));
          }
        }
        return runVerb(ctx, PASS.restart, plans, {
          dry,
          ordered: sel.all,
          kind: sel.kind,
          // Said once, so nobody re-runs anything.
          note: ctx.cfg.harness.restartNote,
          watch: sel.all ? clockOf(deps) : undefined,
        });
      }
    }
    throw new SessionsError(`unknown verb '${verb}'`);
  } catch (e) {
    if (e instanceof SessionsError) {
      io.err(`sessions: ${e.message}\n`);
      return 1;
    }
    throw e;
  }
}
