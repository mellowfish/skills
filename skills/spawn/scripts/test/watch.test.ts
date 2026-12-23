import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jsonl, write } from "./helpers.ts";
import { machine } from "./machine.ts";

const WATCH = 240_000;

/** Two primaries and a worktree, live, on a machine whose bulk passes watch what they launch. */
function setup() {
  const m = machine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
  m.cfg.watchMs = WATCH;
  const alpha = m.repo("alpha");
  const beta = m.repo("beta");
  const wt = m.worktree("alpha", "wa");
  m.live("ps-alpha", alpha);
  m.live("ps-beta", beta);
  m.live("wts-wa", wt);
  const start = m.clock.now.getTime();
  const elapsed = () => m.clock.now.getTime() - start;

  const transcript = (pid: string) => path.join(m.home, ".claude", "projects", "p", `${pid}.jsonl`);
  const event = (sess: string, content: string, subtype: string) =>
    fs.appendFileSync(
      transcript(m.tmux.get(sess)!.pid),
      jsonl({ type: "system", subtype, content, timestamp: m.clock.now.toISOString() })
    );
  /** Register and connect every launched session that is not yet, as claude does. */
  const connect = () => {
    for (const [name, s] of m.tmux) {
      if (m.agents.some((a) => String(a.pid) === s.pid)) continue;
      m.agents.push({
        pid: Number(s.pid),
        cwd: s.dir,
        name,
        status: "idle",
        sessionId: s.pid,
        startedAt: m.clock.now.getTime(),
      });
      write(transcript(s.pid), "");
      event(name, "/remote-control is active · x", "bridge_status");
    }
  };
  const archive = (sess: string) =>
    event(sess, "Remote Control disconnected — archived (code 4090)", "informational");
  const agent = (sess: string) =>
    m.agents.find((a) => String(a.pid) === m.tmux.get(sess)!.pid) as Record<string, unknown>;

  const watcher = () => [...m.tmux.keys()].find((n) => n.startsWith("sessions-watcher-"));
  /** Run the newest watcher to its end; `during` is called after each wait, with how many came before. */
  const runWatcher = async (during: (n: number) => void = () => {}) => {
    const name = watcher()!;
    const argv = m.tmux.get(name)!.argv;
    let n = 0;
    const code = await m.sessions(argv.slice(argv.indexOf(m.cfg.launcher) + 1), undefined, {
      sleep: (ms) => {
        m.clock.now = new Date(m.clock.now.getTime() + ms);
        connect();
        during(n++);
      },
    });
    m.tmux.delete(name);
    return code;
  };
  /** A bulk verb, then its watcher; the verb's own output is kept in `said`. */
  const go = async (argv: string[], during?: (n: number) => void) => {
    expect(await m.sessions(argv)).toBe(0);
    const said = m.io.stdout;
    expect(elapsed()).toBe(0);
    const code = await runWatcher(during);
    await m.sessions(["list"]);
    return { said, code, list: m.io.stdout };
  };
  const launches = () => m.launches().filter((c) => /^(ps|wts)-/.test(c.args[3]!));
  const launchesOf = (sess: string) => launches().filter((c) => c.args[3] === sess);
  const notes = () => m.calls("osascript").map((c) => c.args.at(-2));
  return { m, go, runWatcher, watcher, archive, agent, elapsed, launches, launchesOf, notes };
}

describe("a bulk restart or resume has what it launched watched", () => {
  it("returns at once, and the watcher ends quietly when every session stays connected", async () => {
    const { go, elapsed, launches, notes } = setup();
    const r = await go(["restart", "--all"]);
    expect(r.said).toMatch(
      /3 of 3 restarted\n=> watching for late archives in the background for 4 min/
    );
    expect(r.code).toBe(0);
    expect(launches()).toHaveLength(3);
    expect(elapsed()).toBe(WATCH);
    expect(r.list).toMatch(/=> last watch for late archives, ended \d\d:\d\d: 3 of 3 connected\n$/);
    expect(notes()).toEqual([]);
  });

  it("relaunches an archived session with the same command, watches it a full window more, and notifies", async () => {
    const { go, archive, elapsed, launches, launchesOf, notes } = setup();
    // The tenth look, 150 seconds in.
    const r = await go(["restart", "--all"], (n) => n === 9 && archive("ps-beta"));
    const [first, second] = launchesOf("ps-beta");
    expect(second!.args).toEqual(first!.args);
    expect(launches()).toHaveLength(4);
    expect(elapsed()).toBe(150_000 + WATCH);
    expect(r.list).toContain("3 of 3 connected; relaunched ps-beta\n");
    expect(notes()).toEqual(["3 of 3 connected; relaunched ps-beta"]);
  });

  it("relaunches a worktree session the same way", async () => {
    const { go, archive, launchesOf } = setup();
    await go(["restart", "--all"], (n) => n === 0 && archive("wts-wa"));
    expect(launchesOf("wts-wa")).toHaveLength(2);
  });

  it("relaunches once only, then reports the session", async () => {
    const { go, archive, launchesOf, notes } = setup();
    const r = await go(["restart", "--all"], (n) => (n === 0 || n === 3) && archive("ps-beta"));
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(r.code).toBe(1);
    expect(r.list).toContain("2 of 3 connected; relaunched ps-beta\n");
    expect(r.list).toContain("     ps-beta: archived when it ended\n");
    expect(notes()).toHaveLength(1);
  });

  it("leaves an archived session alone while it is busy, and relaunches it once it is not", async () => {
    const { go, archive, agent, launchesOf } = setup();
    let whileBusy = 0;
    await go(["restart", "--all"], (n) => {
      if (n === 0) {
        archive("ps-beta");
        agent("ps-beta").status = "busy";
      }
      if (n === 4) {
        whileBusy = launchesOf("ps-beta").length;
        agent("ps-beta").status = "idle";
      }
    });
    expect(whileBusy).toBe(1);
    expect(launchesOf("ps-beta")).toHaveLength(2);
  });

  it("does not count a session stopped or reaped meanwhile", async () => {
    const { m, go, launches, notes } = setup();
    const r = await go(["restart", "--all"], (n) => n === 2 && m.tmux.delete("wts-wa"));
    expect(launches()).toHaveLength(3);
    expect(r.list).toContain(": 2 of 2 connected\n");
    expect(notes()).toEqual([]);
  });

  it("reports a relaunch that fails, with its retry, and goes on watching the rest", async () => {
    const { m, go, archive, notes } = setup();
    const r = await go(["restart", "--all"], (n) => {
      if (n !== 0) return;
      archive("ps-beta");
      m.fail.newSessionFor.add("ps-beta");
    });
    expect(r.list).toContain("2 of 2 connected; lost ps-beta\n");
    expect(r.list).toContain("     ps-beta: duplicate session — sessions resume --dir beta\n");
    expect(notes()).toHaveLength(1);
  });

  it("reports a relaunch that exits at once as lost, not relaunched", async () => {
    const { m, go, archive } = setup();
    const r = await go(["restart", "--all"], (n) => {
      if (n !== 0) return;
      archive("ps-beta");
      m.fail.diesFor.add("ps-beta");
    });
    expect(r.list).toContain("2 of 2 connected; lost ps-beta\n");
    expect(r.list).toContain("     ps-beta: it exited at once — sessions resume --dir beta\n");
  });

  it("covers resume --all, for the sessions it launched and no others", async () => {
    const { m, go, archive, launches, launchesOf } = setup();
    m.tmux.delete("ps-beta");
    const r = await go(["resume", "--all"], (n) => n === 0 && archive("ps-beta"));
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(launches()).toHaveLength(2);
    expect(r.list).toContain("1 of 1 connected; relaunched ps-beta\n");
  });

  it("starts no watcher for a named restart, a dry run, or a pass that launched nothing", async () => {
    const { m, watcher } = setup();
    await m.sessions(["restart", "--all", "-n"]);
    await m.sessions(["resume", "--all"]);
    await m.sessions(["restart", "--dir", "alpha"]);
    expect(watcher()).toBeUndefined();
    expect(m.io.stdout).not.toContain("watching");
  });
});

describe("the watch file", () => {
  it("lets a second pass take over: the first watcher acts on nothing, the second watches both", async () => {
    const { m, runWatcher, watcher, archive, launchesOf } = setup();
    await m.sessions(["restart", "--all", "--kind", "worktree"]);
    const first = watcher()!;
    const old = m.tmux.get(first)!;
    let second = "";
    await runWatcher((n) => {
      if (n !== 0) return;
      m.tmux.delete(first);
      void m.sessions(["restart", "--all", "--kind", "primary"]);
      second = watcher()!;
      archive("wts-wa");
    });
    expect(launchesOf("wts-wa")).toHaveLength(1);
    expect(second).not.toBe(first);
    expect(old.argv.at(-1)).toBe(first);
    await runWatcher();
    expect(launchesOf("wts-wa")).toHaveLength(2);
    await m.sessions(["list"]);
    expect(m.io.stdout).toContain("3 of 3 connected; relaunched wts-wa\n");
  });

  it("shows a watch in progress, one that died, and drops it after a day", async () => {
    const { m } = setup();
    const list = async (min: number) => {
      m.clock.now = new Date(m.clock.now.getTime() + min * 60_000);
      await m.sessions(["list"]);
      return m.io.stdout;
    };
    await m.sessions(["restart", "--all"]);
    expect(await list(1)).toContain("=> watching 3 sessions for late archives, about 3 min left\n");
    expect(await list(10)).toContain("it stopped without finishing\n");
    expect(await list(25 * 60)).not.toContain("late archives");
  });

  it("does not fail the pass when the watcher cannot start", async () => {
    const { m } = setup();
    m.fail.newSessionFor.add(`sessions-watcher-${m.clock.now.getTime()}`);
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    expect(m.io.stdout).toContain("=> no watch for late archives: duplicate session");
  });
});
