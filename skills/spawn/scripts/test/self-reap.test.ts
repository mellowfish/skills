import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../lib/cli.ts";
import { LIMIT_MS } from "../lib/self-reap.ts";
import { jsonl, write } from "./helpers.ts";
import { type Machine, machine } from "./machine.ts";

const REAPER = "sessions-reaper-wts-x";
const TURN_OVER = [
  { type: "assistant", message: { stop_reason: "end_turn", content: [] } },
  { type: "system", subtype: "turn_duration" },
];
const TOOL_USE = {
  type: "assistant",
  message: {
    stop_reason: "tool_use",
    content: [{ type: "tool_use", name: "Bash", input: { command: "sessions reap --self" } }],
  },
};
const ENQUEUED = { type: "queue-operation", operation: "enqueue", content: "one more thing" };

/** A repo `api` whose worktree `x` has a live session mid-turn, busy and with a transcript. */
function setup(w: Parameters<Machine["worktree"]>[2] = {}, name = "wts-x") {
  const m = machine();
  const repo = m.repo("api");
  const wt = m.worktree("api", "x", { locked: "worktree-session: x", branch: "x", ...w });
  const pid = m.live(name, wt, { status: "busy", sessionId: "s1" });
  const transcript = write(
    path.join(m.home, ".claude", "projects", "p", "s1.jsonl"),
    jsonl({ type: "user", message: { content: "we are done here" } }, TOOL_USE)
  );
  // The command runs a couple of processes below the session's own.
  m.parents.set("7002", "7001");
  m.parents.set("7001", pid);
  const say = (...recs: object[]) => fs.appendFileSync(transcript, jsonl(...recs));
  const log = () =>
    fs.existsSync(m.cfg.selfReapLog) ? fs.readFileSync(m.cfg.selfReapLog, "utf8") : "";
  const tick = (ms: number) => (m.clock.now = new Date(m.clock.now.getTime() + ms));

  /**
   * `reap --self` with the reaper it starts run to its end inside the command's first wait. `during`
   * is called on each of the reaper's waits, with how many came before it.
   */
  const reap = (flags: string[] = [], during: (n: number) => void = () => {}) => {
    let started = false;
    return m.sessions(["reap", "--self", ...flags], undefined, {
      pid: "7002",
      sleep: (ms) => {
        tick(ms);
        if (started) return;
        started = true;
        const argv = m.tmux.get(REAPER)!.argv;
        let n = 0;
        void run(argv.slice(argv.indexOf(m.cfg.launcher) + 1), m.io, {
          exec: m.exec,
          cfg: m.cfg,
          now: () => m.clock.now,
          sleep: (t) => {
            tick(t);
            during(n++);
          },
        });
        m.tmux.delete(REAPER);
      },
    });
  };
  const untouched = () => {
    expect(m.kills()).toEqual([]);
    expect(m.gitWrites().filter((g) => !g.startsWith("fetch"))).toEqual([]);
    expect(m.tmux.has(name)).toBe(true);
    expect(fs.existsSync(path.join(wt, ".git"))).toBe(true);
  };
  return { m, repo, wt, pid, r: m.repos.get(repo)!, say, log, reap, untouched };
}

const endTurn = (s: ReturnType<typeof setup>) => (n: number) => {
  if (n === 0) s.say(...TURN_OVER);
};

describe("reap --self", () => {
  it("reaps its own session, worktree and merged branch once the turn ends, though it reads busy", async () => {
    const s = setup();
    s.r.merged.add("x");
    expect(await s.reap([], endTurn(s))).toBe(0);
    expect(s.m.kills().map((c) => c.args.at(-1))).toEqual(["=wts-x"]);
    expect(s.r.wts).toEqual([]);
    expect(s.r.branches.has("x")).toBe(false);
    expect(s.log()).toBe("");
    expect(s.m.io.stdout).not.toContain("NOT REAPED");
    expect(fs.readdirSync(s.m.cfg.selfReapDir)).toEqual([]);
  });

  it("reaps when the turn was already over before the command got going", async () => {
    const s = setup();
    s.r.merged.add("x");
    s.say(...TURN_OVER);
    expect(await s.reap()).toBe(0);
    expect(s.r.wts).toEqual([]);
    expect(s.log()).toBe("");
  });

  it("is cancelled by a message sent before the command got going", async () => {
    const s = setup();
    s.r.merged.add("x");
    s.say(...TURN_OVER, ENQUEUED, { type: "user", message: { content: "wait" } }, ...TURN_OVER);
    expect(await s.reap()).toBe(1);
    expect(s.m.io.stdout).toContain("cancelled: a new turn");
    s.untouched();
  });

  it("starts the reaper outside the worktree, with the PATH the checks used", async () => {
    const s = setup();
    s.r.merged.add("x");
    s.m.cfg.env.PATH = "/opt/tools/bin";
    await s.reap([], endTurn(s));
    const args = s.m.launches()[0]!.args;
    expect(args.slice(0, 7)).toEqual(["new-session", "-d", "-s", REAPER, "-c", s.repo, "env"]);
    expect(args).toContain("PATH=/opt/tools/bin");
  });

  describe("refuses up front, with nothing killed", () => {
    const refused = async (s: ReturnType<typeof setup>, why: string, flags: string[] = []) => {
      expect(await s.reap(flags)).toBe(1);
      expect(s.m.io.stderr).toContain(why);
      expect(s.m.launches()).toEqual([]);
      s.untouched();
      expect(s.log()).toBe("");
    };

    it("uncommitted or untracked work", async () => {
      const s = setup({ dirty: true });
      s.r.merged.add("x");
      await refused(s, "SKIP wts-x — uncommitted or untracked work: file");
      await refused(s, "uncommitted or untracked work", ["--delete-branch"]);
    });

    it("another session in the worktree", async () => {
      const s = setup();
      s.r.merged.add("x");
      s.m.agents.push({ pid: 9001, cwd: s.wt, status: "idle", name: "Desk" });
      await refused(s, "another session is in its worktree");
    });

    it("an unmerged branch, saying where it exists", async () => {
      const s = setup();
      await refused(
        s,
        "branch x is not merged (unmerged commits, no merged PR); it exists only loc"
      );
      s.r.remoteTips.set("x", s.r.tips.get("x")!);
      await refused(s, "it exists locally and on origin, at the same commit — ask, then pass");
      s.r.remoteTips.set("x", "beef");
      await refused(s, "it exists locally and on origin, at different commits");
      s.m.fail.fetch = true;
      await refused(s, "it exists locally, not on origin, as last fetched");
    });

    it("an unregistered session, and one with no transcript to follow", async () => {
      const s = setup();
      s.r.merged.add("x");
      s.m.agents[0]!.sessionId = "gone";
      await refused(s, "its transcript is unreadable");
      s.m.agents.length = 0;
      await refused(s, "not registered yet");
    });

    it("a session in a main checkout", async () => {
      const s = setup();
      s.m.tmux.get("wts-x")!.dir = s.repo;
      expect(await s.reap()).toBe(1);
      expect(s.m.io.stderr).toContain("is not a linked worktree");
      expect(s.m.kills()).toEqual([]);
    });

    it("a primary session, and a shell outside any session", async () => {
      const primary = setup({}, "ps-api");
      expect(await primary.reap()).toBe(1);
      expect(primary.m.io.stderr).toContain("this is ps-api, a folder's primary");
      primary.untouched();

      const s = setup();
      s.m.parents.clear();
      expect(await s.reap()).toBe(1);
      expect(s.m.io.stderr).toContain("this is not running in one");
      s.untouched();
    });

    it("flags that name something else, and both branch flags", async () => {
      const s = setup();
      for (const f of [["--label", "x"], ["--dir", "api"], ["--path", s.wt], ["--force"]]) {
        expect(await s.reap(f)).toBe(1);
        expect(s.m.io.stderr).toContain("--self is the session running the command");
      }
      expect(await s.reap(["--delete-branch", "--keep-branch"])).toBe(1);
      s.untouched();
    });
  });

  it("-n says what would go and stops there", async () => {
    const s = setup();
    s.r.merged.add("x");
    expect(await s.reap(["-n"])).toBe(0);
    expect(s.m.io.stdout).toContain("would reap wts-x");
    expect(s.m.io.stdout).toContain(`would remove worktree ${s.wt}`);
    expect(s.m.io.stdout).toContain("would delete branch x (merged into");
    expect(s.m.launches()).toEqual([]);
    s.untouched();
  });

  describe("an unmerged branch", () => {
    it("goes with --delete-branch, its last commit logged", async () => {
      const s = setup();
      const tip = s.r.tips.get("x")!;
      expect(await s.reap(["--delete-branch"], endTurn(s))).toBe(0);
      expect(s.r.wts).toEqual([]);
      expect(s.r.branches.has("x")).toBe(false);
      expect(s.log()).toMatch(
        /^\S+Z wts-x reaping with branch x unmerged .*deleting it, last commit/
      );
      expect(s.log()).toContain(tip);
      expect(s.log().trim().split("\n")).toHaveLength(1);
    });

    it("stays with --keep-branch, while the session and worktree go", async () => {
      const s = setup();
      expect(await s.reap(["--keep-branch"], endTurn(s))).toBe(0);
      expect(s.r.wts).toEqual([]);
      expect(s.r.branches.has("x")).toBe(true);
      expect(s.log()).toContain("keeping it");
    });

    it("is not deleted when it moved after the yes", async () => {
      const s = setup();
      expect(
        await s.reap(["--delete-branch"], (n) => {
          if (n === 0) {
            s.r.tips.set("x", "newer");
            s.say(...TURN_OVER);
          }
        })
      ).toBe(1);
      expect(s.m.io.stdout).toContain("its branch changed since the reap was asked for");
      s.untouched();
    });

    it("ending -review passes without asking, and stays", async () => {
      const s = setup({ branch: "x-review" });
      expect(await s.reap([], endTurn(s))).toBe(0);
      expect(s.r.wts).toEqual([]);
      expect(s.r.branches.has("x-review")).toBe(true);
      expect(s.log()).toBe("");
    });
  });

  describe("comes back to the session, logged and with nothing killed, when", () => {
    const back = async (
      s: ReturnType<typeof setup>,
      during: (n: number) => void,
      why: string,
      flags: string[] = []
    ) => {
      expect(await s.reap(flags, during)).toBe(1);
      expect(s.m.io.stdout).toContain(`NOT REAPED wts-x — ${why}`);
      expect(s.log()).toContain(`wts-x not reaped: ${why}`);
      expect(fs.readdirSync(s.m.cfg.selfReapDir)).toEqual([]);
      s.untouched();
    };
    const merged = () => {
      const s = setup();
      s.r.merged.add("x");
      return s;
    };

    it("the turn never ends within the limit", async () => {
      const s = merged();
      const from = s.m.clock.now.getTime();
      await back(s, () => {}, "timed out: the turn did not end within 5 minutes");
      expect(s.m.clock.now.getTime() - from).toBeGreaterThanOrEqual(LIMIT_MS);
    });

    it("a message is queued before the turn ends", async () => {
      const s = merged();
      await back(s, (n) => n === 0 && s.say(ENQUEUED, ...TURN_OVER), "cancelled: a new turn");
    });

    it("a prompt arrives just after the turn ends", async () => {
      const s = merged();
      const prompt = { type: "user", message: { content: "wait" } };
      await back(
        s,
        (n) => {
          if (n === 0) s.say(...TURN_OVER);
          if (n === 1) s.say(prompt);
        },
        "cancelled: a new turn"
      );
    });

    it("the session was cleared", async () => {
      const s = merged();
      await back(
        s,
        (n) => {
          if (n === 0) s.say(...TURN_OVER);
          s.m.agents[0]!.sessionId = "s2";
        },
        "cancelled: the session was restarted or cleared"
      );
    });

    it("work appeared since the first check", async () => {
      const s = merged();
      await back(
        s,
        (n) => {
          if (n === 0) s.say(...TURN_OVER);
          s.r.wts[0]!.dirty = true;
        },
        "refused at the last check: uncommitted or untracked work"
      );
    });
  });

  it("says so when the reaper dies without a word", async () => {
    const s = setup();
    s.r.merged.add("x");
    s.m.fail.diesFor.add(REAPER);
    expect(await s.reap()).toBe(1);
    expect(s.m.io.stdout).toContain("NOT REAPED wts-x — the reaper stopped without saying why");
    s.untouched();
  });
});

describe("the branch flags on plain reap", () => {
  it("--delete-branch deletes an unmerged branch and names its last commit", async () => {
    const s = setup();
    s.m.agents[0]!.status = "idle";
    const tip = s.r.tips.get("x")!;
    await s.m.sessions(["reap", "--label", "x", "-n"]);
    expect(s.m.io.stdout).toContain("it exists only locally, not on origin; --delete-branch");
    expect(await s.m.sessions(["reap", "--label", "x", "--delete-branch"])).toBe(0);
    expect(s.m.io.stdout).toContain(
      `deleted branch x (--delete-branch: unmerged commits, no merged PR; was ${tip})`
    );
    expect(s.r.branches.has("x")).toBe(false);
  });

  it("--keep-branch keeps a merged one, and work still keeps the worktree under --delete-branch", async () => {
    const a = setup();
    a.m.agents[0]!.status = "idle";
    a.r.merged.add("x");
    await a.m.sessions(["reap", "--label", "x", "--keep-branch"]);
    expect(a.m.io.stdout).toContain("KEPT branch x (--keep-branch)");
    expect(a.r.wts).toEqual([]);

    const b = setup({ dirty: true });
    b.m.agents[0]!.status = "idle";
    await b.m.sessions(["reap", "--label", "x", "--delete-branch"]);
    expect(b.r.wts).toHaveLength(1);
    expect(b.r.branches.has("x")).toBe(true);
  });
});
