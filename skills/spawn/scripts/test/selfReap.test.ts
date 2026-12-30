import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../commands/cli.ts";
import { LIMIT_MS } from "../reap/selfReap.ts";
import { jsonl, write } from "./helpers.ts";
import { type WorktreeOptions, makeMachine } from "./machine.ts";

const REAPER = "sessions-reaper-wts-x";
const TURN_OVER = [
  { type: "assistant", message: { stop_reason: "end_turn", content: [] } },
  { type: "system", subtype: "turn_duration" },
];
const toolUse = (command: string) => ({
  type: "assistant",
  message: {
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "call", name: "Bash", input: { command } }],
  },
});
const callStarted = (command: string) => ({
  type: "call-started",
  toolUseId: "retry",
  name: "Bash",
  input: { command },
});
const ENQUEUED = { type: "queue-operation", operation: "enqueue", content: "one more thing" };

/** A repo `api` whose worktree `x` has a live session mid-turn, busy and with a transcript. */
function setup({
  options = {},
  name = "wts-x",
  command = "sessions reap --self",
}: { options?: WorktreeOptions; name?: string; command?: string } = {}) {
  const machine = makeMachine();
  const repo = machine.repo({ name: "api" });
  const worktree = machine.worktree({
    repoName: "api",
    label: "x",
    locked: "worktree-session: x",
    branch: "x",
    ...options,
  });
  const pid = machine.live({ name, dir: worktree, agent: { status: "busy", sessionId: "s1" } });
  const transcript = write({
    file: join(machine.home, ".claude", "projects", "p", "s1.jsonl"),
    body: jsonl({ type: "user", message: { content: "we are done here" } }, toolUse(command)),
  });
  // The command runs a couple of processes below the session's own.
  machine.parents.set("7002", "7001");
  machine.parents.set("7001", pid);
  const say = (...records: object[]) => appendFileSync(transcript, jsonl(...records));
  const log = () =>
    existsSync(machine.config.selfReapLog) ? readFileSync(machine.config.selfReapLog, "utf8") : "";
  const job = join(machine.config.selfReapDir, `${name}.json`);
  const tick = (milliseconds: number) =>
    (machine.clock.now = new Date(machine.clock.now.getTime() + milliseconds));

  /**
   * `reap --self` with the reaper it starts run to its end inside the command's first wait. `during`
   * is called on each of the reaper's waits, with how many came before it. `resave` changes the job
   * file first, as if another version of the command had written it.
   */
  const reap = ({
    flags = [],
    during = () => {},
    resave,
  }: {
    flags?: string[];
    during?: (poll: number) => void;
    resave?: (saved: Record<string, unknown>) => unknown;
  } = {}) => {
    let started = false;
    return machine.sessions({
      argv: ["reap", "--self", ...flags],
      deps: {
        pid: "7002",
        sleep: (milliseconds) => {
          tick(milliseconds);
          if (started) return;
          started = true;
          if (resave)
            write({
              file: job,
              body: JSON.stringify(resave(JSON.parse(readFileSync(job, "utf8")))),
            });
          const argv = machine.tmux.get(REAPER)!.argv;
          let polls = 0;
          void run({
            argv: argv.slice(argv.indexOf(machine.config.launcher) + 1),
            io: machine.io,
            deps: {
              exec: machine.exec,
              config: machine.config,
              now: () => machine.clock.now,
              sleep: (milliseconds) => {
                tick(milliseconds);
                during(polls++);
              },
            },
          });
          machine.tmux.delete(REAPER);
        },
      },
    });
  };
  const untouched = () => {
    expect(machine.kills()).toEqual([]);
    expect(machine.gitWrites().filter((write) => !write.startsWith("fetch"))).toEqual([]);
    expect(machine.tmux.has(name)).toBe(true);
    expect(existsSync(join(worktree, ".git"))).toBe(true);
  };
  return {
    machine,
    repo,
    worktree,
    pid,
    repoState: machine.repos.get(repo)!,
    say,
    log,
    reap,
    job,
    untouched,
  };
}

const endTurn = (scenario: ReturnType<typeof setup>) => (poll: number) => {
  if (poll === 0) scenario.say(...TURN_OVER);
};

describe("reap --self", () => {
  it("reaps its own session, worktree and merged branch once the turn ends, though it reads busy", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    expect(await scenario.reap({ flags: [], during: endTurn(scenario) })).toBe(0);
    expect(scenario.machine.kills().map((call) => call.args.at(-1))).toEqual(["=wts-x"]);
    expect(scenario.repoState.worktrees).toEqual([]);
    expect(scenario.repoState.branches.has("x")).toBe(false);
    expect(scenario.log()).toBe("");
    expect(scenario.machine.io.stdout).not.toContain("NOT REAPED");
    expect(readdirSync(scenario.machine.config.selfReapDir)).toEqual([]);
  });

  it("reaps when the turn was already over before the command got going", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.say(...TURN_OVER);
    expect(await scenario.reap()).toBe(0);
    expect(scenario.repoState.worktrees).toEqual([]);
    expect(scenario.log()).toBe("");
  });

  it("reaps on a second try whose own call is not in a reply yet", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.say(
      ...TURN_OVER,
      { type: "user", message: { content: "try again" } },
      callStarted("sessions reap --self")
    );
    expect(await scenario.reap({ during: endTurn(scenario) })).toBe(0);
    expect(scenario.repoState.worktrees).toEqual([]);
    expect(scenario.log()).toBe("");
  });

  it("is cancelled by a message sent before the command got going", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.say(
      ...TURN_OVER,
      ENQUEUED,
      { type: "user", message: { content: "wait" } },
      ...TURN_OVER
    );
    expect(await scenario.reap()).toBe(1);
    expect(scenario.machine.io.stdout).toContain("cancelled: a new turn");
    scenario.untouched();
  });

  it("starts the reaper outside the worktree, with the PATH the checks used", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.machine.config.env.PATH = "/opt/tools/bin";
    await scenario.reap({ flags: [], during: endTurn(scenario) });
    const args = scenario.machine.launches()[0]!.args;
    expect(args.slice(0, 7)).toEqual([
      "new-session",
      "-d",
      "-s",
      REAPER,
      "-c",
      scenario.repo,
      "env",
    ]);
    expect(args).toContain("PATH=/opt/tools/bin");
  });

  describe("refuses up front, with nothing killed", () => {
    const refused = async ({
      scenario,
      why,
      flags = [],
    }: {
      scenario: ReturnType<typeof setup>;
      why: string;
      flags?: string[];
    }) => {
      expect(await scenario.reap({ flags })).toBe(1);
      expect(scenario.machine.io.stderr).toContain(why);
      expect(scenario.machine.launches()).toEqual([]);
      scenario.untouched();
      expect(scenario.log()).toBe("");
    };

    it("uncommitted or untracked work", async () => {
      const scenario = setup({ options: { dirty: true } });
      scenario.repoState.merged.add("x");
      await refused({ scenario, why: "SKIP wts-x — uncommitted or untracked work: file" });
      await refused({ scenario, why: "uncommitted or untracked work", flags: ["--delete-branch"] });
    });

    it("another session in the worktree", async () => {
      const scenario = setup();
      scenario.repoState.merged.add("x");
      scenario.machine.agents.push({
        pid: 9001,
        cwd: scenario.worktree,
        status: "idle",
        name: "Desk",
      });
      await refused({ scenario, why: "another session is in its worktree" });
    });

    it("an unmerged branch, saying where it exists", async () => {
      const scenario = setup();
      await refused({
        scenario,
        why: "branch x is not merged (unmerged commits, no merged PR); it exists only loc",
      });
      scenario.repoState.remoteTips.set("x", scenario.repoState.tips.get("x")!);
      await refused({
        scenario,
        why: "it exists locally and on origin, at the same commit — ask, then pass",
      });
      scenario.repoState.remoteTips.set("x", "beef");
      await refused({ scenario, why: "it exists locally and on origin, at different commits" });
      scenario.machine.fail.fetch = true;
      await refused({ scenario, why: "it exists locally, not on origin, as last fetched" });
    });

    it("a detached commit no ref holds, and a branch git cannot read", async () => {
      const scenario = setup({ options: { branch: null } });
      await refused({ scenario, why: "on no branch — `git -C " });
      await refused({ scenario, why: "or its commits are lost", flags: ["--delete-branch"] });
      await refused({ scenario, why: "on no branch", flags: ["-n"] });
      scenario.repoState.worktrees[0]!.branch = "?";
      await refused({ scenario, why: "git cannot say what it has checked out" });
    });

    it("an unregistered session, and one with no transcript to follow", async () => {
      const scenario = setup();
      scenario.repoState.merged.add("x");
      scenario.machine.agents[0]!.sessionId = "gone";
      await refused({ scenario, why: "its transcript shows no call of its own that ran this" });
      scenario.machine.agents.length = 0;
      await refused({ scenario, why: "not registered yet" });
    });

    it("a session in a main checkout", async () => {
      const scenario = setup();
      scenario.machine.tmux.get("wts-x")!.dir = scenario.repo;
      expect(await scenario.reap()).toBe(1);
      expect(scenario.machine.io.stderr).toContain("is not a linked worktree");
      expect(scenario.machine.kills()).toEqual([]);
    });

    it("a primary session, and a shell outside any session", async () => {
      const primary = setup({ options: {}, name: "ps-api" });
      expect(await primary.reap()).toBe(1);
      expect(primary.machine.io.stderr).toContain("this is ps-api, a folder's primary");
      primary.untouched();

      const scenario = setup();
      scenario.machine.parents.clear();
      expect(await scenario.reap()).toBe(1);
      expect(scenario.machine.io.stderr).toContain("this is not running in one");
      scenario.untouched();
    });

    it("flags that name something else, and both branch flags", async () => {
      const scenario = setup();
      for (const flags of [
        ["--label", "x"],
        ["--dir", "api"],
        ["--path", scenario.worktree],
        ["--force"],
      ]) {
        expect(await scenario.reap({ flags })).toBe(1);
        expect(scenario.machine.io.stderr).toContain("--self is the session running the command");
      }
      expect(await scenario.reap({ flags: ["--delete-branch", "--keep-branch"] })).toBe(1);
      scenario.untouched();
    });
  });

  it("reaps a detached worktree whose commit a ref holds, unless that commit moves", async () => {
    const scenario = setup({ options: { branch: null } });
    scenario.machine.heldBy.set(scenario.worktree, "x");
    expect(await scenario.reap({ flags: [], during: endTurn(scenario) })).toBe(0);
    expect(scenario.repoState.worktrees).toEqual([]);
    expect(scenario.log()).toBe("");

    const moved = setup({ options: { branch: null } });
    moved.machine.heldBy.set(moved.worktree, "x");
    expect(
      await moved.reap({
        flags: [],
        during: (polls) => {
          if (polls === 0) moved.repoState.worktrees[0]!.head = "feedfacefeedface";
          endTurn(moved)(polls);
        },
      })
    ).toBe(1);
    expect(moved.machine.io.stdout).toContain("its branch or commit changed");
    moved.untouched();
  });

  it("-n says what would go and stops there", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    expect(await scenario.reap({ flags: ["-n"] })).toBe(0);
    expect(scenario.machine.io.stdout).toContain("would reap wts-x");
    expect(scenario.machine.io.stdout).toContain(`would remove worktree ${scenario.worktree}`);
    expect(scenario.machine.io.stdout).toContain("would delete branch x (merged into");
    expect(scenario.machine.launches()).toEqual([]);
    scenario.untouched();
  });

  describe("an unmerged branch", () => {
    it("goes with --delete-branch, its last commit logged", async () => {
      const scenario = setup();
      const tip = scenario.repoState.tips.get("x")!;
      expect(await scenario.reap({ flags: ["--delete-branch"], during: endTurn(scenario) })).toBe(
        0
      );
      expect(scenario.repoState.worktrees).toEqual([]);
      expect(scenario.repoState.branches.has("x")).toBe(false);
      expect(scenario.log()).toMatch(
        /^\S+Z wts-x reaping with branch x unmerged .*deleting it, last commit/
      );
      expect(scenario.log()).toContain(tip);
      expect(scenario.log().trim().split("\n")).toHaveLength(1);
    });

    it("stays with --keep-branch, while the session and worktree go", async () => {
      const scenario = setup();
      expect(await scenario.reap({ flags: ["--keep-branch"], during: endTurn(scenario) })).toBe(0);
      expect(scenario.repoState.worktrees).toEqual([]);
      expect(scenario.repoState.branches.has("x")).toBe(true);
      expect(scenario.log()).toContain("keeping it");
    });

    it("is not deleted when it moved after the yes", async () => {
      const scenario = setup();
      expect(
        await scenario.reap({
          flags: ["--delete-branch"],
          during: (polls) => {
            if (polls === 0) {
              scenario.repoState.tips.set("x", "newer");
              scenario.say(...TURN_OVER);
            }
          },
        })
      ).toBe(1);
      expect(scenario.machine.io.stdout).toContain(
        "its branch or commit changed since the reap was asked for"
      );
      scenario.untouched();
    });

    it("ending -review passes without asking, and stays", async () => {
      const scenario = setup({ options: { branch: "x-review" } });
      expect(await scenario.reap({ flags: [], during: endTurn(scenario) })).toBe(0);
      expect(scenario.repoState.worktrees).toEqual([]);
      expect(scenario.repoState.branches.has("x-review")).toBe(true);
      expect(scenario.log()).toBe("");
    });
  });

  describe("comes back to the session, logged and with nothing killed, when", () => {
    const back = async ({
      scenario,
      during,
      why,
      flags = [],
    }: {
      scenario: ReturnType<typeof setup>;
      during: (polls: number) => void;
      why: string;
      flags?: string[];
    }) => {
      expect(await scenario.reap({ flags, during })).toBe(1);
      expect(scenario.machine.io.stdout).toContain(`NOT REAPED wts-x — ${why}`);
      expect(scenario.log()).toContain(`wts-x not reaped: ${why}`);
      expect(readdirSync(scenario.machine.config.selfReapDir)).toEqual([]);
      scenario.untouched();
    };
    const merged = () => {
      const scenario = setup();
      scenario.repoState.merged.add("x");
      return scenario;
    };

    it("the turn never ends within the limit", async () => {
      const scenario = merged();
      const from = scenario.machine.clock.now.getTime();
      await back({
        scenario,
        during: () => {},
        why: "timed out: the turn did not end within 5 minutes",
      });
      expect(scenario.machine.clock.now.getTime() - from).toBeGreaterThanOrEqual(LIMIT_MS);
    });

    it("a message is queued before the turn ends", async () => {
      const scenario = merged();
      await back({
        scenario,
        during: (polls) => polls === 0 && scenario.say(ENQUEUED, ...TURN_OVER),
        why: "cancelled: a new turn",
      });
    });

    it("a prompt arrives just after the turn ends", async () => {
      const scenario = merged();
      const prompt = { type: "user", message: { content: "wait" } };
      await back({
        scenario,
        during: (polls) => {
          if (polls === 0) scenario.say(...TURN_OVER);
          if (polls === 1) scenario.say(prompt);
        },
        why: "cancelled: a new turn",
      });
    });

    it("a message arrives while the last check runs", async () => {
      const scenario = setup();
      scenario.repoState.onOrigin.add("x"); // merged on origin only, so the check fetches
      await back({
        scenario,
        during: (polls) => {
          if (polls > 0) return;
          scenario.say(...TURN_OVER);
          scenario.machine.on.fetch = () => scenario.say(ENQUEUED);
        },
        why: "cancelled: a new turn",
      });
    });

    it("the session was cleared", async () => {
      const scenario = merged();
      await back({
        scenario,
        during: (polls) => {
          if (polls === 0) scenario.say(...TURN_OVER);
          scenario.machine.agents[0]!.sessionId = "s2";
        },
        why: "cancelled: the session was restarted or cleared",
      });
    });

    it("work appeared since the first check", async () => {
      const scenario = merged();
      await back({
        scenario,
        during: (polls) => {
          if (polls === 0) scenario.say(...TURN_OVER);
          scenario.repoState.worktrees[0]!.dirty = true;
        },
        why: "refused at the last check: uncommitted or untracked work",
      });
    });
  });

  it("says so when the reaper dies without a word", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.machine.fail.diesFor.add(REAPER);
    expect(await scenario.reap()).toBe(1);
    expect(scenario.machine.io.stdout).toContain(
      "NOT REAPED wts-x — the reaper stopped without saying why"
    );
    expect(scenario.log()).toContain("wts-x not reaped: the reaper stopped without saying why");
    expect(readdirSync(scenario.machine.config.selfReapDir)).toEqual([]);
    scenario.untouched();
  });

  it("says so, and logs it, when the reaper cannot start", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    scenario.machine.fail.newSessionFor.add(REAPER);
    expect(await scenario.reap()).toBe(1);
    expect(scenario.machine.io.stderr).toContain("the reaper did not start");
    expect(scenario.log()).toContain("wts-x not reaped: the reaper did not start");
    scenario.untouched();
  });

  it("refuses when a person typed it, though the session made a dry run", async () => {
    const scenario = setup({ options: {}, name: "wts-x", command: "sessions reap --self -n" });
    scenario.repoState.merged.add("x");
    expect(await scenario.reap({ flags: ["-n"] })).toBe(0);
    expect(await scenario.reap()).toBe(1);
    expect(scenario.machine.io.stderr).toContain("ask the session to reap itself");
    expect(scenario.machine.launches()).toEqual([]);
    scenario.untouched();
  });

  it("refuses a second while one waits, and the first still goes ahead", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    let second = "";
    const code = await scenario.reap({
      flags: [],
      during: (polls) => {
        if (polls > 0) return;
        const before = readFileSync(scenario.job, "utf8");
        void run({
          argv: ["reap", "--self"],
          io: { out: () => {}, err: (text) => void (second += text) },
          deps: {
            exec: scenario.machine.exec,
            config: scenario.machine.config,
            pid: "7002",
            now: () => scenario.machine.clock.now,
            sleep: () => {},
          },
        });
        expect(readFileSync(scenario.job, "utf8")).toBe(before);
        expect(scenario.machine.kills()).toEqual([]);
        scenario.say(...TURN_OVER);
      },
    });
    expect(second).toContain(`${REAPER} is already waiting to reap it`);
    expect(code).toBe(0);
    expect(scenario.repoState.worktrees).toEqual([]);
  });
});

/* eslint-disable id-denylist -- the keys as version 1 saved them */
describe("a job file saved by another version", () => {
  /** Version 1, which had no `version` and shortened its keys. */
  const toV1 = ({
    version,
    session,
    worktree,
    branch,
    branchTip,
    ...rest
  }: Record<string, unknown>) => {
    expect(version).toBe(2);
    return { sess: session, wt: worktree, br: branch, tip: branchTip, ...rest };
  };

  it("reaps from a version 1 job, its branch tip still checked", async () => {
    const scenario = setup();
    const flags = ["--delete-branch"];
    expect(await scenario.reap({ flags, during: endTurn(scenario), resave: toV1 })).toBe(0);
    expect(scenario.repoState.worktrees).toEqual([]);
    expect(scenario.repoState.branches.has("x")).toBe(false);

    const moved = setup();
    expect(
      await moved.reap({
        flags,
        during: endTurn(moved),
        resave: (saved) => ({ ...toV1(saved), tip: "older" }),
      })
    ).toBe(1);
    expect(moved.machine.io.stdout).toContain("its branch or commit changed");
    moved.untouched();
  });

  it("answers a version 1 job in its own shape, where an older command looks", async () => {
    const scenario = setup();
    scenario.repoState.merged.add("x");
    write({
      file: scenario.job,
      body: JSON.stringify({ sess: "wts-x", pid: "1", sessionId: "s1", mark: 0, wt: "/gone" }),
    });
    scenario.machine.tmux.delete("wts-x");
    expect(await scenario.machine.sessions({ argv: ["self-reaper", scenario.job] })).toBe(1);
    expect(JSON.parse(readFileSync(scenario.job, "utf8"))).toEqual({
      sess: "wts-x",
      pid: "1",
      sessionId: "s1",
      mark: 0,
      wt: "/gone",
      notReaped: expect.any(String),
    });
  });

  it("passes on a refusal whatever version wrote it", async () => {
    for (const refused of [
      { sess: "wts-x", wt: "/w", notReaped: "said by version 1" },
      { version: 9, notReaped: "said by version 9" },
    ]) {
      const scenario = setup();
      scenario.repoState.merged.add("x");
      const code = await scenario.machine.sessions({
        argv: ["reap", "--self"],
        deps: {
          pid: "7002",
          sleep: () => void write({ file: scenario.job, body: JSON.stringify(refused) }),
        },
      });
      expect(code).toBe(1);
      expect(scenario.machine.io.stdout).toContain(`NOT REAPED wts-x — ${refused.notReaped}`);
      expect(existsSync(scenario.job)).toBe(false);
      scenario.untouched();
    }
  });

  it("refuses a job it cannot read, telling the session and the log why", async () => {
    const cases: [resave: (saved: Record<string, unknown>) => unknown, why: string][] = [
      [(saved) => ({ ...saved, version: 3 }), "its job file is version 3, newer than"],
      [({ worktree: _, ...saved }) => saved, "its job file is not a version 2 job"],
      [(saved) => ({ ...saved, choice: "burn" }), "its job file is not a version 2 job"],
      [() => "nonsense", "its job file is not a job"],
    ];
    for (const [resave, why] of cases) {
      const scenario = setup();
      scenario.repoState.merged.add("x");
      expect(await scenario.reap({ during: endTurn(scenario), resave })).toBe(1);
      expect(scenario.machine.io.stdout).toContain(`NOT REAPED wts-x — refused: ${why}`);
      expect(scenario.log()).toContain(`wts-x not reaped: refused: ${why}`);
      scenario.untouched();
    }
  });
});

/* eslint-enable id-denylist */

describe("the branch flags on plain reap", () => {
  it("--delete-branch deletes an unmerged branch and names its last commit", async () => {
    const scenario = setup();
    scenario.machine.agents[0]!.status = "idle";
    const tip = scenario.repoState.tips.get("x")!;
    await scenario.machine.sessions({ argv: ["reap", "--label", "x", "-n"] });
    expect(scenario.machine.io.stdout).toContain(
      "it exists only locally, not on origin; --delete-branch"
    );
    expect(
      await scenario.machine.sessions({ argv: ["reap", "--label", "x", "--delete-branch"] })
    ).toBe(0);
    expect(scenario.machine.io.stdout).toContain(
      `deleted branch x (--delete-branch: unmerged commits, no merged PR; was ${tip})`
    );
    expect(scenario.repoState.branches.has("x")).toBe(false);
  });

  it("--keep-branch keeps a merged one, and work still keeps the worktree under --delete-branch", async () => {
    const clean = setup();
    clean.machine.agents[0]!.status = "idle";
    clean.repoState.merged.add("x");
    await clean.machine.sessions({ argv: ["reap", "--label", "x", "--keep-branch"] });
    expect(clean.machine.io.stdout).toContain("KEPT branch x (--keep-branch)");
    expect(clean.repoState.worktrees).toEqual([]);

    const dirty = setup({ options: { dirty: true } });
    dirty.machine.agents[0]!.status = "idle";
    await dirty.machine.sessions({ argv: ["reap", "--label", "x", "--delete-branch"] });
    expect(dirty.repoState.worktrees).toHaveLength(1);
    expect(dirty.repoState.branches.has("x")).toBe(true);
  });
});
