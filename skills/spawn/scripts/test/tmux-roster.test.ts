import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadAccounts } from "../lib/accounts.ts";
import { recordedName } from "../lib/harness/claude-code.ts";
import { Registry } from "../lib/registry.ts";
import {
  defaultName,
  readRoster,
  rememberedName,
  rosterDirs,
  rosterForget,
  rosterKeepForWorktrees,
  rosterKeepsOnlyWorktrees,
  rosterRename,
  rosterSync,
  rosterUpsert,
  titleCase,
} from "../lib/roster.ts";
import { agentPaneAt, hasSession, isLive, listSessions, panes } from "../lib/tmux.ts";
import { cfgFor, fakeExec, tempHome, write } from "./helpers.ts";

const CLAUDE = "/home/.local/bin/claude";
const harness = cfgFor("/home", { SESSIONS_CLAUDE: CLAUDE }).harness;

describe("tmux", () => {
  const exec = fakeExec(({ cmd, args }) => {
    if (cmd === "tmux" && args[0] === "list-sessions") return "ps-a\nwts-b\nmine\nps-c\n";
    if (cmd === "tmux" && args[0] === "list-panes")
      return "/r/a\t10\tps-a\n/r/b\t11\twts-b\n/r/b\t12\tmine\n";
    if (cmd === "tmux" && args[0] === "display-message") return args[3] === "ps-a" ? "10\n" : "";
    if (cmd === "tmux" && args[0] === "has-session") return args[2] === "=ps-a" ? "" : undefined;
    if (cmd === "ps")
      return args[3] === "12" || args[3] === "10" ? `${CLAUDE} --remote-control x\n` : "-zsh\n";
    return undefined;
  });

  it("lists only the prefix's sessions", () => {
    expect(listSessions(exec, "ps")).toEqual(["ps-a", "ps-c"]);
    expect(listSessions(exec, "wts")).toEqual(["wts-b"]);
    expect(listSessions(fakeExec(), "ps")).toEqual([]);
  });

  it("checks sessions exactly and liveness from argv", () => {
    expect(hasSession(exec, "ps-a")).toBe(true);
    expect(hasSession(exec, "ps")).toBe(false);
    expect(isLive(exec, "ps-a", harness)).toBe(true);
    expect(isLive(exec, "ps-c", harness)).toBe(false);
  });

  it("finds a claude pane in a directory under any session name, last pane included", () => {
    expect(panes(exec)).toHaveLength(3);
    expect(agentPaneAt(exec, "/r/b", harness)).toBe("mine");
    expect(agentPaneAt(exec, "/r/none", harness)).toBeUndefined();
  });
});

describe("a folder named through a symlink", () => {
  // The harness and tmux report the physical cwd; the folder arrives as the link.
  const real = path.join(fs.realpathSync(tempHome()), "code", "api");
  fs.mkdirSync(real, { recursive: true });
  const link = path.join(tempHome(), "code-link");
  fs.symlinkSync(path.dirname(real), link);
  const viaLink = path.join(link, "api");

  it("still matches the registry's and tmux's physical cwd", () => {
    const reg = new Registry([{ pid: 1, account: "", cwd: real }]);
    expect(reg.inCwd(viaLink)).toHaveLength(1);
    const exec = fakeExec(({ cmd, args }) => {
      if (cmd === "tmux" && args[0] === "list-panes") return `${real}\t10\tscratch\n`;
      if (cmd === "ps") return `${CLAUDE} --remote-control x\n`;
      return undefined;
    });
    expect(agentPaneAt(exec, viaLink, harness)).toBe("scratch");
  });

  it("still finds the name recorded for it", () => {
    const dir = path.join(tempHome(), "sessions");
    write(path.join(dir, "1.json"), JSON.stringify({ cwd: real, tmux: "ps-api", name: "API" }));
    expect(recordedName([dir], viaLink, "ps")).toBe("API");
  });
});

describe("roster", () => {
  it("upserts keeping a remembered account, forgets, and stays sorted by folder", () => {
    const file = path.join(tempHome(), "state", "roster.jsonl");
    rosterUpsert(file, { dir: "/r/zeta", session: "ps-zeta", name: "Zeta" });
    rosterUpsert(file, { dir: "/r/alpha", session: "ps-alpha", name: "Alpha", account: "work" });
    rosterUpsert(file, { dir: "/r/alpha", name: "Alpha renamed" });
    expect(fs.readFileSync(file, "utf8")).toBe(
      '{"dir":"/r/alpha","session":"ps-alpha","name":"Alpha renamed","account":"work"}\n' +
        '{"dir":"/r/zeta","session":"ps-zeta","name":"Zeta"}\n'
    );
    rosterForget(file, "/r/zeta");
    expect(readRoster(file)).toEqual([
      { dir: "/r/alpha", session: "ps-alpha", name: "Alpha renamed", account: "work" },
    ]);
    // No temp files left behind; the names file keeps what the roster forgot.
    expect(fs.readdirSync(path.dirname(file))).toEqual(["names.jsonl", "roster.jsonl"]);
    expect(fs.readFileSync(path.join(path.dirname(file), "names.jsonl"), "utf8")).toBe(
      '{"dir":"/r/alpha","name":"Alpha renamed"}\n{"dir":"/r/zeta","name":"Zeta"}\n'
    );
  });

  it("keeps a field it does not know through a rewrite, and renames a session", () => {
    const file = write(
      path.join(tempHome(), "roster.jsonl"),
      '{"dir":"/r/a","session":"ps-a","later":{"x":1}}\n'
    );
    rosterUpsert(file, { dir: "/r/a", name: "A" });
    rosterRename(file, "ps-a", "ps-code-a");
    expect(readRoster(file)).toEqual([
      { dir: "/r/a", session: "ps-code-a", later: { x: 1 }, name: "A" },
    ]);
  });

  it("keeps a repo for its worktrees apart from the primaries, until a primary start takes it over", () => {
    const file = path.join(tempHome(), "roster.jsonl");
    rosterKeepForWorktrees(file, "/r/wt");
    rosterUpsert(file, { dir: "/r/a", session: "ps-a" });
    rosterKeepForWorktrees(file, "/r/a"); // a primary entry is left as it is
    expect(readRoster(file)).toEqual([{ dir: "/r/a", session: "ps-a" }]);
    expect(rosterDirs(file)).toEqual(["/r/a", "/r/wt"]);
    expect(rosterKeepsOnlyWorktrees(file, "/r/wt")).toBe(true);
    rosterUpsert(file, { dir: "/r/wt", session: "ps-wt" });
    expect(readRoster(file)).toEqual([
      { dir: "/r/a", session: "ps-a" },
      { dir: "/r/wt", session: "ps-wt" },
    ]);
    expect(rosterKeepsOnlyWorktrees(file, "/r/wt")).toBe(false);
  });

  it("refuses a line it cannot read rather than dropping it on the next write", () => {
    const file = write(
      path.join(tempHome(), "roster.jsonl"),
      '{"dir":"/r/a","session":"ps-a"}\nalpha\tAlpha\n'
    );
    expect(() => readRoster(file)).toThrow(/roster\.jsonl:2 is not a roster line/);
  });

  it("names a folder from Claude's newest ps- record, then the roster, then the names it had, then its own", () => {
    const home = tempHome();
    const cfg = cfgFor(home);
    const accts = loadAccounts(cfg);
    const rec = (n: string, r: object) =>
      write(path.join(home, ".claude", "sessions", n), JSON.stringify(r));
    rec("1.json", { cwd: "/r/docs", tmux: "ps-docs", name: "Old", updatedAt: 1 });
    rec("2.json", { cwd: "/r/docs", tmux: "ps-docs", name: "Docs: General", updatedAt: 2 });
    rec("3.json", { cwd: "/r/docs", tmux: "wts-x", name: "Worktree", updatedAt: 3 });
    rec("4.json", { cwd: "/r/docs", name: "Desktop pane", updatedAt: 4 });
    write(path.join(home, ".claude", "sessions", "5.json"), "{ half-written");
    expect(recordedName([path.join(home, ".claude", "sessions")], "/r/docs", "ps")).toBe(
      "Docs: General"
    );
    expect(rememberedName(cfg, accts, "/r/docs")).toBe("Docs: General");
    rosterUpsert(cfg.rosterFile, { dir: "/r/api", session: "ps-api", name: "API (CLI)" });
    expect(rememberedName(cfg, accts, "/r/api")).toBe("API (CLI)");
    rosterForget(cfg.rosterFile, "/r/api");
    expect(rememberedName(cfg, accts, "/r/api")).toBe("API (CLI)");
    expect(rememberedName(cfg, accts, "/r/api-gateway")).toBe("Api Gateway");
  });

  it("defaults a name to the folder's in title case, behind its root's label", () => {
    const home = tempHome();
    const cfg = cfgFor(home);
    fs.mkdirSync(path.join(home, "wikis", "team_notes"), { recursive: true });
    write(cfg.rootsFile, `wikis\t${path.join(home, "wikis")}\tlabel=Wiki\n`);
    expect(titleCase("api-gateway")).toBe("Api Gateway");
    expect(titleCase("docs.v2")).toBe("Docs V2");
    expect(defaultName(cfg, path.join(home, "wikis", "team_notes"))).toBe("Wiki: Team Notes");
    expect(defaultName(cfg, path.join(home, "elsewhere", "web"))).toBe("Web");
    // Scoped apart from another `web`, the scope shows where Remote Control lists it.
    const web = path.join(home, "code", "acme", "web");
    expect(defaultName(cfg, web, "ps-code-acme-web")).toBe("Code Acme: Web");
    expect(defaultName(cfg, web, "ps-web")).toBe("Web");
    expect(defaultName(cfg, web, "ps-shop")).toBe("Web");
    expect(defaultName(cfg, path.join(home, "wikis", "team_notes"), "ps-wikis-team_notes")).toBe(
      "Wiki: Team Notes"
    );
  });

  it("syncs names from live sessions, never removing, never writing a nameless one, and follows a hand rename", () => {
    const home = tempHome();
    write(
      path.join(home, ".config", "sessions", "accounts"),
      "personal\t~/.claude\nwork\t/x/work\n"
    );
    const cfg = cfgFor(home);
    const accts = loadAccounts(cfg);
    const docs = path.join(home, "docs");
    fs.mkdirSync(path.join(docs, ".git"), { recursive: true });
    rosterUpsert(cfg.rosterFile, { dir: "/r/gone", session: "ps-gone", name: "Gone" });
    rosterUpsert(cfg.rosterFile, { dir: "/r/young", session: "ps-young", name: "Young name" });
    rosterUpsert(cfg.rosterFile, { dir: "/r/web", session: "ps-web", name: "Web" });
    const at: Record<string, [string, string]> = {
      "ps-docs": ["10", docs],
      "ps-young": ["11", "/r/young"],
      "ps-mine": ["12", "/r/web"],
    };
    const exec = fakeExec(({ cmd, args }) => {
      if (cmd !== "tmux") return undefined;
      if (args[0] === "list-sessions") return "ps-docs\nps-young\nps-mine\n";
      if (args[0] === "display-message") {
        const s = at[args[3]!];
        return s && `${args[4] === "#{pane_pid}" ? s[0] : s[1]}\n`;
      }
      return undefined;
    });
    const reg = new Registry([
      { pid: 10, account: "work", name: "Docs (CLI)" },
      { pid: 12, account: "personal", name: "Web" },
    ]);
    rosterSync(exec, cfg, accts, reg);
    expect(readRoster(cfg.rosterFile)).toEqual(
      [
        { dir: "/r/gone", session: "ps-gone", name: "Gone" },
        // ps-web was renamed ps-mine with tmux by hand: found again by the folder it runs in.
        { dir: "/r/web", session: "ps-mine", name: "Web", account: "personal" },
        { dir: "/r/young", session: "ps-young", name: "Young name" },
        { dir: docs, session: "ps-docs", name: "Docs (CLI)", account: "work" },
      ].sort((a, b) => a.dir.localeCompare(b.dir))
    );
  });
});
