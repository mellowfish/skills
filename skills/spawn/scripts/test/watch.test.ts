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

  /** Run a verb; `during` is called after each of the watch's waits, with how many came before. */
  const go = (argv: string[], during: (n: number) => void = () => {}) => {
    let n = 0;
    return m.sessions(argv, undefined, {
      sleep: (ms) => {
        m.clock.now = new Date(m.clock.now.getTime() + ms);
        connect();
        during(n++);
      },
    });
  };
  const launchesOf = (sess: string) => m.launches().filter((c) => c.args[3] === sess);
  return { m, go, archive, agent, elapsed, launchesOf };
}

describe("a bulk restart or resume watches what it launched", () => {
  it("ends after one window, relaunching nothing, when every session stays connected", async () => {
    const { m, go, elapsed } = setup();
    expect(await go(["restart", "--all"])).toBe(0);
    expect(m.launches()).toHaveLength(3);
    expect(elapsed()).toBe(WATCH);
    expect(m.io.stdout).toMatch(/3 of 3 restarted\n=> watching .*\n=> 3 of 3 connected at the end/);
  });

  it("relaunches an archived session with the same command, and watches it a full window more", async () => {
    const { m, go, archive, elapsed, launchesOf } = setup();
    // The tenth look, 150 seconds in.
    expect(await go(["restart", "--all"], (n) => n === 9 && archive("ps-beta"))).toBe(0);
    const [first, second] = launchesOf("ps-beta");
    expect(second!.args).toEqual(first!.args);
    expect(m.launches()).toHaveLength(4);
    expect(elapsed()).toBe(150_000 + WATCH);
    expect(m.io.stdout).toContain("=> relaunched ps-beta (archived after its launch)\n");
    expect(m.io.stdout).toContain("=> 3 of 3 connected at the end of the watch\n");
  });

  it("relaunches a worktree session the same way", async () => {
    const { go, archive, launchesOf } = setup();
    expect(await go(["restart", "--all"], (n) => n === 0 && archive("wts-wa"))).toBe(0);
    expect(launchesOf("wts-wa")).toHaveLength(2);
  });

  it("relaunches once only, then reports the session and exits 1", async () => {
    const { m, go, archive, launchesOf } = setup();
    expect(await go(["restart", "--all"], (n) => (n === 0 || n === 3) && archive("ps-beta"))).toBe(
      1
    );
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(m.io.stdout).toContain("=> 2 of 3 connected at the end of the watch\n");
    expect(m.io.stdout).toContain("     ps-beta: archived\n");
  });

  it("leaves an archived session alone while it is busy, and relaunches it once it is not", async () => {
    const { go, archive, agent, launchesOf } = setup();
    let whileBusy = 0;
    expect(
      await go(["restart", "--all"], (n) => {
        if (n === 0) {
          archive("ps-beta");
          agent("ps-beta").status = "busy";
        }
        if (n === 4) {
          whileBusy = launchesOf("ps-beta").length;
          agent("ps-beta").status = "idle";
        }
      })
    ).toBe(0);
    expect(whileBusy).toBe(1);
    expect(launchesOf("ps-beta")).toHaveLength(2);
  });

  it("does not count a session stopped or reaped meanwhile", async () => {
    const { m, go } = setup();
    expect(await go(["restart", "--all"], (n) => n === 2 && m.tmux.delete("wts-wa"))).toBe(0);
    expect(m.launches()).toHaveLength(3);
    expect(m.io.stdout).toContain("=> 2 of 2 connected at the end of the watch\n");
  });

  it("reports a relaunch that fails, with its retry, and goes on watching the rest", async () => {
    const { m, go, archive } = setup();
    expect(
      await go(["restart", "--all"], (n) => {
        if (n !== 0) return;
        archive("ps-beta");
        m.fail.newSessionFor.add("ps-beta");
      })
    ).toBe(1);
    expect(m.io.stdout).toContain(
      "FAILED ps-beta — killed, but it did not come back up: duplicate session\n     retry: sessions resume --dir beta\n"
    );
    expect(m.io.stdout).toContain("=> 2 of 2 connected at the end of the watch\n");
  });

  it("covers resume --all, for the sessions it launched and no others", async () => {
    const { m, go, archive, launchesOf } = setup();
    m.tmux.delete("ps-beta");
    expect(await go(["resume", "--all"], (n) => n === 0 && archive("ps-beta"))).toBe(0);
    expect(launchesOf("ps-beta")).toHaveLength(2);
    expect(m.launches()).toHaveLength(2);
    expect(m.io.stdout).toContain("=> 1 of 1 connected at the end of the watch\n");
  });

  it("does not watch a named restart, a dry run, or a pass that launched nothing", async () => {
    const { m, go, elapsed } = setup();
    await go(["restart", "--all", "-n"]);
    await go(["resume", "--all"]);
    await go(["restart", "--dir", "alpha"]);
    expect(elapsed()).toBe(0);
    expect(m.io.stdout).not.toContain("watching");
  });
});
