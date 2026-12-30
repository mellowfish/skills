import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../commands/cli.ts";
import type { Config } from "../machine/config.ts";
import {
  type Call,
  configFor,
  conversation,
  fakeExec,
  readRoster,
  rosterText,
  rosterView,
  tempHome,
  write,
} from "./helpers.ts";

interface TmuxSession {
  pid: string;
  dir: string;
  command: string;
}

/**
 * A fake machine with state: tmux sessions come and go as the verbs start and kill them, and
 * `claude agents --json` answers from `agents`. Repos are real directories under a temp code root.
 */
function makeMachine(options: { repos?: string[]; accounts?: string; roster?: string } = {}) {
  const home = tempHome();
  const root = join(home, "code");
  for (const repo of options.repos ?? ["alpha", "beta", "gamma"])
    mkdirSync(join(root, repo, ".git"), { recursive: true });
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
  let nextPid = 500;
  const on: { kill?: () => void } = {};
  const exec = fakeExec(({ command, args }: Call) => {
    if (command === claude && args[0] === "agents") return JSON.stringify(agents);
    if (command !== "tmux") return undefined;
    const target = (args[args.indexOf("-t") + 1] ?? "").replace(/^=/, "");
    switch (args[0]) {
      case "-V":
        return "tmux 3.7\n";
      case "list-sessions":
        return [...tmux.keys()].join("\n") + "\n";
      case "has-session":
        return tmux.has(target) ? "" : undefined;
      case "kill-session":
        on.kill?.();
        return tmux.delete(target) ? "" : undefined;
      case "rename-session": {
        const tmuxSession = tmux.get(target);
        if (!tmuxSession || tmux.has(args[3]!)) return undefined;
        tmux.delete(target);
        tmux.set(args[3]!, tmuxSession);
        return "";
      }
      case "new-session": {
        const name = args[args.indexOf("-s") + 1];
        const dir = args[args.indexOf("-c") + 1]!;
        tmux.set(name!, {
          pid: String(nextPid++),
          dir,
          command: args.slice(args.indexOf("-c") + 2).join(" "),
        });
        return "";
      }
      case "display-message": {
        const tmuxSession = tmux.get(target);
        if (!tmuxSession) return undefined;
        const format = args.at(-1);
        if (format === "#{pane_pid}") return `${tmuxSession.pid}\n`;
        if (format === "#{session_path}") return `${tmuxSession.dir}\n`;
        if (format === "#{pane_current_command}") return "2.1.300\n";
        return "";
      }
      case "capture-pane":
        return "";
    }
    return undefined;
  });
  /** A live ps- session, registered with claude unless told otherwise. */
  const live = ({
    repo,
    agent = {},
    dir = join(root, repo),
  }: {
    repo: string;
    agent?: Record<string, unknown>;
    dir?: string;
  }) => {
    const pid = String(nextPid++);
    tmux.set(`ps-${repo}`, { pid, dir, command: "claude" });
    if (agent.registered !== false)
      agents.push({ pid: Number(pid), cwd: dir, status: "idle", name: repo, ...agent });
    return pid;
  };
  const io = {
    stdout: "",
    stderr: "",
    out: (text: string) => void (io.stdout += text),
    err: (text: string) => void (io.stderr += text),
  };
  const sessions = (argv: string[]) => {
    io.stdout = "";
    io.stderr = "";
    return run({ argv, io, deps: { exec, config, cwd: root } });
  };
  const launches = () =>
    exec.calls.filter((call) => call.command === "tmux" && call.args[0] === "new-session");
  const kills = () =>
    exec.calls.filter((call) => call.command === "tmux" && call.args[0] === "kill-session");
  /** A transcript for a repo on the default account, so `--continue` there finds a conversation. */
  const converse = ({ repo, entrypoint }: { repo: string; entrypoint?: string }) =>
    conversation({
      configDir: config.env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
      dir: join(root, repo),
      entrypoint,
    });
  return {
    home,
    root,
    claude,
    config,
    tmux,
    agents,
    on,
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
    const machine = makeMachine();
    expect(await machine.sessions(["start", "--dir", "alpha", "--prompt", "say 'hi'\nnow"])).toBe(
      0
    );
    expect(machine.launches()).toHaveLength(1);
    expect(machine.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "ps-alpha",
      "-c",
      join(machine.root, "alpha"),
      machine.claude,
      "--remote-control",
      "Alpha",
      "--name",
      "Alpha",
      "--",
      "say 'hi'\nnow",
    ]);
    expect(machine.io.stdout).toBe("=> started ps-alpha\n");
    expect(rosterView({ file: machine.config.rosterFile, root: machine.root })).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha" },
    ]);
  });

  it("puts forwarded args before the prompt, and -- between, so a variadic flag cannot take it", async () => {
    const machine = makeMachine();
    expect(
      await machine.sessions([
        "start",
        "--dir",
        "alpha",
        "--prompt",
        "go",
        "--",
        "--add-dir",
        "/tmp/a",
      ])
    ).toBe(0);
    expect(machine.launches()[0]!.args.slice(6)).toEqual([
      machine.claude,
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
    const machine = makeMachine();
    machine.live({ repo: "alpha", agent: { status: "waiting", waitingFor: "input" } });
    expect(await machine.sessions(["start", "--dir", "alpha", "--dir", "beta"])).toBe(0);
    expect(machine.io.stdout).toMatch(
      /=> already running ps-alpha \(pid \d+, waiting\(input\)\) — left alone/
    );
    expect(machine.launches().map((call) => call.args[3])).toEqual(["ps-beta"]);
  });

  it("uses the remembered display name and passes --continue and extra args through", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha: Notes\n" });
    machine.converse({ repo: "alpha" });
    await machine.sessions(["start", "--dir", "alpha", "--continue", "--", "--model", "opus"]);
    expect(machine.launches()[0]!.args.slice(6)).toEqual([
      machine.claude,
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
    const machine = makeMachine();
    await machine.sessions(["start", "--dir", "./beta"]);
    expect(machine.launches()[0]!.args[3]).toBe("ps-beta");
    expect(readRoster(machine.config.rosterFile)[0]!.dir).toBe(join(machine.root, "beta"));
    const solo = join(machine.home, "elsewhere", "solo");
    write({ file: join(solo, "CLAUDE.md"), body: "" });
    expect(await machine.sessions(["start", "--dir", "~/elsewhere/solo"])).toBe(0);
    expect(machine.launches()[1]!.args.slice(3, 6)).toEqual(["ps-solo", "-c", solo]);
    expect(await machine.sessions(["stop", "--dir", "solo", "--force"])).toBe(0);
    expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=ps-solo"]);
  });

  it("with no account map and no roots, starts a folder by path as on a machine with no map", async () => {
    const machine = makeMachine();
    rmSync(machine.config.rootsFile);
    expect(await machine.sessions(["start", "--dir", "./alpha"])).toBe(0);
    // No `env` words: the session inherits the environment, and nothing names an account.
    expect(machine.launches()[0]!.args.slice(3, 7)).toEqual([
      "ps-alpha",
      "-c",
      join(machine.root, "alpha"),
      machine.claude,
    ]);
    expect(machine.io.stdout).toBe("=> started ps-alpha\n");
    expect(readRoster(machine.config.rosterFile)).toEqual([
      { dir: join(machine.root, "alpha"), session: "ps-alpha", name: "Alpha" },
    ]);
    expect(existsSync(machine.config.rootsFile)).toBe(false);
  });

  it("dry-run launches nothing and writes no roster, showing the command quoted", async () => {
    const machine = makeMachine({ roster: "alpha\tDocs: Notes\n" });
    await machine.sessions(["start", "--dir", "alpha", "-n"]);
    expect(machine.launches()).toHaveLength(0);
    expect(machine.io.stdout).toContain(
      `=> would start ps-alpha\n     in ${machine.root}/alpha, named "Docs: Notes"`
    );
    expect(machine.io.stdout).toContain(`--remote-control 'Docs: Notes'`);
    expect(readFileSync(machine.config.rosterFile, "utf8")).toBe(
      rosterText({ root: machine.root, spec: "alpha\tDocs: Notes\n" })
    );
  });

  it("refuses an unknown folder before starting any", async () => {
    const machine = makeMachine();
    expect(await machine.sessions(["start", "--dir", "alpha", "--dir", "nope"])).toBe(1);
    expect(machine.io.stderr).toMatch(
      /no folder named 'nope' on the roster or under the roots \(code\) — give its path/
    );
    expect(machine.launches()).toHaveLength(0);
  });

  it("refuses with no --dir, pointing at resume", async () => {
    const machine = makeMachine();
    expect(await machine.sessions(["start"])).toBe(1);
    expect(machine.io.stderr).toMatch(/name at least one --dir — or `sessions resume --all`/);
  });
});

describe("accounts", () => {
  const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

  it("launches through env on the chosen account and remembers it", async () => {
    const machine = makeMachine();
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    await machine.sessions(["start", "--dir", "alpha", "--account", "work"]);
    expect(machine.launches()[0]!.args.slice(6, 8)).toEqual([
      "env",
      `CLAUDE_CONFIG_DIR=${machine.home}/.claude-work`,
    ]);
    expect(rosterView({ file: machine.config.rosterFile, root: machine.root })).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha", account: "work" },
    ]);
    await machine.sessions(["start", "--dir", "beta"]);
    expect(machine.launches()[1]!.args.slice(6, 9)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
  });

  it("refuses an account the map lacks, naming the ones it has", async () => {
    const machine = makeMachine();
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    expect(await machine.sessions(["start", "--dir", "alpha", "--account", "typo"])).toBe(1);
    expect(machine.io.stderr).toMatch(
      /alpha: unknown account 'typo' \(from --account\) — .* has: personal work/
    );
    expect(machine.launches()).toHaveLength(0);
  });
});

describe("resume", () => {
  it("resumes a repo with no conversation fresh, since --continue there would exit at once", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    machine.converse({ repo: "alpha" });
    machine.converse({ repo: "beta", entrypoint: "sdk-cli" });
    expect(await machine.sessions(["resume", "--all", "--kind", "primary"])).toBe(0);
    expect(
      machine.launches().map((call) => [call.args[3], call.args.includes("--continue")])
    ).toEqual([
      ["ps-alpha", true],
      ["ps-beta", false],
    ]);
  });

  it("--all brings back the roster with --continue, skipping stale entries", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\ngone\tGone\n" });
    machine.converse({ repo: "alpha" });
    machine.live({ repo: "beta" });
    expect(await machine.sessions(["resume", "--all"])).toBe(0);
    expect(machine.io.stderr).toContain("SKIP ps-gone — ~/code/gone is gone (stale roster entry)");
    expect(
      machine.launches().map((call) => call.args.slice(3, 4).concat(call.args.slice(-1)))
    ).toEqual([["ps-alpha", "--continue"]]);
    expect(machine.io.stdout).toContain(
      "no linked worktrees in the repos on the roster or under a root"
    );
  });

  it("refuses an empty roster when primaries are all that was asked for, and --all with --repo", async () => {
    const machine = makeMachine();
    expect(await machine.sessions(["resume", "--all", "--kind", "primary"])).toBe(1);
    expect(machine.io.stderr).toMatch(/the roster is empty .* `sessions start --dir <name>`/);
    // Spanning both kinds, an empty roster is only a note: the worktrees may still need resuming.
    expect(await machine.sessions(["resume", "--all"])).toBe(0);
    expect(machine.io.stdout).toContain("the roster is empty — no primary sessions to resume");
    expect(await machine.sessions(["resume", "--all", "--dir", "alpha"])).toBe(1);
    expect(machine.io.stderr).toMatch(/--all and --dir\/--label\/--path together/);
  });
});

describe("stop", () => {
  it("kills the session and takes the folder off the roster", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    machine.live({ repo: "alpha" });
    expect(await machine.sessions(["stop", "--dir", "alpha"])).toBe(0);
    expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=ps-alpha"]);
    expect(
      rosterView({ file: machine.config.rosterFile, root: machine.root }).map(
        (entry) => entry.folder
      )
    ).toEqual(["beta"]);
  });

  it("refuses busy and unregistered sessions without --force, exiting 1", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    machine.live({ repo: "alpha", agent: { status: "busy" } });
    machine.live({ repo: "beta", agent: { registered: false } });
    expect(await machine.sessions(["stop", "--all"])).toBe(1);
    expect(machine.io.stderr).toContain("SKIP ps-alpha — status busy (mid-task); pass --force");
    expect(machine.io.stderr).toContain("SKIP ps-beta — not registered yet");
    expect(machine.kills()).toHaveLength(0);
    expect(readRoster(machine.config.rosterFile)).toHaveLength(2);
    expect(await machine.sessions(["stop", "--all", "--force"])).toBe(0);
    expect(machine.kills()).toHaveLength(2);
  });

  it("never reaches a session outside the ps- prefix", async () => {
    const machine = makeMachine();
    machine.tmux.set("wts-alpha", { pid: "9", dir: "/x", command: "claude" });
    machine.tmux.set("alpha", { pid: "8", dir: "/x", command: "claude" });
    await machine.sessions(["stop", "--all"]);
    expect(machine.io.stdout).toContain("no ps- sessions running");
    await machine.sessions(["stop", "--dir", "alpha"]);
    expect(machine.io.stdout).toContain("=> ~/code/alpha has no session — nothing to stop");
    expect(machine.kills()).toHaveLength(0);
  });

  it("dry-run kills nothing and keeps the roster", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.live({ repo: "alpha" });
    await machine.sessions(["stop", "--all", "-n"]);
    expect(machine.io.stdout).toMatch(/=> would stop ps-alpha \(pid \d+, idle\)/);
    expect(machine.kills()).toHaveLength(0);
    expect(readRoster(machine.config.rosterFile)).toHaveLength(1);
  });
});

describe("a rostered folder that is gone, named by path", () => {
  it("is stopped and forgotten, as by name; a start there is still refused", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    const dir = join(machine.root, "alpha");
    machine.live({ repo: "alpha" });
    rmSync(dir, { recursive: true });
    expect(await machine.sessions(["start", "--dir", dir])).toBe(1);
    expect(machine.io.stderr).toContain("~/code/alpha is gone");
    expect(await machine.sessions(["stop", "--dir", dir])).toBe(0);
    expect(machine.kills().map((call) => call.args.at(-1))).toEqual(["=ps-alpha"]);
    expect(readRoster(machine.config.rosterFile)).toHaveLength(0);
    expect(await machine.sessions(["stop", "--dir", dir])).toBe(1);
    expect(machine.io.stderr).toContain("no folder at");
  });
});

describe("restart", () => {
  it("stops and starts each running session, always continuing, roster untouched", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha: General\n" });
    machine.converse({ repo: "alpha" });
    machine.live({ repo: "alpha", agent: { name: "Alpha: General" } });
    const before = readFileSync(machine.config.rosterFile, "utf8");
    expect(await machine.sessions(["restart", "--all"])).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(machine.launches()[0]!.args.slice(-5)).toEqual([
      "--remote-control",
      "Alpha: General",
      "--name",
      "Alpha: General",
      "--continue",
    ]);
    expect(readFileSync(machine.config.rosterFile, "utf8")).toBe(before);
    expect(machine.io.stdout).toContain("self-heal");
  });

  it("keeps the session's current name, whose record goes with the killed process", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha", agent: { name: "Renamed" } });
    const record = ({ file, name, updatedAt }: { file: string; name: string; updatedAt: number }) =>
      write({
        file: join(machine.home, ".claude", "sessions", file),
        body: JSON.stringify({
          cwd: join(machine.root, "alpha"),
          tmux: "ps-alpha",
          name,
          updatedAt,
        }),
      });
    record({ file: "1.json", name: "Left by a crash", updatedAt: 1 });
    const current = record({ file: "2.json", name: "Renamed", updatedAt: 2 });
    machine.on.kill = () => rmSync(current);
    expect(await machine.sessions(["restart", "--dir", "alpha"])).toBe(0);
    expect(machine.launches()[0]!.args).toContain("Renamed");
  });

  it("drops --continue for an explicit --resume, and refuses --continue itself", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha" });
    await machine.sessions(["restart", "--dir", "alpha", "--", "--resume", "abc"]);
    expect(machine.launches()[0]!.args.slice(-2)).toEqual(["--resume", "abc"]);
    expect(machine.launches()[0]!.args).not.toContain("--continue");
    expect(await machine.sessions(["restart", "--dir", "alpha", "--continue"])).toBe(1);
    expect(machine.io.stderr).toMatch(/restart always resumes the conversation; drop it/);
  });

  it("a busy session is skipped and the run exits 1; the others still restart", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha", agent: { status: "busy" } });
    machine.live({ repo: "beta" });
    expect(await machine.sessions(["restart", "--all"])).toBe(1);
    expect(machine.launches().map((call) => call.args[3])).toEqual(["ps-beta"]);
  });

  it("dry-run plans the replacement rather than reporting it as already running", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha" });
    await machine.sessions(["restart", "--all", "-n"]);
    expect(machine.io.stdout).toMatch(/=> would restart ps-alpha \(pid \d+, idle\)\n/);
    expect(machine.io.stdout).not.toContain("would stop");
    expect(machine.io.stdout).not.toContain("would start");
    expect(machine.io.stdout).not.toContain("already running");
    expect(machine.kills()).toHaveLength(0);
    expect(machine.launches()).toHaveLength(0);
  });

  it("refuses a folder that is gone, by name, path or --all, even with --force; the rest restart", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    machine.live({ repo: "alpha" });
    machine.live({ repo: "beta" });
    rmSync(join(machine.root, "alpha"), { recursive: true });
    for (const typed of ["alpha", join(machine.root, "alpha")]) {
      expect(await machine.sessions(["restart", "--dir", typed, "--force"])).toBe(1);
      expect(machine.io.stderr).toContain("SKIP ps-alpha — its folder is gone (~/code/alpha)");
    }
    expect(machine.kills()).toHaveLength(0);
    expect(await machine.sessions(["restart", "--all"])).toBe(1);
    expect(machine.kills().map((call) => call.args.at(-1))).toEqual(["=ps-beta"]);
    expect(machine.launches().map((call) => call.args[3])).toEqual(["ps-beta"]);
  });

  it("restarts a session whose name no longer resolves where tmux says it runs", async () => {
    const machine = makeMachine();
    mkdirSync(join(machine.root, "org", ".github", ".git"), { recursive: true });
    machine.live({ repo: "org-github", agent: {}, dir: join(machine.root, "org", ".github") });
    expect(await machine.sessions(["restart", "--all"])).toBe(0);
    expect(machine.launches()[0]!.args.slice(3, 6)).toEqual([
      "ps-org-github",
      "-c",
      join(machine.root, "org", ".github"),
    ]);
  });
});

describe("list", () => {
  it("shows the roster, what runs and strays; a running session deeper than any root too", async () => {
    const machine = makeMachine({ roster: "gamma\tGamma\n" });
    machine.live({ repo: "alpha", agent: { status: "waiting", waitingFor: "input" } });
    machine.agents.push({
      pid: 77,
      cwd: join(machine.root, "beta"),
      status: "idle",
      name: "Desktop beta",
    });
    mkdirSync(join(machine.root, "deep", "er", "cfg", ".git"), { recursive: true });
    machine.live({ repo: "cfg", agent: {}, dir: join(machine.root, "deep", "er", "cfg") });
    expect(await machine.sessions(["list"])).toBe(0);
    const lines = machine.io.stdout.split("\n");
    expect(lines[0]).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+REMOTE\s+VER\s+STATUS\s+BRANCH\s+NOTE$/);
    expect(lines.slice(1, 5).map((line) => line.split(/\s+/)[0])).toEqual([
      "alpha",
      "cfg",
      "gamma",
      "beta",
    ]);
    expect(lines.find((line) => line.startsWith("alpha"))).toMatch(
      /alpha\s+-\s+up\s+\?\s+2\.1\.300\s+waiting\(input\)/
    );
    expect(lines.find((line) => line.startsWith("beta"))).toMatch(
      /beta\s+-\s+pane\s.*Desktop beta — not started by this tool/
    );
    expect(lines.find((line) => line.startsWith("gamma"))).toMatch(/gamma\s+-\s+down\s+-\s+-\s+-/);
    expect(machine.io.stdout).toContain(
      "=> 2 of 4 primary folders with a ps- session; 1 with a session started elsewhere"
    );
  });

  it("--available adds every folder under the roots with no session", async () => {
    const machine = makeMachine();
    write({ file: join(machine.root, "notes", "CLAUDE.md"), body: "" });
    mkdirSync(join(machine.root, "plain"));
    await machine.sessions(["list", "--json"]);
    expect(JSON.parse(machine.io.stdout)).toEqual([]);
    machine.live({ repo: "alpha" });
    await machine.sessions(["list", "--json", "--available"]);
    const rows = JSON.parse(machine.io.stdout);
    expect(rows.map((row: { folder: string; state: string }) => [row.folder, row.state])).toEqual([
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
    const machine = makeMachine();
    const wikis = join(machine.home, "wikis");
    write({ file: join(wikis, "alpha", "CLAUDE.md"), body: "" });
    write({ file: machine.config.rootsFile, body: `code\t${machine.root}\nwikis\t${wikis}\n` });
    machine.live({ repo: "alpha" });
    await machine.sessions(["list", "--json", "--available"]);
    const rows = JSON.parse(machine.io.stdout) as { folder: string; state: string }[];
    expect(rows.filter((row) => row.folder.endsWith("alpha"))).toEqual([
      expect.objectContaining({ folder: "code:alpha", state: "up" }),
      expect.objectContaining({ folder: "wikis:alpha", state: "down" }),
    ]);
  });

  it("with a map, shows the account running or the one a start would choose", async () => {
    const machine = makeMachine({ roster: "beta\tBeta\twork\n" });
    write({
      file: join(machine.home, ".config", "sessions", "accounts"),
      body: `personal\t${machine.home}/.claude\nwork\t${machine.home}/.h\n`,
    });
    await machine.sessions(["list", "--available"]);
    expect(machine.io.stdout).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+ACCOUNT\s+REMOTE/);
    expect(machine.io.stdout).toMatch(/alpha\s+-\s+down\s+\(personal\)/);
    expect(machine.io.stdout).toMatch(/beta\s+-\s+down\s+\(work\)/);
  });
});

describe("names across a stop", () => {
  it("a stopped folder comes back under its display name, though claude deleted its record", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha", agent: { name: "Alpha: Notes" } });
    await machine.sessions(["stop", "--dir", "alpha"]);
    expect(readRoster(machine.config.rosterFile)).toEqual([]);
    // Claude drops the record with the process; the registry no longer knows the session.
    machine.agents.length = 0;
    await machine.sessions(["resume", "--dir", "alpha"]);
    expect(machine.launches()[0]!.args).toContain("Alpha: Notes");
    expect(rosterView({ file: machine.config.rosterFile, root: machine.root })).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Alpha: Notes" },
    ]);
  });

  it("restart does not count the session it just stopped as another in the checkout", async () => {
    const machine = makeMachine();
    machine.live({ repo: "alpha" });
    await machine.sessions(["restart", "--dir", "alpha"]);
    expect(machine.io.stdout).not.toContain("already has");
    const other = makeMachine();
    other.live({ repo: "alpha" });
    other.agents.push({ pid: 1, cwd: join(other.root, "alpha"), status: "idle" });
    await other.sessions(["restart", "--dir", "alpha"]);
    expect(other.io.stdout).toContain("this checkout already holds 1 other session(s)");
  });
});

describe("every verb", () => {
  it("refreshes the roster from live sessions first, never pruning", async () => {
    const machine = makeMachine({ roster: "beta\tBeta\n" });
    machine.live({ repo: "alpha", agent: { name: "Renamed alpha" } });
    await machine.sessions(["list"]);
    expect(rosterView({ file: machine.config.rosterFile, root: machine.root })).toEqual([
      { folder: "alpha", session: "ps-alpha", name: "Renamed alpha" },
      { folder: "beta", session: "ps-beta", name: "Beta" },
    ]);
  });

  it("refuses to run without a runnable claude, naming the variable", async () => {
    const machine = makeMachine();
    chmodSync(machine.claude, 0o644);
    expect(await machine.sessions(["list"])).toBe(1);
    expect(machine.io.stderr).toMatch(/claude not executable at .* — set SESSIONS_CLAUDE/);
  });
});

describe("folders without git", () => {
  const wikiRoot = (machine: ReturnType<typeof makeMachine>) => {
    const wikis = join(machine.home, "wikis");
    write({ file: join(wikis, "team_notes", "CLAUDE.md"), body: "# wiki\n" });
    write({
      file: machine.config.rootsFile,
      body: `code\t${machine.root}\nwikis\t${wikis}\tlabel=Wiki\n`,
    });
    return join(wikis, "team_notes");
  };

  it("starts, named behind its root's label, and lists without a branch", async () => {
    const machine = makeMachine();
    const dir = wikiRoot(machine);
    expect(await machine.sessions(["start", "--dir", "team_notes"])).toBe(0);
    expect(machine.launches()[0]!.args.slice(3, 6)).toEqual(["ps-team_notes", "-c", dir]);
    expect(machine.launches()[0]!.args).toContain("Wiki: Team Notes");
    await machine.sessions(["list", "--json"]);
    expect(JSON.parse(machine.io.stdout)[0]).toMatchObject({
      folder: "team_notes",
      session: "ps-team_notes",
      branch: "-",
      state: "up",
    });
  });

  it("refuses every worktree verb, saying why", async () => {
    const machine = makeMachine();
    wikiRoot(machine);
    expect(await machine.sessions(["start", "--dir", "wikis:team_notes", "--label", "x"])).toBe(1);
    expect(machine.io.stderr).toMatch(
      /~\/wikis\/team_notes is not a git repo, so it has no worktrees — `sessions start --dir wikis:team_notes` runs its primary session/
    );
    expect(await machine.sessions(["resume", "--dir", "team_notes", "--kind", "worktree"])).toBe(1);
    expect(machine.io.stderr).toMatch(/is not a git repo/);
    expect(await machine.sessions(["reap", "--dir", "team_notes", "--label", "x"])).toBe(1);
    expect(machine.io.stderr).toMatch(/is not a git repo/);
    expect(machine.launches()).toHaveLength(0);
  });
});

describe("session names", () => {
  /** `notes` under both `code` and `wikis`, the code one already running as ps-notes. */
  const clash = async () => {
    const machine = makeMachine({ repos: ["notes"] });
    const wikis = join(machine.home, "wikis");
    write({ file: join(wikis, "notes", "CLAUDE.md"), body: "" });
    write({ file: machine.config.rootsFile, body: `code\t${machine.root}\nwikis\t${wikis}\n` });
    expect(await machine.sessions(["start", "--dir", "code:notes"])).toBe(0);
    return { machine, wikis };
  };

  it("refuses a first start whose bare name another folder holds, naming both ways out", async () => {
    const { machine } = await clash();
    expect(await machine.sessions(["start", "--dir", "wikis:notes"])).toBe(1);
    expect(machine.io.stderr).toBe(
      "sessions: start: ps-notes is already the session for ~/code/notes — tell the two apart one of two ways:\n" +
        "  scope both:     sessions rename ps-notes ps-code-notes, then sessions start --dir wikis:notes --session ps-wikis-notes\n" +
        "  scope this one: sessions start --dir wikis:notes --session ps-wikis-notes\n"
    );
    expect(machine.launches()).toHaveLength(1);
  });

  it("stop and restart of the never-started folder leave the other folder's session alone", async () => {
    const { machine } = await clash();
    expect(await machine.sessions(["stop", "--dir", "wikis:notes", "--force"])).toBe(0);
    expect(machine.io.stdout).toContain("=> ~/wikis/notes has no session — nothing to stop");
    expect(await machine.sessions(["restart", "--dir", "wikis:notes", "--force"])).toBe(1);
    expect(machine.io.stderr).toContain("start: ps-notes is already the session for ~/code/notes");
    expect(machine.kills()).toEqual([]);
    expect(machine.launches()).toHaveLength(1);
    expect(
      rosterView({ file: machine.config.rosterFile, root: machine.home }).map((entry) => [
        entry.folder,
        entry.session,
      ])
    ).toEqual([["code/notes", "ps-notes"]]);
  });

  it("stop refuses a name that matches two folders, listing both, and kills nothing", async () => {
    const { machine } = await clash();
    expect(await machine.sessions(["stop", "--dir", "notes", "--force"])).toBe(1);
    expect(machine.io.stderr).toBe(
      "sessions: 'notes' names 2 folders — pick one: code:notes, wikis:notes\n"
    );
    expect(machine.kills()).toEqual([]);
  });

  it("scope this one: the new folder starts scoped, the old keeps its bare name", async () => {
    const { machine, wikis } = await clash();
    expect(
      await machine.sessions(["start", "--dir", "wikis:notes", "--session", "ps-wikis-notes"])
    ).toBe(0);
    expect(machine.launches()[1]!.args.slice(3, 6)).toEqual([
      "ps-wikis-notes",
      "-c",
      join(wikis, "notes"),
    ]);
    // Recorded, so a later start, stop or resume finds it under that name with no --session.
    // A session launched here is never registered with the fake claude, hence --force.
    await machine.sessions(["stop", "--dir", "wikis:notes", "--force"]);
    expect(machine.kills().at(-1)!.args).toEqual(["kill-session", "-t", "=ps-wikis-notes"]);
    expect(
      await machine.sessions(["start", "--dir", "wikis:notes", "--session", "wikis-notes"])
    ).toBe(0);
    expect(machine.launches().at(-1)!.args[3]).toBe("ps-wikis-notes");
    expect(
      rosterView({ file: machine.config.rosterFile, root: machine.home }).map((entry) => [
        entry.folder,
        entry.session,
      ])
    ).toEqual([
      ["code/notes", "ps-notes"],
      ["wikis/notes", "ps-wikis-notes"],
    ]);
  });

  it("scope both: the running session is renamed live, then the new one starts scoped", async () => {
    const { machine } = await clash();
    expect(await machine.sessions(["rename", "ps-notes", "ps-code-notes"])).toBe(0);
    expect(machine.io.stdout).toBe("=> renamed ps-notes to ps-code-notes\n");
    expect(machine.exec.calls.find((call) => call.args[0] === "rename-session")!.args).toEqual([
      "rename-session",
      "-t",
      "=ps-notes",
      "ps-code-notes",
    ]);
    expect(machine.tmux.has("ps-code-notes")).toBe(true);
    expect(machine.kills()).toHaveLength(0);
    // With ps-notes free, no --session is needed; scoping both is the clearer choice anyway.
    expect(
      await machine.sessions(["start", "--dir", "wikis:notes", "--session", "wikis-notes"])
    ).toBe(0);
    expect(
      rosterView({ file: machine.config.rosterFile, root: machine.home }).map((entry) => [
        entry.folder,
        entry.session,
      ])
    ).toEqual([
      ["code/notes", "ps-code-notes"],
      ["wikis/notes", "ps-wikis-notes"],
    ]);
    // A later restart keeps the renamed session where it is.
    await machine.sessions(["restart", "--dir", "code:notes", "--force"]);
    expect(machine.launches().at(-1)!.args.slice(3, 4)).toEqual(["ps-code-notes"]);
  });

  it("renames a session that is not running on the roster alone", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    expect(await machine.sessions(["rename", "alpha", "first", "-n"])).toBe(0);
    expect(machine.io.stdout).toBe(
      "=> would rename ps-alpha to ps-first (not running: on the roster only)\n"
    );
    expect(readRoster(machine.config.rosterFile)[0]!.session).toBe("ps-alpha");
    expect(await machine.sessions(["rename", "alpha", "first"])).toBe(0);
    expect(machine.exec.calls.some((call) => call.args[0] === "rename-session")).toBe(false);
    await machine.sessions(["resume", "--dir", "alpha"]);
    expect(machine.launches()[0]!.args[3]).toBe("ps-first");
  });

  it.each([
    [["rename", "ps-alpha"], /takes two names/],
    [["rename", "nope", "x"], /no session ps-nope, running or on the roster/],
    [["rename", "alpha", "beta"], /ps-beta is already taken/],
    [["rename", "alpha", "a.b"], /'a\.b' is not a usable session name/],
    [["rename", "wts-x", "y"], /wts-x is a worktree session, named by its label/],
    [["rename", "alpha", "alpha"], /ps-alpha is already called that/],
  ])("rename refuses %j", async (argv, message) => {
    const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    expect(await machine.sessions(argv)).toBe(1);
    expect(machine.io.stderr).toMatch(message);
  });

  it("start --session names a first start, and refuses one that disagrees with the roster or is taken", async () => {
    const machine = makeMachine({ roster: "beta\tBeta\n" });
    expect(await machine.sessions(["start", "--dir", "alpha", "--session", "a"])).toBe(0);
    expect(machine.launches()[0]!.args[3]).toBe("ps-a");
    expect(await machine.sessions(["start", "--dir", "beta", "--session", "b"])).toBe(1);
    expect(machine.io.stderr).toMatch(
      /is already ps-beta — `sessions rename ps-beta ps-b` renames it/
    );
    expect(await machine.sessions(["start", "--dir", "gamma", "--session", "ps-beta"])).toBe(1);
    expect(machine.io.stderr).toMatch(
      /ps-beta is already taken by ~\/code\/beta — pick another --session/
    );
    expect(
      await machine.sessions(["start", "--dir", "gamma", "--dir", "beta", "--session", "g"])
    ).toBe(1);
    expect(machine.io.stderr).toMatch(/--session names one folder's session — give one --dir/);
  });

  it("follows a session renamed with tmux by hand, so stop --all forgets the right line", async () => {
    const machine = makeMachine({
      repos: ["alpha", "acme_org/.github"],
      roster: "acme_org/.github\tOrg\n",
    });
    machine.live({
      repo: "acme_org-github",
      agent: { name: "Org" },
      dir: join(machine.root, "acme_org", ".github"),
    });
    await machine.sessions(["stop", "--all"]);
    expect(machine.io.stdout).toContain("=> stopped ps-acme_org-github");
    expect(readRoster(machine.config.rosterFile)).toEqual([]);
  });
});
