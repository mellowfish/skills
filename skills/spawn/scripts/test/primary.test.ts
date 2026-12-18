import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../lib/cli.ts";
import type { Config } from "../lib/config.ts";
import { readRoster } from "../lib/roster.ts";
import {
  type Call,
  cfgFor,
  conversation,
  fakeExec,
  rosterText,
  rosterView,
  tempHome,
  write,
} from "./helpers.ts";

interface Sess {
  pid: string;
  dir: string;
  cmd: string;
}

/**
 * A fake machine with state: tmux sessions come and go as the verbs start and kill them, and
 * `claude agents --json` answers from `agents`. Repos are real directories under a temp code root.
 */
function machine(o: { repos?: string[]; accounts?: string; roster?: string } = {}) {
  const home = tempHome();
  const root = path.join(home, "code");
  for (const r of o.repos ?? ["alpha", "beta", "gamma"])
    fs.mkdirSync(path.join(root, r, ".git"), { recursive: true });
  const claude = write(path.join(home, "bin", "claude"), "#!/bin/sh\n");
  fs.chmodSync(claude, 0o755);
  if (o.accounts) write(path.join(home, ".config", "sessions", "accounts"), o.accounts);
  const cfg: Config = cfgFor(home, { SESSIONS_CLAUDE: claude });
  // One root, `code`, as most setups would have.
  write(cfg.rootsFile, `code\t${root}\n`);
  if (o.roster) write(cfg.rosterFile, rosterText(root, o.roster));
  const tmux = new Map<string, Sess>();
  const agents: Record<string, unknown>[] = [];
  let nextPid = 500;
  const exec = fakeExec(({ cmd, args }: Call) => {
    if (cmd === claude && args[0] === "agents") return JSON.stringify(agents);
    if (cmd !== "tmux") return undefined;
    const target = (args[args.indexOf("-t") + 1] ?? "").replace(/^=/, "");
    switch (args[0]) {
      case "-V":
        return "tmux 3.7\n";
      case "list-sessions":
        return [...tmux.keys()].join("\n") + "\n";
      case "has-session":
        return tmux.has(target) ? "" : undefined;
      case "kill-session":
        return tmux.delete(target) ? "" : undefined;
      case "rename-session": {
        const sess = tmux.get(target);
        if (!sess || tmux.has(args[3]!)) return undefined;
        tmux.delete(target);
        tmux.set(args[3]!, sess);
        return "";
      }
      case "new-session": {
        const name = args[args.indexOf("-s") + 1];
        const dir = args[args.indexOf("-c") + 1]!;
        tmux.set(name!, {
          pid: String(nextPid++),
          dir,
          cmd: args.slice(args.indexOf("-c") + 2).join(" "),
        });
        return "";
      }
      case "display-message": {
        const s = tmux.get(target);
        if (!s) return undefined;
        const fmtArg = args.at(-1);
        if (fmtArg === "#{pane_pid}") return `${s.pid}\n`;
        if (fmtArg === "#{session_path}") return `${s.dir}\n`;
        if (fmtArg === "#{pane_current_command}") return "2.1.300\n";
        return "";
      }
      case "capture-pane":
        return "";
    }
    return undefined;
  });
  /** A live ps- session, registered with claude unless told otherwise. */
  const live = (repo: string, a: Record<string, unknown> = {}, dir = path.join(root, repo)) => {
    const pid = String(nextPid++);
    tmux.set(`ps-${repo}`, { pid, dir, cmd: "claude" });
    if (a.registered !== false)
      agents.push({ pid: Number(pid), cwd: dir, status: "idle", name: repo, ...a });
    return pid;
  };
  const io = {
    stdout: "",
    stderr: "",
    out: (s: string) => void (io.stdout += s),
    err: (s: string) => void (io.stderr += s),
  };
  const sessions = (argv: string[]) => {
    io.stdout = "";
    io.stderr = "";
    return run(argv, io, { exec, cfg, cwd: root });
  };
  const launches = () => exec.calls.filter((c) => c.cmd === "tmux" && c.args[0] === "new-session");
  const kills = () => exec.calls.filter((c) => c.cmd === "tmux" && c.args[0] === "kill-session");
  /** A transcript for a repo on the default account, so `--continue` there finds a conversation. */
  const converse = (repo: string, entrypoint?: string) =>
    conversation(
      cfg.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
      path.join(root, repo),
      entrypoint
    );
  return {
    home,
    root,
    claude,
    cfg,
    tmux,
    agents,
    exec,
    io,
    live,
    converse,
    sessions,
    launches,
    kills,
  };
}

describe("start", () => {
  it("launches claude directly in tmux, named after the folder in title case, and joins the roster", async () => {
    const m = machine();
    expect(await m.sessions(["start", "--dir", "alpha", "--prompt", "say 'hi'\nnow"])).toBe(0);
    expect(m.launches()).toHaveLength(1);
    expect(m.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "ps-alpha",
      "-c",
      path.join(m.root, "alpha"),
      m.claude,
      "--remote-control",
      "Alpha",
      "--name",
      "Alpha",
      "--",
      "say 'hi'\nnow",
    ]);
    expect(m.io.stdout).toBe("=> started ps-alpha\n");
    expect(rosterView(m.cfg.rosterFile, m.root)).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha" },
    ]);
  });

  it("puts forwarded args before the prompt, and -- between, so a variadic flag cannot take it", async () => {
    const m = machine();
    expect(
      await m.sessions(["start", "--dir", "alpha", "--prompt", "go", "--", "--add-dir", "/tmp/a"])
    ).toBe(0);
    expect(m.launches()[0]!.args.slice(6)).toEqual([
      m.claude,
      "--remote-control",
      "Alpha",
      "--name",
      "Alpha",
      "--add-dir",
      "/tmp/a",
      "--",
      "go",
    ]);
  });

  it("is idempotent: a running session is reported and left alone", async () => {
    const m = machine();
    m.live("alpha", { status: "waiting", waitingFor: "input" });
    expect(await m.sessions(["start", "--dir", "alpha", "--dir", "beta"])).toBe(0);
    expect(m.io.stdout).toMatch(
      /=> already running ps-alpha \(pid \d+, waiting\(input\)\) — left alone/
    );
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-beta"]);
  });

  it("uses the remembered display name and passes --continue and extra args through", async () => {
    const m = machine({ roster: "alpha\tAlpha: Notes\n" });
    m.converse("alpha");
    await m.sessions(["start", "--dir", "alpha", "--continue", "--", "--model", "opus"]);
    expect(m.launches()[0]!.args.slice(6)).toEqual([
      m.claude,
      "--remote-control",
      "Alpha: Notes",
      "--name",
      "Alpha: Notes",
      "--continue",
      "--model",
      "opus",
    ]);
  });

  it("records a folder given by path, under no root, and finds it by name from then on", async () => {
    const m = machine();
    await m.sessions(["start", "--dir", "./beta"]);
    expect(m.launches()[0]!.args[3]).toBe("ps-beta");
    expect(readRoster(m.cfg.rosterFile)[0]!.dir).toBe(path.join(m.root, "beta"));
    const solo = path.join(m.home, "elsewhere", "solo");
    write(path.join(solo, "CLAUDE.md"), "");
    expect(await m.sessions(["start", "--dir", "~/elsewhere/solo"])).toBe(0);
    expect(m.launches()[1]!.args.slice(3, 6)).toEqual(["ps-solo", "-c", solo]);
    expect(await m.sessions(["stop", "--dir", "solo", "--force"])).toBe(0);
    expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=ps-solo"]);
  });

  it("with no account map and no roots, starts a folder by path as on a machine with no map", async () => {
    const m = machine();
    fs.rmSync(m.cfg.rootsFile);
    expect(await m.sessions(["start", "--dir", "./alpha"])).toBe(0);
    // No `env` words: the session inherits the environment, and nothing names an account.
    expect(m.launches()[0]!.args.slice(3, 7)).toEqual([
      "ps-alpha",
      "-c",
      path.join(m.root, "alpha"),
      m.claude,
    ]);
    expect(m.io.stdout).toBe("=> started ps-alpha\n");
    expect(readRoster(m.cfg.rosterFile)).toEqual([
      { dir: path.join(m.root, "alpha"), session: "ps-alpha", name: "Alpha" },
    ]);
    expect(fs.existsSync(m.cfg.rootsFile)).toBe(false);
  });

  it("dry-run launches nothing and writes no roster, showing the command quoted", async () => {
    const m = machine({ roster: "alpha\tDocs: Notes\n" });
    await m.sessions(["start", "--dir", "alpha", "-n"]);
    expect(m.launches()).toHaveLength(0);
    expect(m.io.stdout).toContain(
      `=> would start ps-alpha\n     in ${m.root}/alpha, named "Docs: Notes"`
    );
    expect(m.io.stdout).toContain(`--remote-control 'Docs: Notes'`);
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toBe(
      rosterText(m.root, "alpha\tDocs: Notes\n")
    );
  });

  it("refuses an unknown folder before starting any", async () => {
    const m = machine();
    expect(await m.sessions(["start", "--dir", "alpha", "--dir", "nope"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /no folder named 'nope' on the roster or under the roots \(code\) — give its path/
    );
    expect(m.launches()).toHaveLength(0);
  });

  it("refuses with no --dir, pointing at resume", async () => {
    const m = machine();
    expect(await m.sessions(["start"])).toBe(1);
    expect(m.io.stderr).toMatch(/name at least one --dir — or `sessions resume --all`/);
  });
});

describe("accounts", () => {
  const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

  it("launches through env on the chosen account and remembers it", async () => {
    const m = machine();
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    await m.sessions(["start", "--dir", "alpha", "--account", "work"]);
    expect(m.launches()[0]!.args.slice(6, 8)).toEqual([
      "env",
      `CLAUDE_CONFIG_DIR=${m.home}/.claude-work`,
    ]);
    expect(rosterView(m.cfg.rosterFile, m.root)).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha", account: "work" },
    ]);
    await m.sessions(["start", "--dir", "beta"]);
    expect(m.launches()[1]!.args.slice(6, 9)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
  });

  it("refuses an account the map lacks, naming the ones it has", async () => {
    const m = machine();
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    expect(await m.sessions(["start", "--dir", "alpha", "--account", "typo"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /alpha: unknown account 'typo' \(from --account\) — .* has: personal work/
    );
    expect(m.launches()).toHaveLength(0);
  });
});

describe("resume", () => {
  it("resumes a repo with no conversation fresh, since --continue there would exit at once", async () => {
    const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    m.converse("alpha");
    m.converse("beta", "sdk-cli");
    expect(await m.sessions(["resume", "--all", "--kind", "primary"])).toBe(0);
    expect(m.launches().map((c) => [c.args[3], c.args.includes("--continue")])).toEqual([
      ["ps-alpha", true],
      ["ps-beta", false],
    ]);
  });

  it("--all brings back the roster with --continue, skipping stale entries", async () => {
    const m = machine({ roster: "alpha\tAlpha\ngone\tGone\n" });
    m.converse("alpha");
    m.live("beta");
    expect(await m.sessions(["resume", "--all"])).toBe(0);
    expect(m.io.stderr).toContain("SKIP ps-gone — ~/code/gone is gone (stale roster entry)");
    expect(m.launches().map((c) => c.args.slice(3, 4).concat(c.args.slice(-1)))).toEqual([
      ["ps-alpha", "--continue"],
    ]);
    expect(m.io.stdout).toContain("no linked worktrees in the repos on the roster or under a root");
  });

  it("refuses an empty roster when primaries are all that was asked for, and --all with --repo", async () => {
    const m = machine();
    expect(await m.sessions(["resume", "--all", "--kind", "primary"])).toBe(1);
    expect(m.io.stderr).toMatch(/the roster is empty .* `sessions start --dir <name>`/);
    // Spanning both kinds, an empty roster is only a note: the worktrees may still need resuming.
    expect(await m.sessions(["resume", "--all"])).toBe(0);
    expect(m.io.stdout).toContain("the roster is empty — no primary sessions to resume");
    expect(await m.sessions(["resume", "--all", "--dir", "alpha"])).toBe(1);
    expect(m.io.stderr).toMatch(/--all and --dir\/--label\/--path together/);
  });
});

describe("stop", () => {
  it("kills the session and takes the folder off the roster", async () => {
    const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    m.live("alpha");
    expect(await m.sessions(["stop", "--dir", "alpha"])).toBe(0);
    expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=ps-alpha"]);
    expect(rosterView(m.cfg.rosterFile, m.root).map((e) => e.folder)).toEqual(["beta"]);
  });

  it("refuses busy and unregistered sessions without --force, exiting 1", async () => {
    const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    m.live("alpha", { status: "busy" });
    m.live("beta", { registered: false });
    expect(await m.sessions(["stop", "--all"])).toBe(1);
    expect(m.io.stderr).toContain("SKIP ps-alpha — status busy (mid-task); pass --force");
    expect(m.io.stderr).toContain("SKIP ps-beta — not registered yet");
    expect(m.kills()).toHaveLength(0);
    expect(readRoster(m.cfg.rosterFile)).toHaveLength(2);
    expect(await m.sessions(["stop", "--all", "--force"])).toBe(0);
    expect(m.kills()).toHaveLength(2);
  });

  it("never reaches a session outside the ps- prefix", async () => {
    const m = machine();
    m.tmux.set("wts-alpha", { pid: "9", dir: "/x", cmd: "claude" });
    m.tmux.set("alpha", { pid: "8", dir: "/x", cmd: "claude" });
    await m.sessions(["stop", "--all"]);
    expect(m.io.stdout).toContain("no ps- sessions running");
    await m.sessions(["stop", "--dir", "alpha"]);
    expect(m.io.stdout).toContain("=> ~/code/alpha has no session — nothing to stop");
    expect(m.kills()).toHaveLength(0);
  });

  it("dry-run kills nothing and keeps the roster", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.live("alpha");
    await m.sessions(["stop", "--all", "-n"]);
    expect(m.io.stdout).toMatch(/=> would stop ps-alpha \(pid \d+, idle\)/);
    expect(m.kills()).toHaveLength(0);
    expect(readRoster(m.cfg.rosterFile)).toHaveLength(1);
  });
});

describe("a rostered folder that is gone, named by path", () => {
  it("is stopped and forgotten, as by name; a start there is still refused", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    const dir = path.join(m.root, "alpha");
    m.live("alpha");
    fs.rmSync(dir, { recursive: true });
    expect(await m.sessions(["start", "--dir", dir])).toBe(1);
    expect(m.io.stderr).toContain("~/code/alpha is gone");
    expect(await m.sessions(["stop", "--dir", dir])).toBe(0);
    expect(m.kills().map((c) => c.args.at(-1))).toEqual(["=ps-alpha"]);
    expect(readRoster(m.cfg.rosterFile)).toHaveLength(0);
    expect(await m.sessions(["stop", "--dir", dir])).toBe(1);
    expect(m.io.stderr).toContain("no folder at");
  });
});

describe("restart", () => {
  it("stops and starts each running session, always continuing, roster untouched", async () => {
    const m = machine({ roster: "alpha\tAlpha: General\n" });
    m.converse("alpha");
    m.live("alpha", { name: "Alpha: General" });
    const before = fs.readFileSync(m.cfg.rosterFile, "utf8");
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(m.launches()[0]!.args.slice(-5)).toEqual([
      "--remote-control",
      "Alpha: General",
      "--name",
      "Alpha: General",
      "--continue",
    ]);
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toBe(before);
    expect(m.io.stdout).toContain("self-heal");
  });

  it("drops --continue for an explicit --resume, and refuses --continue itself", async () => {
    const m = machine();
    m.live("alpha");
    await m.sessions(["restart", "--dir", "alpha", "--", "--resume", "abc"]);
    expect(m.launches()[0]!.args.slice(-2)).toEqual(["--resume", "abc"]);
    expect(m.launches()[0]!.args).not.toContain("--continue");
    expect(await m.sessions(["restart", "--dir", "alpha", "--continue"])).toBe(1);
    expect(m.io.stderr).toMatch(/restart always resumes the conversation; drop it/);
  });

  it("a busy session is skipped and the run exits 1; the others still restart", async () => {
    const m = machine();
    m.live("alpha", { status: "busy" });
    m.live("beta");
    expect(await m.sessions(["restart", "--all"])).toBe(1);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-beta"]);
  });

  it("dry-run plans the replacement rather than reporting it as already running", async () => {
    const m = machine();
    m.live("alpha");
    await m.sessions(["restart", "--all", "-n"]);
    expect(m.io.stdout).toMatch(/=> would restart ps-alpha \(pid \d+, idle\)\n/);
    expect(m.io.stdout).not.toContain("would stop");
    expect(m.io.stdout).not.toContain("would start");
    expect(m.io.stdout).not.toContain("already running");
    expect(m.kills()).toHaveLength(0);
    expect(m.launches()).toHaveLength(0);
  });

  it("refuses a folder that is gone, by name, path or --all, even with --force; the rest restart", async () => {
    const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    m.live("alpha");
    m.live("beta");
    fs.rmSync(path.join(m.root, "alpha"), { recursive: true });
    for (const typed of ["alpha", path.join(m.root, "alpha")]) {
      expect(await m.sessions(["restart", "--dir", typed, "--force"])).toBe(1);
      expect(m.io.stderr).toContain("SKIP ps-alpha — its folder is gone (~/code/alpha)");
    }
    expect(m.kills()).toHaveLength(0);
    expect(await m.sessions(["restart", "--all"])).toBe(1);
    expect(m.kills().map((c) => c.args.at(-1))).toEqual(["=ps-beta"]);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-beta"]);
  });

  it("restarts a session whose name no longer resolves where tmux says it runs", async () => {
    const m = machine();
    fs.mkdirSync(path.join(m.root, "org", ".github", ".git"), { recursive: true });
    m.live("org-github", {}, path.join(m.root, "org", ".github"));
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    expect(m.launches()[0]!.args.slice(3, 6)).toEqual([
      "ps-org-github",
      "-c",
      path.join(m.root, "org", ".github"),
    ]);
  });
});

describe("list", () => {
  it("shows the roster, what runs and strays; a running session deeper than any root too", async () => {
    const m = machine({ roster: "gamma\tGamma\n" });
    m.live("alpha", { status: "waiting", waitingFor: "input" });
    m.agents.push({
      pid: 77,
      cwd: path.join(m.root, "beta"),
      status: "idle",
      name: "Desktop beta",
    });
    fs.mkdirSync(path.join(m.root, "deep", "er", "cfg", ".git"), { recursive: true });
    m.live("cfg", {}, path.join(m.root, "deep", "er", "cfg"));
    expect(await m.sessions(["list"])).toBe(0);
    const lines = m.io.stdout.split("\n");
    expect(lines[0]).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+REMOTE\s+VER\s+STATUS\s+BRANCH\s+NOTE$/);
    expect(lines.slice(1, 5).map((l) => l.split(/\s+/)[0])).toEqual([
      "alpha",
      "cfg",
      "gamma",
      "beta",
    ]);
    expect(lines.find((l) => l.startsWith("alpha"))).toMatch(
      /alpha\s+-\s+up\s+\?\s+2\.1\.300\s+waiting\(input\)/
    );
    expect(lines.find((l) => l.startsWith("beta"))).toMatch(
      /beta\s+-\s+pane\s.*Desktop beta — not started by this tool/
    );
    expect(lines.find((l) => l.startsWith("gamma"))).toMatch(/gamma\s+-\s+down\s+-\s+-\s+-/);
    expect(m.io.stdout).toContain(
      "=> 2 of 4 primary folders with a ps- session; 1 with a session started elsewhere"
    );
  });

  it("--available adds every folder under the roots with no session", async () => {
    const m = machine();
    write(path.join(m.root, "notes", "CLAUDE.md"), "");
    fs.mkdirSync(path.join(m.root, "plain"));
    await m.sessions(["list", "--json"]);
    expect(JSON.parse(m.io.stdout)).toEqual([]);
    m.live("alpha");
    await m.sessions(["list", "--json", "--available"]);
    const rows = JSON.parse(m.io.stdout);
    expect(rows.map((r: { folder: string; state: string }) => [r.folder, r.state])).toEqual([
      ["alpha", "up"],
      ["beta", "down"],
      ["gamma", "down"],
      ["notes", "down"],
    ]);
    expect(rows[0]).toMatchObject({ kind: "primary", session: "ps-alpha", status: "idle" });
    // A folder with no git lists without a branch.
    expect(rows[3]).toMatchObject({ session: "ps-notes", branch: "-", onRoster: false });
  });

  it("a folder never started does not borrow the state of another folder's session of its name", async () => {
    const m = machine();
    const wikis = path.join(m.home, "wikis");
    write(path.join(wikis, "alpha", "CLAUDE.md"), "");
    write(m.cfg.rootsFile, `code\t${m.root}\nwikis\t${wikis}\n`);
    m.live("alpha");
    await m.sessions(["list", "--json", "--available"]);
    const rows = JSON.parse(m.io.stdout) as { folder: string; state: string }[];
    expect(rows.filter((r) => r.folder.endsWith("alpha"))).toEqual([
      expect.objectContaining({ folder: "code:alpha", state: "up" }),
      expect.objectContaining({ folder: "wikis:alpha", state: "down" }),
    ]);
  });

  it("with a map, shows the account running or the one a start would choose", async () => {
    const m = machine({ roster: "beta\tBeta\twork\n" });
    write(
      path.join(m.home, ".config", "sessions", "accounts"),
      `personal\t${m.home}/.claude\nwork\t${m.home}/.h\n`
    );
    await m.sessions(["list", "--available"]);
    expect(m.io.stdout).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+ACCOUNT\s+REMOTE/);
    expect(m.io.stdout).toMatch(/alpha\s+-\s+down\s+\(personal\)/);
    expect(m.io.stdout).toMatch(/beta\s+-\s+down\s+\(work\)/);
  });
});

describe("names across a stop", () => {
  it("a stopped folder comes back under its display name, though claude deleted its record", async () => {
    const m = machine();
    m.live("alpha", { name: "Alpha: Notes" });
    await m.sessions(["stop", "--dir", "alpha"]);
    expect(readRoster(m.cfg.rosterFile)).toEqual([]);
    // Claude drops the record with the process; the registry no longer knows the session.
    m.agents.length = 0;
    await m.sessions(["resume", "--dir", "alpha"]);
    expect(m.launches()[0]!.args).toContain("Alpha: Notes");
    expect(rosterView(m.cfg.rosterFile, m.root)).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha: Notes" },
    ]);
  });

  it("restart does not count the session it just stopped as another in the checkout", async () => {
    const m = machine();
    m.live("alpha");
    await m.sessions(["restart", "--dir", "alpha"]);
    expect(m.io.stdout).not.toContain("already has");
    const other = machine();
    other.live("alpha");
    other.agents.push({ pid: 1, cwd: path.join(other.root, "alpha"), status: "idle" });
    await other.sessions(["restart", "--dir", "alpha"]);
    expect(other.io.stdout).toContain("this checkout already holds 1 other session(s)");
  });
});

describe("every verb", () => {
  it("refreshes the roster from live sessions first, never pruning", async () => {
    const m = machine({ roster: "beta\tBeta\n" });
    m.live("alpha", { name: "Renamed alpha" });
    await m.sessions(["list"]);
    expect(rosterView(m.cfg.rosterFile, m.root)).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Renamed alpha" },
      { folder: "beta", session: "ps-beta", name: "Beta" },
    ]);
  });

  it("refuses to run without a runnable claude, naming the variable", async () => {
    const m = machine();
    fs.chmodSync(m.claude, 0o644);
    expect(await m.sessions(["list"])).toBe(1);
    expect(m.io.stderr).toMatch(/claude not executable at .* — set SESSIONS_CLAUDE/);
  });
});

describe("folders without git", () => {
  const wikiRoot = (m: ReturnType<typeof machine>) => {
    const wikis = path.join(m.home, "wikis");
    write(path.join(wikis, "team_notes", "CLAUDE.md"), "# wiki\n");
    write(m.cfg.rootsFile, `code\t${m.root}\nwikis\t${wikis}\tlabel=Wiki\n`);
    return path.join(wikis, "team_notes");
  };

  it("starts, named behind its root's label, and lists without a branch", async () => {
    const m = machine();
    const dir = wikiRoot(m);
    expect(await m.sessions(["start", "--dir", "team_notes"])).toBe(0);
    expect(m.launches()[0]!.args.slice(3, 6)).toEqual(["ps-team_notes", "-c", dir]);
    expect(m.launches()[0]!.args).toContain("Wiki: Team Notes");
    await m.sessions(["list", "--json"]);
    expect(JSON.parse(m.io.stdout)[0]).toMatchObject({
      folder: "team_notes",
      session: "ps-team_notes",
      branch: "-",
      state: "up",
    });
  });

  it("refuses every worktree verb, saying why", async () => {
    const m = machine();
    wikiRoot(m);
    expect(await m.sessions(["start", "--dir", "wikis:team_notes", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /~\/wikis\/team_notes is not a git repo, so it has no worktrees — `sessions start --dir wikis:team_notes` runs its primary session/
    );
    expect(await m.sessions(["resume", "--dir", "team_notes", "--kind", "worktree"])).toBe(1);
    expect(m.io.stderr).toMatch(/is not a git repo/);
    expect(await m.sessions(["reap", "--dir", "team_notes", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toMatch(/is not a git repo/);
    expect(m.launches()).toHaveLength(0);
  });
});

describe("session names", () => {
  /** `notes` under both `code` and `wikis`, the code one already running as ps-notes. */
  const clash = async () => {
    const m = machine({ repos: ["notes"] });
    const wikis = path.join(m.home, "wikis");
    write(path.join(wikis, "notes", "CLAUDE.md"), "");
    write(m.cfg.rootsFile, `code\t${m.root}\nwikis\t${wikis}\n`);
    expect(await m.sessions(["start", "--dir", "code:notes"])).toBe(0);
    return { m, wikis };
  };

  it("refuses a first start whose bare name another folder holds, naming both ways out", async () => {
    const { m } = await clash();
    expect(await m.sessions(["start", "--dir", "wikis:notes"])).toBe(1);
    expect(m.io.stderr).toBe(
      "sessions: start: ps-notes is already the session for ~/code/notes — tell the two apart one of two ways:\n" +
        "  scope both:     sessions rename ps-notes ps-code-notes, then sessions start --dir wikis:notes --session ps-wikis-notes\n" +
        "  scope this one: sessions start --dir wikis:notes --session ps-wikis-notes\n"
    );
    expect(m.launches()).toHaveLength(1);
  });

  it("stop and restart of the never-started folder leave the other folder's session alone", async () => {
    const { m } = await clash();
    expect(await m.sessions(["stop", "--dir", "wikis:notes", "--force"])).toBe(0);
    expect(m.io.stdout).toContain("=> ~/wikis/notes has no session — nothing to stop");
    expect(await m.sessions(["restart", "--dir", "wikis:notes", "--force"])).toBe(1);
    expect(m.io.stderr).toContain("start: ps-notes is already the session for ~/code/notes");
    expect(m.kills()).toEqual([]);
    expect(m.launches()).toHaveLength(1);
    expect(rosterView(m.cfg.rosterFile, m.home).map((e) => [e.folder, e.session])).toEqual([
      ["code/notes", "ps-notes"],
    ]);
  });

  it("stop refuses a name that matches two folders, listing both, and kills nothing", async () => {
    const { m } = await clash();
    expect(await m.sessions(["stop", "--dir", "notes", "--force"])).toBe(1);
    expect(m.io.stderr).toBe(
      "sessions: 'notes' names 2 folders — pick one: code:notes, wikis:notes\n"
    );
    expect(m.kills()).toEqual([]);
  });

  it("scope this one: the new folder starts scoped, the old keeps its bare name", async () => {
    const { m, wikis } = await clash();
    expect(await m.sessions(["start", "--dir", "wikis:notes", "--session", "ps-wikis-notes"])).toBe(
      0
    );
    expect(m.launches()[1]!.args.slice(3, 6)).toEqual([
      "ps-wikis-notes",
      "-c",
      path.join(wikis, "notes"),
    ]);
    // Recorded, so a later start, stop or resume finds it under that name with no --session.
    // A session launched here is never registered with the fake claude, hence --force.
    await m.sessions(["stop", "--dir", "wikis:notes", "--force"]);
    expect(m.kills().at(-1)!.args).toEqual(["kill-session", "-t", "=ps-wikis-notes"]);
    expect(await m.sessions(["start", "--dir", "wikis:notes", "--session", "wikis-notes"])).toBe(0);
    expect(m.launches().at(-1)!.args[3]).toBe("ps-wikis-notes");
    expect(rosterView(m.cfg.rosterFile, m.home).map((e) => [e.folder, e.session])).toEqual([
      ["code/notes", "ps-notes"],
      ["wikis/notes", "ps-wikis-notes"],
    ]);
  });

  it("scope both: the running session is renamed live, then the new one starts scoped", async () => {
    const { m } = await clash();
    expect(await m.sessions(["rename", "ps-notes", "ps-code-notes"])).toBe(0);
    expect(m.io.stdout).toBe("=> renamed ps-notes to ps-code-notes\n");
    expect(m.exec.calls.find((c) => c.args[0] === "rename-session")!.args).toEqual([
      "rename-session",
      "-t",
      "=ps-notes",
      "ps-code-notes",
    ]);
    expect(m.tmux.has("ps-code-notes")).toBe(true);
    expect(m.kills()).toHaveLength(0);
    // With ps-notes free, no --session is needed; scoping both is the clearer choice anyway.
    expect(await m.sessions(["start", "--dir", "wikis:notes", "--session", "wikis-notes"])).toBe(0);
    expect(rosterView(m.cfg.rosterFile, m.home).map((e) => [e.folder, e.session])).toEqual([
      ["code/notes", "ps-code-notes"],
      ["wikis/notes", "ps-wikis-notes"],
    ]);
    // A later restart keeps the renamed session where it is.
    await m.sessions(["restart", "--dir", "code:notes", "--force"]);
    expect(m.launches().at(-1)!.args.slice(3, 4)).toEqual(["ps-code-notes"]);
  });

  it("renames a session that is not running on the roster alone", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    expect(await m.sessions(["rename", "alpha", "first", "-n"])).toBe(0);
    expect(m.io.stdout).toBe(
      "=> would rename ps-alpha to ps-first (not running: on the roster only)\n"
    );
    expect(readRoster(m.cfg.rosterFile)[0]!.session).toBe("ps-alpha");
    expect(await m.sessions(["rename", "alpha", "first"])).toBe(0);
    expect(m.exec.calls.some((c) => c.args[0] === "rename-session")).toBe(false);
    await m.sessions(["resume", "--dir", "alpha"]);
    expect(m.launches()[0]!.args[3]).toBe("ps-first");
  });

  it.each([
    [["rename", "ps-alpha"], /takes two names/],
    [["rename", "nope", "x"], /no session ps-nope, running or on the roster/],
    [["rename", "alpha", "beta"], /ps-beta is already taken/],
    [["rename", "alpha", "a.b"], /'a\.b' is not a usable session name/],
    [["rename", "wts-x", "y"], /wts-x is a worktree session, named by its label/],
    [["rename", "alpha", "alpha"], /ps-alpha is already called that/],
  ])("rename refuses %j", async (argv, msg) => {
    const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    expect(await m.sessions(argv)).toBe(1);
    expect(m.io.stderr).toMatch(msg);
  });

  it("start --session names a first start, and refuses one that disagrees with the roster or is taken", async () => {
    const m = machine({ roster: "beta\tBeta\n" });
    expect(await m.sessions(["start", "--dir", "alpha", "--session", "a"])).toBe(0);
    expect(m.launches()[0]!.args[3]).toBe("ps-a");
    expect(await m.sessions(["start", "--dir", "beta", "--session", "b"])).toBe(1);
    expect(m.io.stderr).toMatch(/is already ps-beta — `sessions rename ps-beta ps-b` renames it/);
    expect(await m.sessions(["start", "--dir", "gamma", "--session", "ps-beta"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /ps-beta is already taken by ~\/code\/beta — pick another --session/
    );
    expect(await m.sessions(["start", "--dir", "gamma", "--dir", "beta", "--session", "g"])).toBe(
      1
    );
    expect(m.io.stderr).toMatch(/--session names one folder's session — give one --dir/);
  });

  it("follows a session renamed with tmux by hand, so stop --all forgets the right line", async () => {
    const m = machine({ repos: ["alpha", "acme_org/.github"], roster: "acme_org/.github\tOrg\n" });
    m.live("acme_org-github", { name: "Org" }, path.join(m.root, "acme_org", ".github"));
    await m.sessions(["stop", "--all"]);
    expect(m.io.stdout).toContain("=> stopped ps-acme_org-github");
    expect(readRoster(m.cfg.rosterFile)).toEqual([]);
  });
});
