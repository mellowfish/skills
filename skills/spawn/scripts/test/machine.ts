import fs from "node:fs";
import path from "node:path";
import { type Deps, run } from "../lib/cli.ts";
import type { Config } from "../lib/config.ts";
import {
  type Call,
  cfgFor,
  fakeExec,
  conversation as helperConversation,
  rosterText,
  tempHome,
  write,
} from "./helpers.ts";

/** The brief `start --brief` copies in: an untracked file to git, like any other. */
const BRIEF = ".claude/session-brief.md";

export interface Sess {
  pid: string;
  dir: string;
  argv: string[];
}

export interface GitWt {
  path: string;
  branch: string;
  head: string;
  locked?: string;
  gitdir: string;
  /** Uncommitted or untracked work: a plain `git worktree remove` refuses it. */
  dirty?: boolean;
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
  wts: GitWt[];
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
export function machine(o: { accounts?: string; roster?: string } = {}) {
  const home = tempHome();
  const root = path.join(home, "code");
  fs.mkdirSync(root, { recursive: true });
  const claude = write(path.join(home, "bin", "claude"), "#!/bin/sh\n");
  fs.chmodSync(claude, 0o755);
  if (o.accounts) write(path.join(home, ".config", "sessions", "accounts"), o.accounts);
  const cfg: Config = cfgFor(home, { SESSIONS_CLAUDE: claude });
  // One root, `code`, as most setups would have.
  write(cfg.rootsFile, `code\t${root}\n`);
  if (o.roster) write(cfg.rosterFile, rosterText(root, o.roster));

  const tmux = new Map<string, Sess>();
  const agents: Record<string, unknown>[] = [];
  const repos = new Map<string, GitRepo>();
  const prs = new Map<string, PrInfo>();
  /** Each process's parent, for `ps -o ppid=`; a pid absent here has none we know of. */
  const parents = new Map<string, string>();
  /** What `for-each-ref --points-at HEAD` answers for a detached worktree, by path. */
  const pointsAt = new Map<string, string>();
  /** What `for-each-ref --contains` answers for a detached worktree, by path; nothing when unset. */
  const heldBy = new Map<string, string>();
  /** Run as `git fetch` runs, for what changes on the machine meanwhile. */
  const on: { fetch?: () => void } = {};
  const fail = {
    newSession: false,
    /** Session names whose `new-session` fails, while every other launch succeeds. */
    newSessionFor: new Set<string>(),
    /** Session names whose `new-session` succeeds but whose claude exits at once. */
    diesFor: new Set<string>(),
    fetch: false,
    checkout: false,
    pushRemote: false,
    /** The `--install` command exits non-zero. */
    install: false,
    /** The `worktree-created` hook exits non-zero. */
    hook: false,
    /** `gh pr list`: "missing" is no gh on PATH (exit 127), "error" a failed call. */
    gh: "" as "" | "missing" | "error",
    mergeBase: false,
  };
  /** `rev-list --count <range>` answers, by range; 0 for any other. */
  const revCounts = new Map<string, number>();
  /** Merged PRs by head name: the head oids `gh pr list --state merged` answers. */
  const mergedPrs = new Map<string, string[]>();
  let nextPid = 500;
  let nextSha = 1;
  const sha = () => `${(nextSha++).toString(16).padStart(7, "0")}${"a".repeat(33)}`;

  const repoOf = (dir: string) =>
    repos.has(dir)
      ? dir
      : [...repos.entries()].find(([, r]) => r.wts.some((w) => w.path === dir))?.[0];

  const exec = fakeExec(({ cmd, args: raw, opts }: Call) => {
    if (cmd === claude && raw[0] === "agents") return JSON.stringify(agents);
    if (cmd === "ps") {
      const pid = raw[raw.indexOf("-p") + 1];
      if (raw.includes("ppid=")) {
        const pp = parents.get(pid!);
        return pp ? `${pp}\n` : undefined;
      }
      return [...tmux.values()].some((s) => s.pid === pid)
        ? `${claude} --remote-control x\n`
        : undefined;
    }
    if (cmd === "gh") {
      if (raw[0] === "pr" && raw[1] === "view") {
        const p = prs.get(raw[2]!);
        return p ? JSON.stringify(p) : { code: 1, stdout: "", stderr: "not found" };
      }
      if (raw[0] === "pr" && raw[1] === "list") {
        if (fail.gh === "missing") return { code: 127, stdout: "", stderr: "spawn gh ENOENT" };
        if (fail.gh === "error") return undefined;
        const oids = mergedPrs.get(raw[raw.indexOf("--head") + 1]!) ?? [];
        return oids.map((o) => `${o}\n`).join("");
      }
      return undefined;
    }
    if (cmd === "sh")
      return fail.install
        ? { code: 1, stdout: "resolving\nfetched 3\n", stderr: "ERR_WORKSPACE\n" }
        : "";
    if (cmd.endsWith("worktree-created"))
      return fail.hook ? { code: 3, stdout: "copying config\nno .env template\n", stderr: "" } : "";
    if (cmd === "git") {
      let args = raw;
      let cwd = opts?.cwd ?? "";
      if (args[0] === "-C") {
        cwd = args[1]!;
        args = args.slice(2);
      }
      const main = repoOf(cwd);
      const repo = main ? repos.get(main) : undefined;
      const here = repo?.wts.find((w) => w.path === cwd);
      const [a, b] = args;
      if (a === "worktree" && b === "list") {
        if (!repo || !main) return undefined;
        const blocks = [`worktree ${main}\nHEAD ${sha()}\nbranch refs/heads/main\n`];
        for (const w of repo.wts)
          blocks.push(
            `worktree ${w.path}\nHEAD ${w.head}\n${w.branch ? `branch refs/heads/${w.branch}` : "detached"}\n`
          );
        return blocks.join("\n") + "\n";
      }
      if (a === "worktree" && b === "add") {
        const wtPath = args.at(-2)!;
        const bi = args.indexOf("-b");
        const reason = args[args.indexOf("--reason") + 1];
        if (!repo) return undefined;
        const gitdir = path.join(home, "gitdirs", path.basename(wtPath));
        fs.mkdirSync(gitdir, { recursive: true });
        fs.mkdirSync(wtPath, { recursive: true });
        fs.writeFileSync(path.join(wtPath, ".git"), `gitdir: ${gitdir}\n`);
        // With -b a new branch; without, the existing branch named last is checked out.
        const br = bi >= 0 ? args[bi + 1]! : args.at(-1)!;
        const head = (bi < 0 && repo.tips.get(br!)) || sha();
        repo.branches.add(br!);
        repo.tips.set(br!, head);
        repo.wts.push({ path: wtPath, branch: br, head, locked: reason, gitdir });
        return "";
      }
      if (a === "worktree" && b === "remove") {
        const p = args.at(-1)!;
        const w = repo?.wts.find((x) => x.path === p);
        if (!repo || !w) return undefined;
        if (w.locked)
          return { code: 128, stdout: "", stderr: "cannot remove a locked working tree" };
        if ((w.dirty || fs.existsSync(path.join(p, BRIEF))) && !args.includes("--force"))
          return { code: 128, stdout: "", stderr: "contains modified or untracked files" };
        repo.wts = repo.wts.filter((x) => x !== w);
        fs.rmSync(path.join(p, ".git"), { force: true });
        return "";
      }
      if (a === "worktree" && (b === "unlock" || b === "lock")) {
        const w = repo?.wts.find((x) => x.path === args.at(-1));
        if (!w) return undefined;
        w.locked = b === "lock" ? args[args.indexOf("--reason") + 1] : undefined;
        return "";
      }
      if (a === "branch" && b === "-D") {
        if (!repo?.branches.delete(args[2]!)) return undefined;
        return "";
      }
      if (a === "branch" && b === "-d") {
        if (!repo?.merged.has(args[2]!)) return { code: 1, stdout: "", stderr: "not fully merged" };
        repo.branches.delete(args[2]!);
        return "";
      }
      if (a === "status") {
        if (!here) return undefined;
        const brief = fs.existsSync(path.join(here.path, BRIEF)) ? `?? ${BRIEF}\n` : "";
        return `${here.dirty ? " M file\n" : ""}${brief}`;
      }
      if (a === "merge-base") {
        const br = args.find((x) => x.startsWith("refs/heads/"))?.slice(11) ?? "";
        if (args[1] === "--is-ancestor")
          return (args.at(-1) === "origin/main" ? repo?.onOrigin : repo?.merged)?.has(br)
            ? ""
            : undefined;
        return fail.mergeBase || !repo?.branches.has(br) ? undefined : "base000\n";
      }
      if (a === "diff") {
        const br = args.find((x) => x.startsWith("refs/heads/"))?.slice(11) ?? "";
        if (args[1] === "--name-only")
          return (repo?.changed.get(br) ?? []).map((f) => `${f}\n`).join("");
        if (args[1] === "--quiet") return repo?.landed.has(br) ? "" : undefined;
      }
      if (a === "config") {
        if (args[1] === "--get" || args[1] === "--get-all") {
          const v = repo?.config[args[2]!];
          return v === undefined ? undefined : `${v}\n`;
        }
        if (fail.pushRemote) return { code: 1, stdout: "", stderr: "" };
        if (repo) repo.config[args[1]!] = args[2]!;
        return "";
      }
      if (a === "rev-parse") {
        if (args.includes("--verify")) {
          if (args.at(-1) === "HEAD") return here ? `${here.head}\n` : undefined;
          const br = args.at(-1)!.replace("refs/heads/", "");
          return repo?.branches.has(br) ? `${repo.tips.get(br) ?? sha()}\n` : undefined;
        }
        if (args.at(-1)!.endsWith("@{upstream}")) {
          const up = repo?.upstream.get(args.at(-1)!.replace(/@\{upstream\}$/, ""));
          return up ? `${up}\n` : undefined;
        }
        if (args.includes("--git-common-dir")) return main ? `${main}/.git\n` : undefined;
        if (args.includes("--git-path"))
          return here ? path.join(here.gitdir, args.at(-1)!) + "\n" : undefined;
        if (args.includes("--abbrev-ref"))
          return main ? `${here ? here.branch || "HEAD" : "main"}\n` : undefined;
      }
      if (a === "for-each-ref") {
        const at = (args.some((x) => x.startsWith("--contains")) ? heldBy : pointsAt).get(cwd);
        return at ? `${at}\n` : "";
      }
      if (a === "check-ref-format") return /[\s~^:?*[\\]|\.\./.test(args.at(-1)!) ? undefined : "";
      if (a === "symbolic-ref")
        return args.at(-1) === "HEAD" ? `${repo?.head ?? "main"}\n` : "origin/main\n";
      if (a === "ls-remote") {
        if (fail.fetch) return { code: 128, stdout: "", stderr: "could not read from remote" };
        const oid = repo?.remoteTips.get(args.at(-1)!.replace("refs/heads/", ""));
        return oid ? `${oid}\t${args.at(-1)}\n` : "";
      }
      if (a === "fetch") {
        on.fetch?.();
        return fail.fetch ? undefined : "";
      }
      if (a === "show-ref") {
        const ref = args.at(-1)!;
        if (ref.startsWith("refs/remotes/origin/"))
          return repo?.remotes?.has(ref.slice("refs/remotes/origin/".length)) ? "" : undefined;
        return repo?.branches.has(ref.replace("refs/heads/", "")) ? "" : undefined;
      }
      if (a === "rev-list" && args[1] === "--count") return `${revCounts.get(args[2]!) ?? 0}\n`;
      if (a === "cat-file") return "";
      if (a === "checkout") {
        if (fail.checkout || !here) return undefined;
        here.branch = args.at(-1)!;
        return "";
      }
      return undefined;
    }
    if (cmd !== "tmux") return undefined;
    const target = (raw[raw.indexOf("-t") + 1] ?? "").replace(/^=/, "");
    switch (raw[0]) {
      case "-V":
        return "tmux 3.7\n";
      case "list-sessions":
        return [...tmux.keys()].join("\n") + "\n";
      case "list-panes":
        return [...tmux.entries()].map(([n, s]) => `${s.dir}\t${s.pid}\t${n}`).join("\n") + "\n";
      case "has-session":
        return tmux.has(target) ? "" : undefined;
      case "kill-session":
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
        const s = tmux.get(target);
        if (!s) return undefined;
        const f = raw.at(-1);
        if (f === "#{pane_pid}") return `${s.pid}\n`;
        if (f === "#{session_path}" || f === "#{pane_current_path}") return `${s.dir}\n`;
        if (f === "#{pane_current_command}") return "2.1.300\n";
        return "";
      }
      case "capture-pane":
        return "";
    }
    return undefined;
  });

  /** A main checkout under the code root. */
  const repo = (name: string, config: Record<string, string> = {}) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    repos.set(dir, {
      branches: new Set(["main"]),
      tips: new Map(),
      merged: new Set(),
      remoteTips: new Map(),
      onOrigin: new Set(),
      changed: new Map(),
      landed: new Set(),
      upstream: new Map(),
      wts: [],
      config,
    });
    return dir;
  };

  /**
   * A linked worktree that already exists, as a reboot leaves one. `dir` defaults to the folder
   * `start` uses; a hand-made one passes its own. It has had a conversation unless told otherwise.
   */
  const worktree = (
    repoName: string,
    label: string,
    w: {
      branch?: string | null;
      dir?: string;
      locked?: string;
      residue?: boolean;
      dirty?: boolean;
      conversation?: boolean;
    } = {}
  ) => {
    const main = path.join(root, repoName);
    const dir = w.dir ?? path.join(main, ".claude", "worktrees", label);
    const gitdir = path.join(home, "gitdirs", path.basename(dir));
    fs.mkdirSync(gitdir, { recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    if (!w.residue) fs.writeFileSync(path.join(dir, ".git"), `gitdir: ${gitdir}\n`);
    const branch = w.branch === null ? "" : (w.branch ?? `claude/${label}`);
    const r = repos.get(main)!;
    const head = sha();
    if (branch) {
      r.branches.add(branch);
      r.tips.set(branch, head);
    }
    r.wts.push({ path: dir, branch, head, locked: w.locked, gitdir, dirty: w.dirty });
    if (w.conversation !== false) conversation(dir);
    return dir;
  };

  /** A live session, registered with claude unless told otherwise. */
  const live = (name: string, dir: string, a: Record<string, unknown> = {}) => {
    const pid = String(nextPid++);
    tmux.set(name, { pid, dir, argv: ["claude"] });
    if (a.registered !== false)
      agents.push({ pid: Number(pid), cwd: dir, status: "idle", name, ...a });
    return pid;
  };

  /** A transcript for `dir` on the default account, so `--continue` there finds a conversation. */
  const conversation = (dir: string, entrypoint?: string) =>
    helperConversation(cfg.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), dir, entrypoint);

  const io = {
    stdout: "",
    stderr: "",
    out: (s: string) => void (io.stdout += s),
    err: (s: string) => void (io.stderr += s),
  };
  const clock = { now: new Date(2026, 10, 20, 9, 5, 7) };
  const sessions = (argv: string[], cwd = root, deps: Deps = {}) => {
    io.stdout = "";
    io.stderr = "";
    return run(argv, io, { exec, cfg, cwd, now: () => clock.now, ...deps });
  };
  const calls = (cmd: string, verb?: string) =>
    exec.calls.filter((c) => c.cmd === cmd && (!verb || c.args.includes(verb)));
  const git = (...prefix: string[]) =>
    exec.calls.filter((c) => c.cmd === "git" && prefix.every((p, i) => c.args[i] === p));
  const launches = () => exec.calls.filter((c) => c.cmd === "tmux" && c.args[0] === "new-session");
  const kills = () => exec.calls.filter((c) => c.cmd === "tmux" && c.args[0] === "kill-session");
  /** The git subcommands run so far that write — everything but the read-only ones. */
  const gitWrites = () =>
    exec.calls
      .filter((c) => c.cmd === "git")
      .map((c) => (c.args[0] === "-C" ? c.args.slice(2) : c.args))
      .filter((a) => {
        const v = a.join(" ");
        return !/^(worktree list|rev-parse|for-each-ref|config --get|symbolic-ref|check-ref-format|show-ref|cat-file|status|merge-base|diff|ls-remote)/.test(
          v
        );
      })
      .map((a) => a.join(" "));
  return {
    home,
    root,
    claude,
    cfg,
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

export type Machine = ReturnType<typeof machine>;
