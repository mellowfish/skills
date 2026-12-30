import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type Deps, run } from "../commands/cli.ts";
import type { Config } from "../machine/config.ts";
import {
  type Call,
  configFor,
  fakeExec,
  conversation as helperConversation,
  rosterText,
  tempHome,
  write,
} from "./helpers.ts";

/** The brief `start --brief` copies in: an untracked file to git, like any other. */
const BRIEF = ".claude/session-brief.md";

export interface TmuxSession {
  pid: string;
  dir: string;
  argv: string[];
}

export interface WorktreeOptions {
  branch?: string | null;
  dir?: string;
  locked?: string;
  residue?: boolean;
  dirty?: boolean;
  untracked?: boolean;
  conversation?: boolean;
}

export interface GitWorktree {
  path: string;
  branch: string;
  head: string;
  locked?: string;
  gitdir: string;
  /** Uncommitted or untracked work: a plain `git worktree remove` refuses it. */
  dirty?: boolean;
  /** An untracked file, which git misses under `status.showUntrackedFiles=no`. */
  untracked?: boolean;
}

export interface GitRepo {
  branches: Set<string>;
  /** Each branch's tip, for `rev-parse --verify` and a merged PR's head to match. */
  tips: Map<string, string>;
  /** Branches merged into HEAD: `merge-base --is-ancestor` against HEAD passes, as `branch -d` does. */
  merged: Set<string>;
  /** The branch the main checkout has out; `main` when unset. */
  head?: string;
  /** Branches on origin (`refs/remotes/origin/<b>`), for `start --checkout`. */
  remotes?: Set<string>;
  /** What `ls-remote` answers: each branch on origin now, and its commit. */
  remoteTips: Map<string, string>;
  /** Branches whose every commit is already on origin/main (`merge-base --is-ancestor` against it passes). */
  onOrigin: Set<string>;
  /** Paths each branch touched since its merge base with origin/main. */
  changed: Map<string, string[]>;
  /** Branches whose touched paths match origin/main (`diff --quiet` passes). */
  landed: Set<string>;
  /** Each pushed branch's upstream, which reap must never take as proof the branch is merged. */
  upstream: Map<string, string>;
  worktrees: GitWorktree[];
  config: Record<string, string>;
}

export interface PrInfo {
  headRefName: string;
  headRefOid: string;
  state: string;
}

/**
 * A fake machine with state: tmux sessions come and go, `claude agents --json` answers from
 * `agents`, and a small git knows repos, linked worktrees, branches, locks and config. Repos and
 * worktrees are real directories under a temp home, so everything the code reads from disk is real;
 * only the commands that would touch a real session, branch or remote are faked.
 */
export function makeMachine(options: { accounts?: string; roster?: string } = {}) {
  const home = tempHome();
  const root = join(home, "code");
  mkdirSync(root, { recursive: true });
  const claude = write({ file: join(home, "bin", "claude"), body: "#!/bin/sh\n" });
  chmodSync(claude, 0o755);
  if (options.accounts)
    write({ file: join(home, ".config", "sessions", "accounts"), body: options.accounts });
  const config: Config = configFor({ home, env: { SESSIONS_CLAUDE: claude } });
  // One root, `code`, as most setups would have.
  write({ file: config.rootsFile, body: `code\t${root}\n` });
  if (options.roster)
    write({ file: config.rosterFile, body: rosterText({ root, spec: options.roster }) });

  const tmux = new Map<string, TmuxSession>();
  const agents: Record<string, unknown>[] = [];
  const repos = new Map<string, GitRepo>();
  const prs = new Map<string, PrInfo>();
  /** Each process's parent, for `ps -o ppid=`; a pid absent here has none we know of. */
  const parents = new Map<string, string>();
  /** What `for-each-ref --points-at HEAD` answers for a detached worktree, by path. */
  const pointsAt = new Map<string, string>();
  /** What `for-each-ref --contains` answers for a detached worktree, by path; nothing when unset. */
  const heldBy = new Map<string, string>();
  /** Run as `git fetch` or `git show-ref` runs, for what changes on the machine meanwhile. */
  const on: { fetch?: () => void; showRef?: () => void } = {};
  const fail = {
    newSession: false,
    /** Session names whose `new-session` fails, while every other launch succeeds. */
    newSessionFor: new Set<string>(),
    /** Session names whose `new-session` succeeds but whose claude exits at once. */
    diesFor: new Set<string>(),
    /** Session names whose `kill-session` fails, leaving them running. */
    killFor: new Set<string>(),
    fetch: false,
    checkout: false,
    pushRemote: false,
    /** `git worktree add` exits non-zero with the worktree made, or with only its branch left. */
    worktreeAdd: "" as "" | "hook" | "checkout",
    /** The `--install` command exits non-zero. */
    install: false,
    /** The `worktree-created` hook exits non-zero. */
    hook: false,
    /** `gh pr list`: "missing" is no gh on PATH (exit 127), "error" a failed call. */
    gh: "" as "" | "missing" | "error",
    mergeBase: false,
    /** `git diff --name-only` exits non-zero. */
    changedPaths: false,
  };
  /** `rev-list --count <range>` answers, by range; 0 for any other. */
  const revCounts = new Map<string, number>();
  /** Merged PRs by head name: the head oids `gh pr list --state merged` answers. */
  const mergedPrs = new Map<string, string[]>();
  /** A git call's own words, without the `-C` and `-c` pairs before them. */
  const gitWords = (args: string[]): string[] =>
    args[0] === "-C" || args[0] === "-c" ? gitWords(args.slice(2)) : args;
  let nextPid = 500;
  let nextSha = 1;
  const sha = () => `${(nextSha++).toString(16).padStart(7, "0")}${"a".repeat(33)}`;

  const repoOf = (dir: string) =>
    repos.has(dir)
      ? dir
      : [...repos.entries()].find(([, repo]) =>
          repo.worktrees.some((worktree) => worktree.path === dir)
        )?.[0];

  const exec = fakeExec(({ command, args: raw, options }: Call) => {
    if (command === claude && raw[0] === "agents") return JSON.stringify(agents);
    if (command === "ps") {
      const pid = raw[raw.indexOf("-p") + 1];
      if (raw.includes("ppid=")) {
        const parent = parents.get(pid!);
        return parent ? `${parent}\n` : undefined;
      }
      return [...tmux.values()].some((tmuxSession) => tmuxSession.pid === pid)
        ? `${claude} --remote-control x\n`
        : undefined;
    }
    if (command === "gh") {
      if (raw[0] === "pr" && raw[1] === "view") {
        const pullRequest = prs.get(raw[2]!);
        return pullRequest
          ? JSON.stringify(pullRequest)
          : { code: 1, stdout: "", stderr: "not found" };
      }
      if (raw[0] === "pr" && raw[1] === "list") {
        if (fail.gh === "missing") return { code: 127, stdout: "", stderr: "spawn gh ENOENT" };
        if (fail.gh === "error") return undefined;
        const mergedOids = mergedPrs.get(raw[raw.indexOf("--head") + 1]!) ?? [];
        return mergedOids.map((oid) => `${oid}\n`).join("");
      }
      return undefined;
    }
    if (command === "sh")
      return fail.install
        ? { code: 1, stdout: "resolving\nfetched 3\n", stderr: "ERR_WORKSPACE\n" }
        : "";
    if (command.endsWith("worktree-created"))
      return fail.hook ? { code: 3, stdout: "copying config\nno .env template\n", stderr: "" } : "";
    if (command === "git") {
      const args = gitWords(raw);
      const cwd = raw[0] === "-C" ? raw[1]! : (options?.cwd ?? "");
      const main = repoOf(cwd);
      const repo = main ? repos.get(main) : undefined;
      const here = repo?.worktrees.find((worktree) => worktree.path === cwd);
      const [first, second] = args;
      if (first === "worktree" && second === "list") {
        if (!repo || !main) return undefined;
        const blocks = [`worktree ${main}\nHEAD ${sha()}\nbranch refs/heads/main\n`];
        for (const worktree of repo.worktrees)
          blocks.push(
            `worktree ${worktree.path}\nHEAD ${worktree.head}\n${worktree.branch ? `branch refs/heads/${worktree.branch}` : "detached"}\n`
          );
        return blocks.join("\n") + "\n";
      }
      if (first === "worktree" && second === "add") {
        const worktreePath = args.at(-2)!;
        const branchFlagAt = args.indexOf("-b");
        const reason = args[args.indexOf("--reason") + 1];
        if (!repo) return undefined;
        const gitdir = join(home, "gitdirs", basename(worktreePath));
        mkdirSync(gitdir, { recursive: true });
        mkdirSync(worktreePath, { recursive: true });
        writeFileSync(join(worktreePath, ".git"), `gitdir: ${gitdir}\n`);
        // With -b a new branch; without, the existing branch named last is checked out.
        const branch = branchFlagAt >= 0 ? args[branchFlagAt + 1]! : args.at(-1)!;
        const head = (branchFlagAt < 0 && repo.tips.get(branch!)) || sha();
        repo.branches.add(branch!);
        repo.tips.set(branch!, head);
        if (fail.worktreeAdd === "checkout") {
          rmSync(worktreePath, { recursive: true });
          return { code: 128, stdout: "", stderr: "smudge filter lfs failed" };
        }
        repo.worktrees.push({ path: worktreePath, branch, head, locked: reason, gitdir });
        if (fail.worktreeAdd === "hook") return { code: 1, stdout: "", stderr: "hook failed" };
        return "";
      }
      if (first === "worktree" && second === "remove") {
        const path = args.at(-1)!;
        const worktree = repo?.worktrees.find((other) => other.path === path);
        if (!repo || !worktree) return undefined;
        if (worktree.locked)
          return { code: 128, stdout: "", stderr: "cannot remove a locked working tree" };
        const hidesUntracked =
          repo.config["status.showUntrackedFiles"] === "no" &&
          !raw.includes("status.showUntrackedFiles=all");
        const seen = worktree.dirty || (worktree.untracked && !hidesUntracked);
        if ((seen || existsSync(join(path, BRIEF))) && !args.includes("--force"))
          return { code: 128, stdout: "", stderr: "contains modified or untracked files" };
        repo.worktrees = repo.worktrees.filter((other) => other !== worktree);
        rmSync(join(path, ".git"), { force: true });
        return "";
      }
      if (first === "worktree" && (second === "unlock" || second === "lock")) {
        const worktree = repo?.worktrees.find((other) => other.path === args.at(-1));
        if (!worktree) return undefined;
        worktree.locked = second === "lock" ? args[args.indexOf("--reason") + 1] : undefined;
        return "";
      }
      if (first === "branch" && second === "-D") {
        if (!repo?.branches.delete(args[2]!)) return undefined;
        return "";
      }
      if (first === "branch" && second === "-d") {
        if (!repo?.merged.has(args[2]!)) return { code: 1, stdout: "", stderr: "not fully merged" };
        repo.branches.delete(args[2]!);
        return "";
      }
      if (first === "status") {
        if (!here) return undefined;
        const brief = existsSync(join(here.path, BRIEF)) ? `?? ${BRIEF}\n` : "";
        return `${here.dirty ? " M file\n" : ""}${here.untracked ? "?? notes.md\n" : ""}${brief}`;
      }
      if (first === "merge-base") {
        const branch = args.find((arg) => arg.startsWith("refs/heads/"))?.slice(11) ?? "";
        if (args[1] === "--is-ancestor")
          return (args.at(-1) === "origin/main" ? repo?.onOrigin : repo?.merged)?.has(branch)
            ? ""
            : undefined;
        return fail.mergeBase || !repo?.branches.has(branch) ? undefined : "base000\n";
      }
      if (first === "diff") {
        const branch = args.find((arg) => arg.startsWith("refs/heads/"))?.slice(11) ?? "";
        if (args[1] === "--name-only") {
          if (fail.changedPaths) return undefined;
          const end = args.includes("-z") ? "\0" : "\n";
          return (repo?.changed.get(branch) ?? []).map((file) => `${file}${end}`).join("");
        }
        if (args[1] === "--quiet") return repo?.landed.has(branch) ? "" : undefined;
      }
      if (first === "config") {
        if (args[1] === "--get" || args[1] === "--get-all") {
          const value = repo?.config[args[2]!];
          return value === undefined ? undefined : `${value}\n`;
        }
        if (fail.pushRemote) return { code: 1, stdout: "", stderr: "" };
        if (repo) repo.config[args[1]!] = args[2]!;
        return "";
      }
      if (first === "rev-parse") {
        if (args.includes("--verify")) {
          if (args.at(-1) === "HEAD") return here ? `${here.head}\n` : undefined;
          const branch = args.at(-1)!.replace("refs/heads/", "");
          return repo?.branches.has(branch) ? `${repo.tips.get(branch) ?? sha()}\n` : undefined;
        }
        if (args.at(-1)!.endsWith("@{upstream}")) {
          const up = repo?.upstream.get(args.at(-1)!.replace(/@\{upstream\}$/, ""));
          return up ? `${up}\n` : undefined;
        }
        if (args.includes("--git-common-dir")) return main ? `${main}/.git\n` : undefined;
        if (args.includes("--git-path"))
          return here ? join(here.gitdir, args.at(-1)!) + "\n" : undefined;
        if (args.includes("--abbrev-ref"))
          return main ? `${here ? here.branch || "HEAD" : "main"}\n` : undefined;
      }
      if (first === "for-each-ref") {
        const at = (args.some((arg) => arg.startsWith("--contains")) ? heldBy : pointsAt).get(cwd);
        return at ? `${at}\n` : "";
      }
      if (first === "check-ref-format")
        return /[\s~^:?*[\\]|\.\./.test(args.at(-1)!) ? undefined : "";
      if (first === "symbolic-ref")
        return args.at(-1) === "HEAD" ? `${repo?.head ?? "main"}\n` : "origin/main\n";
      if (first === "ls-remote") {
        if (fail.fetch) return { code: 128, stdout: "", stderr: "could not read from remote" };
        const oid = repo?.remoteTips.get(args.at(-1)!.replace("refs/heads/", ""));
        return oid ? `${oid}\t${args.at(-1)}\n` : "";
      }
      if (first === "fetch") {
        on.fetch?.();
        return fail.fetch ? undefined : "";
      }
      if (first === "show-ref") {
        on.showRef?.();
        const ref = args.at(-1)!;
        if (ref.startsWith("refs/remotes/origin/"))
          return repo?.remotes?.has(ref.slice("refs/remotes/origin/".length)) ? "" : undefined;
        return repo?.branches.has(ref.replace("refs/heads/", "")) ? "" : undefined;
      }
      if (first === "rev-list" && args[1] === "--count") return `${revCounts.get(args[2]!) ?? 0}\n`;
      if (first === "cat-file") return "";
      if (first === "checkout") {
        if (fail.checkout || !here) return undefined;
        here.branch = args.at(-1)!;
        return "";
      }
      return undefined;
    }
    if (command !== "tmux") return undefined;
    const target = (raw[raw.indexOf("-t") + 1] ?? "").replace(/^=/, "");
    switch (raw[0]) {
      case "-V":
        return "tmux 3.7\n";
      case "list-sessions":
        return [...tmux.keys()].join("\n") + "\n";
      case "list-panes":
        return (
          [...tmux.entries()]
            .map(([name, tmuxSession]) => `${tmuxSession.dir}\t${tmuxSession.pid}\t${name}`)
            .join("\n") + "\n"
        );
      case "has-session":
        return tmux.has(target) ? "" : undefined;
      case "kill-session":
        if (fail.killFor.has(target)) return { code: 1, stdout: "", stderr: "server is busy" };
        return tmux.delete(target) ? "" : undefined;
      case "new-session": {
        const name = raw[raw.indexOf("-s") + 1];
        if (fail.newSession || fail.newSessionFor.has(name!) || tmux.has(name!))
          return { code: 1, stdout: "", stderr: "duplicate session" };
        if (fail.diesFor.has(name!)) return "";
        const dir = raw[raw.indexOf("-c") + 1]!;
        tmux.set(name!, { pid: String(nextPid++), dir, argv: raw.slice(raw.indexOf("-c") + 2) });
        return "";
      }
      case "display-message": {
        const tmuxSession = tmux.get(target);
        if (!tmuxSession) return undefined;
        const format = raw.at(-1);
        if (format === "#{pane_pid}") return `${tmuxSession.pid}\n`;
        if (format === "#{session_path}" || format === "#{pane_current_path}")
          return `${tmuxSession.dir}\n`;
        if (format === "#{pane_current_command}") return "2.1.300\n";
        return "";
      }
      case "capture-pane":
        return "";
    }
    return undefined;
  });

  /** A main checkout under the code root. */
  const repo = ({ name, config = {} }: { name: string; config?: Record<string, string> }) => {
    const dir = join(root, name);
    mkdirSync(join(dir, ".git"), { recursive: true });
    repos.set(dir, {
      branches: new Set(["main"]),
      tips: new Map(),
      merged: new Set(),
      remoteTips: new Map(),
      onOrigin: new Set(),
      changed: new Map(),
      landed: new Set(),
      upstream: new Map(),
      worktrees: [],
      config,
    });
    return dir;
  };

  /**
   * A linked worktree that already exists, as a reboot leaves one. `dir` defaults to the folder
   * `start` uses; a hand-made one passes its own. It has had a conversation unless told otherwise.
   */
  const worktree = ({
    repoName,
    label,
    ...options
  }: { repoName: string; label: string } & WorktreeOptions) => {
    const main = join(root, repoName);
    const dir = options.dir ?? join(main, ".claude", "worktrees", label);
    const gitdir = join(home, "gitdirs", basename(dir));
    mkdirSync(gitdir, { recursive: true });
    mkdirSync(dir, { recursive: true });
    if (!options.residue) writeFileSync(join(dir, ".git"), `gitdir: ${gitdir}\n`);
    const branch = options.branch === null ? "" : (options.branch ?? `claude/${label}`);
    const repo = repos.get(main)!;
    const head = sha();
    if (branch) {
      repo.branches.add(branch);
      repo.tips.set(branch, head);
    }
    repo.worktrees.push({
      path: dir,
      branch,
      head,
      locked: options.locked,
      gitdir,
      dirty: options.dirty,
      untracked: options.untracked,
    });
    if (options.conversation !== false) conversation({ dir });
    return dir;
  };

  /** A live session, registered with claude unless told otherwise. */
  const live = ({
    name,
    dir,
    agent = {},
  }: {
    name: string;
    dir: string;
    agent?: Record<string, unknown>;
  }) => {
    const pid = String(nextPid++);
    tmux.set(name, { pid, dir, argv: ["claude"] });
    if (agent.registered !== false)
      agents.push({ pid: Number(pid), cwd: dir, status: "idle", name, ...agent });
    return pid;
  };

  /** A transcript for `dir` on the default account, so `--continue` there finds a conversation. */
  const conversation = ({ dir, entrypoint }: { dir: string; entrypoint?: string }) =>
    helperConversation({
      configDir: config.env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
      dir,
      entrypoint,
    });

  const io = {
    stdout: "",
    stderr: "",
    out: (text: string) => void (io.stdout += text),
    err: (text: string) => void (io.stderr += text),
  };
  const clock = { now: new Date(2026, 10, 20, 9, 5, 7) };
  const sessions = ({
    argv,
    cwd = root,
    deps = {},
  }: {
    argv: string[];
    cwd?: string;
    deps?: Deps;
  }) => {
    io.stdout = "";
    io.stderr = "";
    return run({ argv, io, deps: { exec, config, cwd, now: () => clock.now, ...deps } });
  };
  const calls = ({ command, verb }: { command: string; verb?: string }) =>
    exec.calls.filter((call) => call.command === command && (!verb || call.args.includes(verb)));
  const git = (...prefix: string[]) =>
    exec.calls.filter(
      (call) =>
        call.command === "git" && prefix.every((part, index) => gitWords(call.args)[index] === part)
    );
  const launches = () =>
    exec.calls.filter((call) => call.command === "tmux" && call.args[0] === "new-session");
  const kills = () =>
    exec.calls.filter((call) => call.command === "tmux" && call.args[0] === "kill-session");
  /** The git subcommands run so far that write — everything but the read-only ones. */
  const gitWrites = () =>
    exec.calls
      .filter((call) => call.command === "git")
      .map((call) => gitWords(call.args))
      .filter((args) => {
        const line = args.join(" ");
        return !/^(worktree list|rev-parse|for-each-ref|config --get|symbolic-ref|check-ref-format|show-ref|cat-file|status|merge-base|diff|ls-remote)/.test(
          line
        );
      })
      .map((args) => args.join(" "));
  return {
    home,
    root,
    claude,
    config,
    tmux,
    agents,
    repos,
    prs,
    mergedPrs,
    revCounts,
    parents,
    pointsAt,
    heldBy,
    on,
    fail,
    exec,
    io,
    clock,
    repo,
    worktree,
    live,
    conversation,
    sessions,
    calls,
    git,
    launches,
    kills,
    gitWrites,
  };
}

export type Machine = ReturnType<typeof makeMachine>;
