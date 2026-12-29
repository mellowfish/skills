import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jsonl, write } from "./helpers.ts";
import { makeMachine } from "./machine.ts";

const WATCH = 240_000;

/** Two primaries and a worktree, live, on a machine whose bulk passes watch what they launch. */
function setup() {
  const machine = makeMachine({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
  machine.config.watchMs = WATCH;
  const alpha = machine.repo({ name: "alpha" });
  const beta = machine.repo({ name: "beta" });
  const worktree = machine.worktree({ repoName: "alpha", label: "wa" });
  machine.live({ name: "ps-alpha", dir: alpha });
  machine.live({ name: "ps-beta", dir: beta });
  machine.live({ name: "wts-wa", dir: worktree });
  const start = machine.clock.now.getTime();
  const elapsed = () => machine.clock.now.getTime() - start;

  const transcript = (pid: string) =>
    join(machine.home, ".claude", "projects", "p", `${pid}.jsonl`);
  const event = ({
    session,
    content,
    subtype,
  }: {
    session: string;
    content: string;
    subtype: string;
  }) =>
    appendFileSync(
      transcript(machine.tmux.get(session)!.pid),
      jsonl({ type: "system", subtype, content, timestamp: machine.clock.now.toISOString() })
    );
  /** Register and connect every launched session that is not yet, as claude does. */
  const connect = () => {
    for (const [name, tmuxSession] of machine.tmux) {
      if (machine.agents.some((agent) => String(agent.pid) === tmuxSession.pid)) continue;
      machine.agents.push({
        pid: Number(tmuxSession.pid),
        cwd: tmuxSession.dir,
        name,
        status: "idle",
        sessionId: tmuxSession.pid,
        startedAt: machine.clock.now.getTime(),
      });
      write({ file: transcript(tmuxSession.pid), body: "" });
      event({ session: name, content: "/remote-control is active · x", subtype: "bridge_status" });
    }
  };
  const archive = (session: string) =>
    event({
      session,
      content: "Remote Control disconnected — archived (code 4090)",
      subtype: "informational",
    });
  const agent = (session: string) =>
    machine.agents.find((agent) => String(agent.pid) === machine.tmux.get(session)!.pid) as Record<
      string,
      unknown
    >;

  const watcher = () =>
    [...machine.tmux.keys()].find((name) => name.startsWith("sessions-watcher-"));
  /** Run the newest watcher to its end; `during` is called after each wait, with how many came before. */
  const runWatcher = async (during: (poll: number) => void = () => {}) => {
    const name = watcher()!;
    const argv = machine.tmux.get(name)!.argv;
    let polls = 0;
    const code = await machine.sessions({
      argv: argv.slice(argv.indexOf(machine.config.launcher) + 1),
      deps: {
        sleep: (milliseconds) => {
          machine.clock.now = new Date(machine.clock.now.getTime() + milliseconds);
          connect();
          during(polls++);
        },
      },
    });
    machine.tmux.delete(name);
    return code;
  };
  /** A bulk verb, then its watcher; the verb's own output is kept in `said`. */
  const go = async ({ argv, during }: { argv: string[]; during?: (poll: number) => void }) => {
    expect(await machine.sessions({ argv })).toBe(0);
    const said = machine.io.stdout;
    expect(elapsed()).toBe(0);
    const code = await runWatcher(during);
    await machine.sessions({ argv: ["list"] });
    return { said, code, list: machine.io.stdout };
  };
  const launches = () => machine.launches().filter((call) => /^(ps|wts)-/.test(call.args[3]!));
  const launchesOf = (session: string) => launches().filter((call) => call.args[3] === session);
  const notes = () => machine.calls({ command: "osascript" }).map((call) => call.args.at(-2));
  return { machine, go, runWatcher, watcher, archive, agent, elapsed, launches, launchesOf, notes };
}

describe("a bulk restart or resume has what it launched watched", () => {
  it("returns at once, and the watcher ends quietly when every session stays connected", async () => {
    const { go, elapsed, launches, notes } = setup();
    const pass = await go({ argv: ["restart", "--all"] });
    expect(pass.said).toMatch(
      /3 of 3 restarted\n=> watching for late archives in the background for 4 min/
    );
    expect(pass.code).toBe(0);
    expect(launches()).toHaveLength(3);
    expect(elapsed()).toBe(WATCH);
    expect(pass.list).toMatch(
      /=> last watch for late archives, ended \d\d:\d\d: 3 of 3 connected\n$/
    );
    expect(notes()).toEqual([]);
  });

  it("relaunches an archived session with the same command, watches it a full window more, and notifies", async () => {
    const { go, archive, elapsed, launches, launchesOf, notes } = setup();
    // The tenth look, 150 seconds in.
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => poll === 9 && archive("ps-beta"),
    });
    const [first, second] = launchesOf("ps-beta");
    expect(second!.args).toEqual(first!.args);
    expect(launches()).toHaveLength(4);
    expect(elapsed()).toBe(150_000 + WATCH);
    expect(pass.list).toContain("3 of 3 connected; relaunched ps-beta\n");
    expect(notes()).toEqual(["3 of 3 connected; relaunched ps-beta"]);
  });

  it("relaunches a worktree session the same way", async () => {
    const { go, archive, launchesOf } = setup();
    await go({ argv: ["restart", "--all"], during: (poll) => poll === 0 && archive("wts-wa") });
    expect(launchesOf("wts-wa")).toHaveLength(2);
  });

  it("relaunches once only, then reports the session", async () => {
    const { go, archive, launchesOf, notes } = setup();
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => (poll === 0 || poll === 3) && archive("ps-beta"),
    });
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(pass.code).toBe(1);
    expect(pass.list).toContain("2 of 3 connected; relaunched ps-beta\n");
    expect(pass.list).toContain("     ps-beta: archived when it ended\n");
    expect(notes()).toHaveLength(1);
  });

  it("leaves an archived session alone while it is busy, and relaunches it once it is not", async () => {
    const { go, archive, agent, launchesOf } = setup();
    let whileBusy = 0;
    await go({
      argv: ["restart", "--all"],
      during: (poll) => {
        if (poll === 0) {
          archive("ps-beta");
          agent("ps-beta").status = "busy";
        }
        if (poll === 4) {
          whileBusy = launchesOf("ps-beta").length;
          agent("ps-beta").status = "idle";
        }
      },
    });
    expect(whileBusy).toBe(1);
    expect(launchesOf("ps-beta")).toHaveLength(2);
  });

  it("does not relaunch an archived session it cannot kill, and says why it gave up", async () => {
    const { machine, go, archive, launchesOf } = setup();
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => {
        if (poll > 0) return;
        archive("ps-beta");
        machine.fail.killFor.add("ps-beta");
      },
    });
    expect(launchesOf("ps-beta")).toHaveLength(1);
    expect(pass.code).toBe(1);
    expect(pass.list).toContain("tmux kill-session failed for 'ps-beta': server is busy");
  });

  it("does not count a session stopped or reaped meanwhile", async () => {
    const { machine, go, launches, notes } = setup();
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => poll === 2 && machine.tmux.delete("wts-wa"),
    });
    expect(launches()).toHaveLength(3);
    expect(pass.list).toContain(": 2 of 2 connected\n");
    expect(notes()).toEqual([]);
  });

  it("reports a relaunch that fails, with its retry, and goes on watching the rest", async () => {
    const { machine, go, archive, notes } = setup();
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => {
        if (poll !== 0) return;
        archive("ps-beta");
        machine.fail.newSessionFor.add("ps-beta");
      },
    });
    expect(pass.list).toContain("2 of 2 connected; lost ps-beta\n");
    expect(pass.list).toContain("     ps-beta: duplicate session — sessions resume --dir beta\n");
    expect(notes()).toHaveLength(1);
  });

  it("reports a relaunch that exits at once as lost, not relaunched", async () => {
    const { machine, go, archive } = setup();
    const pass = await go({
      argv: ["restart", "--all"],
      during: (poll) => {
        if (poll !== 0) return;
        archive("ps-beta");
        machine.fail.diesFor.add("ps-beta");
      },
    });
    expect(pass.list).toContain("2 of 2 connected; lost ps-beta\n");
    expect(pass.list).toContain("     ps-beta: it exited at once — sessions resume --dir beta\n");
  });

  it("covers resume --all, for the sessions it launched and no others", async () => {
    const { machine, go, archive, launches, launchesOf } = setup();
    machine.tmux.delete("ps-beta");
    const pass = await go({
      argv: ["resume", "--all"],
      during: (poll) => poll === 0 && archive("ps-beta"),
    });
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(launches()).toHaveLength(2);
    expect(pass.list).toContain("1 of 1 connected; relaunched ps-beta\n");
  });

  it("starts no watcher for a named restart, a dry run, or a pass that launched nothing", async () => {
    const { machine, watcher } = setup();
    await machine.sessions({ argv: ["restart", "--all", "-n"] });
    await machine.sessions({ argv: ["resume", "--all"] });
    await machine.sessions({ argv: ["restart", "--dir", "alpha"] });
    expect(watcher()).toBeUndefined();
    expect(machine.io.stdout).not.toContain("watching");
  });
});

describe("the watch file", () => {
  it("lets a second pass take over: the first watcher acts on nothing, the second watches both", async () => {
    const { machine, runWatcher, watcher, archive, launchesOf } = setup();
    await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree"] });
    const first = watcher()!;
    const old = machine.tmux.get(first)!;
    let second = "";
    await runWatcher((poll) => {
      if (poll !== 0) return;
      machine.tmux.delete(first);
      void machine.sessions({ argv: ["restart", "--all", "--kind", "primary"] });
      second = watcher()!;
      archive("wts-wa");
    });
    expect(launchesOf("wts-wa")).toHaveLength(1);
    expect(second).not.toBe(first);
    expect(old.argv.at(-1)).toBe(first);
    await runWatcher();
    expect(launchesOf("wts-wa")).toHaveLength(2);
    await machine.sessions({ argv: ["list"] });
    expect(machine.io.stdout).toContain("3 of 3 connected; relaunched wts-wa\n");
  });

  it("shows a watch in progress, one that died, and drops it after a day", async () => {
    const { machine } = setup();
    const list = async (min: number) => {
      machine.clock.now = new Date(machine.clock.now.getTime() + min * 60_000);
      await machine.sessions({ argv: ["list"] });
      return machine.io.stdout;
    };
    await machine.sessions({ argv: ["restart", "--all"] });
    expect(await list(1)).toContain("=> watching 3 sessions for late archives, about 3 min left\n");
    expect(await list(10)).toContain("it stopped without finishing\n");
    expect(await list(25 * 60)).not.toContain("late archives");
  });

  it("does not fail the pass when the watcher cannot start", async () => {
    const { machine } = setup();
    machine.fail.newSessionFor.add(`sessions-watcher-${machine.clock.now.getTime()}`);
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(0);
    expect(machine.io.stdout).toContain("=> no watch for late archives: duplicate session");
  });
});

/* eslint-disable id-denylist -- the keys as version 1 saved them */
describe("a watch file saved by another version", () => {
  /** Version 1, which had no `version` and said `sess`. */
  const savedV1 = ({ start, name }: { start: number; name: string }) => ({
    watcher: "sessions-watcher-1",
    startedAt: start,
    until: start + WATCH,
    launches: [
      {
        sess: name,
        retry: "sessions resume --dir beta",
        dir: "/code/beta",
        argv: ["claude", "--continue"],
      },
    ],
    relaunched: ["ps-alpha"],
    lost: [],
  });
  const FINISHED = {
    launches: [],
    lost: [{ sess: "ps-gamma", why: "it exited at once", retry: "sessions resume --dir gamma" }],
  };
  const withSaved = (change: object = {}) => {
    const scenario = setup();
    const { machine } = scenario;
    const start = machine.clock.now.getTime();
    const save = (saved: object) =>
      write({ file: machine.config.watchFile, body: `${JSON.stringify(saved)}\n` });
    save({ ...savedV1({ start, name: "ps-beta" }), ...change });
    const saved = () => JSON.parse(readFileSync(machine.config.watchFile, "utf8"));
    const list = async () => {
      await machine.sessions({ argv: ["list"] });
      return machine.io.stdout;
    };
    return { ...scenario, start, save, saved, list };
  };

  it("shows a version 1 watch in progress", async () => {
    const { list } = withSaved();
    expect(await list()).toContain(
      "=> watching 1 sessions for late archives, about 4 min left; relaunched ps-alpha\n"
    );
  });

  it("shows a version 1 watch that finished", async () => {
    const at = setup().machine.clock.now.getTime();
    const { list } = withSaved({
      ...FINISHED,
      done: { at, connected: 1, total: 2, not: [{ sess: "ps-beta", remote: "archived" }] },
    });
    const said = await list();
    expect(said).toContain("1 of 2 connected; relaunched ps-alpha; lost ps-gamma\n");
    expect(said).toContain("     ps-gamma: it exited at once — sessions resume --dir gamma\n");
    expect(said).toContain("     ps-beta: archived when it ended\n");
  });

  it("takes over the sessions of a version 1 watch, and saves version 2", async () => {
    const { machine, saved } = withSaved();
    await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree"] });
    expect(saved()).toMatchObject({
      version: 2,
      watcher: expect.stringMatching(/^sessions-watcher-/),
      launches: [{ session: "wts-wa" }, { session: "ps-beta", dir: "/code/beta" }],
    });
    expect(JSON.stringify(saved())).not.toContain('"sess"');
  });

  it("counts a newer version, and a file that is no watch, as no watch", async () => {
    const { machine, start, save, saved, list } = withSaved();
    const newer = { ...savedV1({ start, name: "ps-beta" }), version: 3 };
    for (const other of [newer, { ...newer, version: 2 }, { watcher: "x" }, []]) {
      save(other);
      expect(await list()).not.toContain("late archives");
    }
    save(newer);
    await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree"] });
    expect(saved().launches).toHaveLength(1);
  });

  it("ends a watcher whose file a newer version has taken over", async () => {
    const { machine, runWatcher, archive, launchesOf, save, saved } = withSaved();
    await machine.sessions({ argv: ["restart", "--all"] });
    const newer = { version: 3, watcher: "sessions-watcher-9" };
    const code = await runWatcher((poll) => {
      if (poll !== 0) return;
      save(newer);
      archive("ps-beta");
    });
    expect(code).toBe(0);
    expect(launchesOf("ps-beta")).toHaveLength(1);
    expect(saved()).toEqual(newer);
  });
});
