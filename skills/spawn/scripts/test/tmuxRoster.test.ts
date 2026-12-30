import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { recordedName } from "../harness/agents.ts";
import { loadAccounts } from "../machine/accounts.ts";
import { Registry } from "../machine/registry.ts";
import { Roster, defaultName, rememberedName, rosterSync, titleCase } from "../machine/roster.ts";
import { agentPaneAt, hasSession, isLive, listSessions, panes } from "../machine/tmux.ts";
import {
  configFor,
  fakeExec,
  openRoster,
  placesFor,
  readRoster,
  refusalOf,
  succeed,
  tempHome,
  write,
} from "./helpers.ts";

const CLAUDE = "/home/.local/bin/claude";
const harness = configFor({ home: "/home", env: { SESSIONS_CLAUDE: CLAUDE } }).harness;

describe("tmux", () => {
  const exec = fakeExec(({ command, args }) => {
    if (command === "tmux" && args[0] === "list-sessions") return "ps-a\nwts-b\nmine\nps-c\n";
    if (command === "tmux" && args[0] === "list-panes")
      return "/r/a\t10\tps-a\n/r/b\t11\twts-b\n/r/b\t12\tmine\n";
    if (command === "tmux" && args[0] === "display-message")
      return args[3] === "ps-a" ? "10\n" : "";
    if (command === "tmux" && args[0] === "has-session")
      return args[2] === "=ps-a" ? "" : undefined;
    if (command === "ps")
      return args[3] === "12" || args[3] === "10" ? `${CLAUDE} --remote-control x\n` : "-zsh\n";
    return undefined;
  });

  it("lists only the prefix's sessions", () => {
    expect(listSessions({ exec, prefix: "ps" })).toEqual(["ps-a", "ps-c"]);
    expect(listSessions({ exec, prefix: "wts" })).toEqual(["wts-b"]);
    expect(listSessions({ exec: fakeExec(), prefix: "ps" })).toEqual([]);
  });

  it("checks sessions exactly and liveness from argv", () => {
    expect(hasSession({ exec, name: "ps-a" })).toBe(true);
    expect(hasSession({ exec, name: "ps" })).toBe(false);
    expect(isLive({ exec, target: "ps-a", harness })).toBe(true);
    expect(isLive({ exec, target: "ps-c", harness })).toBe(false);
  });

  it("finds a claude pane in a directory under any session name, last pane included", () => {
    expect(panes(exec)).toHaveLength(3);
    expect(agentPaneAt({ exec, dir: "/r/b", harness })).toBe("mine");
    expect(agentPaneAt({ exec, dir: "/r/none", harness })).toBeUndefined();
  });
});

describe("a folder named through a symlink", () => {
  // The harness and tmux report the physical cwd; the folder arrives as the link.
  const real = join(realpathSync(tempHome()), "code", "api");
  mkdirSync(real, { recursive: true });
  const link = join(tempHome(), "code-link");
  symlinkSync(dirname(real), link);
  const viaLink = join(link, "api");

  it("still matches the registry's and tmux's physical cwd", () => {
    const registry = new Registry([{ pid: "1", account: "", cwd: real }]);
    expect(registry.inCwd({ dir: viaLink })).toHaveLength(1);
    const exec = fakeExec(({ command, args }) => {
      if (command === "tmux" && args[0] === "list-panes") return `${real}\t10\tscratch\n`;
      if (command === "ps") return `${CLAUDE} --remote-control x\n`;
      return undefined;
    });
    expect(agentPaneAt({ exec, dir: viaLink, harness })).toBe("scratch");
  });

  it("still finds the name recorded for it", () => {
    const dir = join(tempHome(), "sessions");
    write({
      file: join(dir, "1.json"),
      body: JSON.stringify({ cwd: real, tmux: "ps-api", name: "API" }),
    });
    expect(recordedName({ dirs: [dir], repoDir: viaLink, prefix: "ps" })).toBe("API");
  });
});

describe("roster", () => {
  it("upserts keeping a remembered account, forgets, and stays sorted by folder", () => {
    const file = join(tempHome(), "state", "roster.jsonl");
    openRoster(file).upsert({ dir: "/r/zeta", session: "ps-zeta", name: "Zeta" });
    openRoster(file).upsert({
      dir: "/r/alpha",
      session: "ps-alpha",
      name: "Alpha",
      account: "work",
    });
    openRoster(file).upsert({ dir: "/r/alpha", name: "Alpha renamed" });
    expect(readFileSync(file, "utf8")).toBe(
      '{"dir":"/r/alpha","session":"ps-alpha","name":"Alpha renamed","account":"work"}\n' +
        '{"dir":"/r/zeta","session":"ps-zeta","name":"Zeta"}\n'
    );
    openRoster(file).forgetPrimary({ dir: "/r/zeta", session: "ps-zeta" });
    expect(readRoster(file)).toEqual([
      { dir: "/r/alpha", session: "ps-alpha", name: "Alpha renamed", account: "work" },
    ]);
    // No temp files left behind; the names file keeps what the roster forgot.
    expect(readdirSync(dirname(file))).toEqual(["names.jsonl", "roster.jsonl"]);
    expect(readFileSync(join(dirname(file), "names.jsonl"), "utf8")).toBe(
      '{"dir":"/r/alpha","name":"Alpha renamed"}\n{"dir":"/r/zeta","name":"Zeta"}\n'
    );
  });

  it("keeps a field it does not know through a rewrite, and renames a session", () => {
    const file = write({
      file: join(tempHome(), "roster.jsonl"),
      body: '{"dir":"/r/a","session":"ps-a","later":{"extra":1}}\n',
    });
    openRoster(file).upsert({ dir: "/r/a", name: "A" });
    openRoster(file).rename({ from: "ps-a", to: "ps-code-a" });
    expect(readRoster(file)).toEqual([
      { dir: "/r/a", session: "ps-code-a", later: { extra: 1 }, name: "A" },
    ]);
  });

  it("keeps a repo for its worktrees apart from the primaries, until a primary start takes it over", () => {
    const file = join(tempHome(), "roster.jsonl");
    openRoster(file).keepForWorktrees("/r/wt");
    openRoster(file).upsert({ dir: "/r/a", session: "ps-a" });
    openRoster(file).keepForWorktrees("/r/a"); // a primary entry is left as it is
    expect(readRoster(file)).toEqual([{ dir: "/r/a", session: "ps-a" }]);
    expect(openRoster(file).dirs()).toEqual(["/r/a", "/r/wt"]);
    openRoster(file).upsert({ dir: "/r/wt", session: "ps-wt" });
    expect(readRoster(file)).toEqual([
      { dir: "/r/a", session: "ps-a" },
      { dir: "/r/wt", session: "ps-wt" },
    ]);
    openRoster(file).forgetIfOnlyWorktrees("/r/wt"); // a primary's now
    expect(openRoster(file).dirs()).toEqual(["/r/a", "/r/wt"]);
    openRoster(file).keepForWorktrees("/r/only");
    openRoster(file).forgetIfOnlyWorktrees("/r/only");
    expect(openRoster(file).dirs()).toEqual(["/r/a", "/r/wt"]);
  });

  it("refuses a line it cannot read rather than dropping it on the next write", () => {
    const file = write({
      file: join(tempHome(), "roster.jsonl"),
      body: '{"dir":"/r/a","session":"ps-a"}\nalpha\tAlpha\n',
    });
    expect(refusalOf(Roster.open(file))).toMatch(/roster\.jsonl:2 is not a roster line/);
  });

  it("names a folder from Claude's newest ps- record, then the roster, then the names it had, then its own", () => {
    const home = tempHome();
    const config = configFor({ home });
    const accounts = succeed(loadAccounts(config));
    const recordFile = ({ name, record }: { name: string; record: object }) =>
      write({ file: join(home, ".claude", "sessions", name), body: JSON.stringify(record) });
    recordFile({
      name: "1.json",
      record: { cwd: "/r/docs", tmux: "ps-docs", name: "Old", updatedAt: 1 },
    });
    recordFile({
      name: "2.json",
      record: { cwd: "/r/docs", tmux: "ps-docs", name: "Docs: General", updatedAt: 2 },
    });
    recordFile({
      name: "3.json",
      record: { cwd: "/r/docs", tmux: "wts-x", name: "Worktree", updatedAt: 3 },
    });
    recordFile({ name: "4.json", record: { cwd: "/r/docs", name: "Desktop pane", updatedAt: 4 } });
    write({ file: join(home, ".claude", "sessions", "5.json"), body: "{ half-written" });
    expect(
      recordedName({ dirs: [join(home, ".claude", "sessions")], repoDir: "/r/docs", prefix: "ps" })
    ).toBe("Docs: General");
    expect(rememberedName({ context: { ...placesFor(config), accounts }, dir: "/r/docs" })).toBe(
      "Docs: General"
    );
    openRoster(config.rosterFile).upsert({ dir: "/r/api", session: "ps-api", name: "API (CLI)" });
    expect(rememberedName({ context: { ...placesFor(config), accounts }, dir: "/r/api" })).toBe(
      "API (CLI)"
    );
    openRoster(config.rosterFile).forgetPrimary({ dir: "/r/api", session: "ps-api" });
    expect(rememberedName({ context: { ...placesFor(config), accounts }, dir: "/r/api" })).toBe(
      "API (CLI)"
    );
    expect(
      rememberedName({ context: { ...placesFor(config), accounts }, dir: "/r/api-gateway" })
    ).toBe("Api Gateway");
  });

  it("defaults a name to the folder's in title case, behind its root's label", () => {
    const home = tempHome();
    const config = configFor({ home });
    mkdirSync(join(home, "wikis", "team_notes"), { recursive: true });
    write({ file: config.rootsFile, body: `wikis\t${join(home, "wikis")}\tlabel=Wiki\n` });
    expect(titleCase("api-gateway")).toBe("Api Gateway");
    expect(titleCase("docs.v2")).toBe("Docs V2");
    expect(defaultName({ ...placesFor(config), dir: join(home, "wikis", "team_notes") })).toBe(
      "Wiki: Team Notes"
    );
    expect(defaultName({ ...placesFor(config), dir: join(home, "elsewhere", "web") })).toBe("Web");
    // Scoped apart from another `web`, the scope shows where Remote Control lists it.
    const web = join(home, "code", "acme", "web");
    expect(defaultName({ ...placesFor(config), dir: web, session: "ps-code-acme-web" })).toBe(
      "Code Acme: Web"
    );
    expect(defaultName({ ...placesFor(config), dir: web, session: "ps-web" })).toBe("Web");
    expect(defaultName({ ...placesFor(config), dir: web, session: "ps-shop" })).toBe("Web");
    expect(
      defaultName({
        ...placesFor(config),
        dir: join(home, "wikis", "team_notes"),
        session: "ps-wikis-team_notes",
      })
    ).toBe("Wiki: Team Notes");
  });

  it("syncs names from live sessions, never removing, never writing a nameless one, and follows a hand rename", () => {
    const home = tempHome();
    write({
      file: join(home, ".config", "sessions", "accounts"),
      body: "personal\t~/.claude\nwork\t/x/work\n",
    });
    const config = configFor({ home });
    const accounts = succeed(loadAccounts(config));
    const docs = join(home, "docs");
    mkdirSync(join(docs, ".git"), { recursive: true });
    openRoster(config.rosterFile).upsert({ dir: "/r/gone", session: "ps-gone", name: "Gone" });
    openRoster(config.rosterFile).upsert({
      dir: "/r/young",
      session: "ps-young",
      name: "Young name",
    });
    openRoster(config.rosterFile).upsert({ dir: "/r/web", session: "ps-web", name: "Web" });
    const at: Record<string, [string, string]> = {
      "ps-docs": ["10", docs],
      "ps-young": ["11", "/r/young"],
      "ps-mine": ["12", "/r/web"],
    };
    const exec = fakeExec(({ command, args }) => {
      if (command !== "tmux") return undefined;
      if (args[0] === "list-sessions") return "ps-docs\nps-young\nps-mine\n";
      if (args[0] === "display-message") {
        const tmuxSession = at[args[3]!];
        return tmuxSession && `${args[4] === "#{pane_pid}" ? tmuxSession[0] : tmuxSession[1]}\n`;
      }
      return undefined;
    });
    const registry = new Registry([
      { pid: "10", account: "work", name: "Docs (CLI)" },
      { pid: "12", account: "personal", name: "Web" },
    ]);
    rosterSync({ ...placesFor(config), exec, accounts, registry });
    expect(readRoster(config.rosterFile)).toEqual(
      [
        { dir: "/r/gone", session: "ps-gone", name: "Gone" },
        // ps-web was renamed ps-mine with tmux by hand: found again by the folder it runs in.
        { dir: "/r/web", session: "ps-mine", name: "Web", account: "personal" },
        { dir: "/r/young", session: "ps-young", name: "Young name" },
        { dir: docs, session: "ps-docs", name: "Docs (CLI)", account: "work" },
      ].sort((first, second) => first.dir.localeCompare(second.dir))
    );
  });
});

describe("what the roster reads and writes", () => {
  const rosterWith = (body: string) => write({ file: join(tempHome(), "roster.jsonl"), body });

  it("is in the order of the file after a write, as if it had been read again", () => {
    const file = rosterWith("");
    const roster = openRoster(file);
    for (const dir of ["/r/c", "/r/a", "/r/b"])
      roster.upsert({ dir, session: `ps-${dir.at(-1)}`, name: dir });
    expect(roster.dirs()).toEqual(["/r/a", "/r/b", "/r/c"]);
    expect(roster.primaries()).toEqual(readRoster(file));
  });

  it("keeps what another run wrote since it was read", () => {
    const file = rosterWith('{"dir":"/r/a","session":"ps-a"}\n');
    const first = openRoster(file);
    openRoster(file).upsert({ dir: "/r/b", session: "ps-b" });
    first.upsert({ dir: "/r/c", session: "ps-c" });
    expect(openRoster(file).dirs()).toEqual(["/r/a", "/r/b", "/r/c"]);
  });

  describe("decides from what another run wrote since it was read", () => {
    const [dir, session] = ["/r/a", "ps-a"];
    const openedBefore = ({
      body = "",
      change,
    }: {
      body?: string;
      change: (other: Roster) => void;
    }) => {
      const file = rosterWith(body);
      const roster = openRoster(file);
      change(openRoster(file));
      return { file, roster };
    };
    const started = (other: Roster) => other.upsert({ dir, session });
    const stopped = (other: Roster) => void other.forgetPrimary({ dir, session });

    it("keeping a repo for its worktrees leaves a primary started meanwhile", () => {
      const { file, roster } = openedBefore({ change: started });
      roster.keepForWorktrees(dir);
      expect(readRoster(file)).toEqual([{ dir, session }]);
    });

    it("keeping a repo for its worktrees puts back a line dropped meanwhile", () => {
      const { file, roster } = openedBefore({
        body: '{"dir":"/r/a","primary":false}\n',
        change: (other) => other.forgetIfOnlyWorktrees(dir),
      });
      roster.keepForWorktrees(dir);
      expect(openRoster(file).dirs()).toEqual([dir]);
    });

    it("forgetting a repo's last worktree leaves a primary started meanwhile", () => {
      const { file, roster } = openedBefore({
        body: '{"dir":"/r/a","primary":false}\n',
        change: started,
      });
      roster.forgetIfOnlyWorktrees(dir);
      expect(readRoster(file)).toEqual([{ dir, session }]);
    });

    it("forgetting a primary finds one started meanwhile", () => {
      const { file, roster } = openedBefore({ change: started });
      expect(roster.forgetPrimary({ dir, session })).toBe(dir);
      expect(readRoster(file)).toEqual([]);
    });

    it("setting an account leaves a primary stopped meanwhile forgotten", () => {
      const { file, roster } = openedBefore({
        body: '{"dir":"/r/a","session":"ps-a"}\n',
        change: stopped,
      });
      roster.setAccount({ dir, account: "work" });
      expect(readRoster(file)).toEqual([]);
    });
  });

  it.each(['{"dir":"/r/a","session":5}', '{"dir":"/r/a","session":"ps-a","name":{}}', "[]", "{}"])(
    "refuses %s, whose fields the rest of the code could not trust",
    (line) => {
      expect(refusalOf(Roster.open(rosterWith(`${line}\n`)))).toMatch(/:1 is not a roster line/);
    }
  );
});
