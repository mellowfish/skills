import { appendFileSync, symlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  remoteControlPill,
  remoteControlState,
  transcriptEvent,
} from "../harness/remoteControl.ts";
import { hasConversation, sessionCleared, transcriptOf } from "../harness/transcripts.ts";
import { turnMark, turnSince } from "../harness/turns.ts";
import { installedVersion, sessionVersion } from "../harness/versions.ts";
import { type Accounts, loadAccounts } from "../machine/accounts.ts";
import { Registry, statusDetail, versionColumn } from "../machine/registry.ts";
import { runsSelfReap } from "../reap/selfReap.ts";
import { configFor, fakeExec, jsonl, succeed, tempHome, write } from "./helpers.ts";

const SESSION_ID = "11111111-2222-3333-4444-555555555555";
const STARTED = Date.parse("2026-11-19T10:00:00Z");

function makeMachine(map = "personal\t~/.claude\nwork\t~/work-claude\n") {
  const home = tempHome();
  write({ file: join(home, ".config", "sessions", "accounts"), body: map });
  const config = configFor({ home, env: { CLAUDE_CONFIG_DIR: "/inherited" } });
  return { home, config, accounts: succeed(loadAccounts(config)) };
}

function transcript({
  home,
  sessionId,
  body,
  account = ".claude",
}: {
  home: string;
  sessionId: string;
  body: string;
  account?: string;
}) {
  return write({ file: join(home, account, "projects", "-repo", `${sessionId}.jsonl`), body });
}

const systemRecord = ({
  timestamp,
  content,
  subtype = "informational",
}: {
  timestamp: string;
  content: string;
  subtype?: string;
}) => ({
  type: "system",
  subtype,
  timestamp,
  content,
});

describe("Registry", () => {
  it("reads every account with its own environment and tags each entry", () => {
    const { config, accounts } = makeMachine();
    const exec = fakeExec((call) =>
      call.options?.env?.CLAUDE_CONFIG_DIR
        ? JSON.stringify([{ pid: 2, cwd: "/b" }])
        : JSON.stringify([{ pid: 1, cwd: "/a", status: "idle" }])
    );
    const registry = Registry.load({ exec, config, accounts });
    expect(registry.agents).toEqual([
      { pid: "1", cwd: "/a", status: "idle", account: "personal" },
      { pid: "2", cwd: "/b", account: "work" },
    ]);
    expect(exec.calls.map((call) => call.args)).toEqual([
      ["agents", "--json"],
      ["agents", "--json"],
    ]);
    expect(exec.calls[0]!.options?.env).not.toHaveProperty("CLAUDE_CONFIG_DIR");
  });

  it("treats a failed or malformed call as no sessions", () => {
    const { config, accounts } = makeMachine();
    const exec = fakeExec((call) =>
      call.options?.env?.CLAUDE_CONFIG_DIR ? "not json" : undefined
    );
    expect(Registry.load({ exec, config, accounts }).agents).toEqual([]);
  });

  it("reads a field of the wrong type as absent, and still sees who holds a folder", () => {
    const { config } = makeMachine();
    const accounts = {
      implicit: true,
      file: "",
      list: [{ name: "default", dir: "/x" }],
    } as Accounts;
    const reported = [
      { cwd: "/r", status: 3, startedAt: "soon" },
      null,
      "x",
      { pid: "8", name: 1 },
    ];
    const exec = fakeExec(() => JSON.stringify(reported));
    const registry = Registry.load({ exec, config, accounts });
    expect(registry.agents).toEqual([
      { cwd: "/r", account: "default" },
      { pid: "8", account: "default" },
    ]);
    expect(registry.inCwd({ dir: "/r" })).toHaveLength(1);
    expect(registry.status("8")).toBe("unknown");
  });

  it("looks up by pid as a string, and by cwd excluding one pid", () => {
    const registry = new Registry([
      {
        pid: "10",
        account: "a",
        cwd: "/r",
        sessionId: SESSION_ID,
        startedAt: STARTED,
        waitingFor: "x",
      },
      { pid: "11", account: "b", cwd: "/r", status: "busy" },
    ]);
    expect(registry.status("10")).toBe("unknown");
    expect(registry.isRegistered("10")).toBe(true);
    expect(registry.isRegistered("")).toBe(false);
    expect(registry.status("11")).toBe("busy");
    expect(registry.accountOf("11")).toBe("b");
    expect(registry.sessionRecord("10")).toEqual({ sessionId: SESSION_ID, startedAt: STARTED });
    expect(registry.sessionRecord("99")).toEqual({ sessionId: undefined, startedAt: 0 });
    expect(registry.inCwd({ dir: "/r", exceptPid: "10" }).map((agent) => agent.pid)).toEqual([
      "11",
    ]);
    expect(statusDetail({ status: "waiting", agent: registry.byPid("10"), cleared: true })).toBe(
      "waiting(x,cleared)"
    );
    expect(statusDetail({ status: "idle", agent: registry.byPid("11"), cleared: false })).toBe(
      "idle"
    );
  });
});

describe("transcripts", () => {
  it("finds a transcript in any account's projects", () => {
    const { home, accounts } = makeMachine();
    const file = transcript({ home, sessionId: SESSION_ID, body: "", account: "work-claude" });
    expect(transcriptOf({ accounts, sessionId: SESSION_ID })).toBe(file);
    expect(transcriptOf({ accounts, sessionId: "missing" })).toBeUndefined();
  });

  const clear = { type: "user", message: { content: "<command-name>/clear</command-name>" } };
  it.each([
    [
      "only the /clear and its caveat",
      [
        clear,
        { type: "user", message: { content: "  <local-command-stdout></local-command-stdout>" } },
      ],
      true,
    ],
    [
      "a meta record after it",
      [clear, { type: "user", isMeta: true, message: { content: "hi" } }],
      true,
    ],
    [
      "a tool result after it",
      [clear, { type: "user", message: { content: [{ type: "tool_result" }] } }],
      true,
    ],
    [
      "a typed prompt after it",
      [clear, { type: "user", message: { content: "do the thing" } }],
      false,
    ],
    [
      "a text block after it",
      [clear, { type: "user", message: { content: [{ type: "text", text: "hi" }] } }],
      false,
    ],
    [
      "no /clear at all",
      [{ type: "user", message: { content: "<command-name>/model</command-name>" } }],
      false,
    ],
  ])("sessionCleared: %s", (_, records, want) => {
    const { home, accounts } = makeMachine();
    transcript({ home, sessionId: SESSION_ID, body: jsonl(...records) });
    expect(sessionCleared({ accounts, sessionId: SESSION_ID })).toBe(want);
  });
});

describe("hasConversation", () => {
  const said = { type: "user", message: { content: "do the thing" } };
  const filler = { type: "attachment", text: "x".repeat(70_000) };
  it.each([
    ["a prompt", [said], true],
    ["a prompt past the head of the file", [filler, said], true],
    ["only a reply, as after a slash command", [{ type: "assistant", message: {} }], true],
    [
      "a /clear and nothing else",
      [{ type: "user", message: { content: "<command-name>/clear" } }],
      false,
    ],
    ["no prompt in a long file", [filler, filler], false],
  ])("%s", (_, records, want) => {
    const { home, accounts } = makeMachine();
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl({ type: "system", entrypoint: "cli" }, ...records),
    });
    expect(hasConversation({ accountDir: accounts.list[0]!.dir, dir: "/repo" })).toBe(want);
  });
});

describe("transcriptEvent", () => {
  const user = ({
    timestamp,
    promptSource,
    kind,
  }: {
    timestamp: string;
    promptSource: string;
    kind: string;
  }) => ({
    type: "user",
    timestamp,
    promptSource,
    origin: { kind },
    message: { content: "hi" },
  });
  const archive = systemRecord({
    timestamp: "2026-11-19T11:00:00.000Z",
    content: "Remote Control disconnected — x (code 4090)",
  });
  const LATER = "2026-11-19T11:03:00.000Z";

  it.each([
    [
      "a queued prompt from a person",
      [user({ timestamp: LATER, promptSource: "queued", kind: "human" })],
      "archived?",
    ],
    [
      "one queued before the archive",
      [user({ timestamp: "2026-11-19T10:59:00.000Z", promptSource: "queued", kind: "human" })],
      "archived",
    ],
    [
      "a prompt typed in the terminal",
      [user({ timestamp: LATER, promptSource: "typed", kind: "human" })],
      "archived",
    ],
    [
      "a peer message and its reply",
      [
        user({ timestamp: LATER, promptSource: "system", kind: "peer" }),
        { type: "assistant", timestamp: LATER },
      ],
      "archived",
    ],
    [
      "a task notification",
      [user({ timestamp: LATER, promptSource: "system", kind: "task-notification" })],
      "archived",
    ],
    [
      "a rising sequence number",
      [{ type: "bridge-session", bridgeSessionId: "cse_1", lastSequenceNum: 99 }],
      "archived",
    ],
    [
      "a connect record, prompt or not",
      [
        user({ timestamp: LATER, promptSource: "queued", kind: "human" }),
        systemRecord({
          timestamp: "2026-11-19T11:04:00.000Z",
          content: "/remote-control is active",
          subtype: "bridge_status",
        }),
      ],
      "active",
    ],
  ])("after an archive, %s", (_, records, want) => {
    const { home, accounts } = makeMachine();
    transcript({ home, sessionId: SESSION_ID, body: jsonl(archive, ...records) });
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe(want);
  });

  it("doubts an archive left in the old file when a /clear moved the prompt to a new one", () => {
    const { home, accounts } = makeMachine();
    const bridge = (sequence: number) => ({
      type: "bridge-session",
      bridgeSessionId: "cse_1",
      lastSequenceNum: sequence,
    });
    const old = transcript({ home, sessionId: "old", body: jsonl(bridge(5), archive) });
    const later = new Date(STARTED + 3_600_000);
    utimesSync(old, later, later);
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(bridge(9), user({ timestamp: LATER, promptSource: "queued", kind: "human" })),
    });
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe(
      "archived?"
    );
  });

  it("leaves auth and other failures as they are, whatever was queued since", () => {
    const { home, accounts } = makeMachine();
    for (const [why, want] of [
      ["OAuth expired", "auth"],
      ["network", "failed"],
    ]) {
      const drop = systemRecord({
        timestamp: "2026-11-19T11:00:00.000Z",
        content: `Remote Control disconnected — ${why}`,
      });
      transcript({
        home,
        sessionId: SESSION_ID,
        body: jsonl(drop, user({ timestamp: LATER, promptSource: "queued", kind: "human" })),
      });
      expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe(want);
    }
  });

  it("is the last event since launch, by timestamp", () => {
    const { home, accounts } = makeMachine();
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(
        systemRecord({
          timestamp: "2026-11-19T09:00:00.000Z",
          content: "Remote Control disconnected — (code 4090)",
        }),
        systemRecord({
          timestamp: "2026-11-19T10:00:01.000Z",
          content: "/remote-control is active · x",
          subtype: "bridge_status",
        }),
        systemRecord({
          timestamp: "2026-11-19T10:05:00.123Z",
          content: "Remote Control disconnected — OAuth expired",
        })
      ),
    });
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe("auth");
    // Before launch the archive banner is a replay from --continue, not this process.
    expect(
      transcriptEvent({
        accounts,
        sessionId: SESSION_ID,
        startedMs: Date.parse("2026-11-19T10:06:00Z"),
      })
    ).toBeUndefined();
  });

  it("classifies archive, auth and other failures, and lets /remote-control clear a banner", () => {
    const { home, accounts } = makeMachine();
    const at = (content: string) => systemRecord({ timestamp: "2026-11-19T10:01:00Z", content });
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(at("Remote Control disconnected — closed (code 4090)")),
    });
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe(
      "archived"
    );
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(at("Remote Control disconnected — network")),
    });
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe("failed");
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(
        at("Remote Control disconnected — network"),
        systemRecord({
          timestamp: "2026-11-19T10:02:00Z",
          content: "<command-name>/remote-control</command-name>",
        })
      ),
    });
    expect(
      transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })
    ).toBeUndefined();
  });

  it("ignores a banner quoted in a non-system record", () => {
    const { home, accounts } = makeMachine();
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl({
        type: "user",
        timestamp: "2026-11-19T10:01:00Z",
        content: "Remote Control disconnected",
      }),
    });
    expect(
      transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })
    ).toBeUndefined();
  });

  it("follows the bridge into sibling transcripts written since launch", () => {
    const { home, accounts } = makeMachine();
    const bridge = { type: "bridge-session", bridgeSessionId: "cse_1" };
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(
        bridge,
        systemRecord({
          timestamp: "2026-11-19T10:00:01Z",
          content: "/remote-control is active",
          subtype: "bridge_status",
        })
      ),
    });
    const sibling = transcript({
      home,
      sessionId: "sibling",
      body: jsonl(
        bridge,
        systemRecord({
          timestamp: "2026-11-19T11:00:00Z",
          content: "Remote Control disconnected (code 4090)",
        })
      ),
    });
    const other = transcript({
      home,
      sessionId: "other",
      body: jsonl(
        { type: "bridge-session", bridgeSessionId: "cse_2" },
        systemRecord({
          timestamp: "2026-11-19T12:00:00Z",
          content: "Remote Control disconnected — x",
        })
      ),
    });
    const later = new Date(STARTED + 3_600_000);
    utimesSync(sibling, later, later);
    utimesSync(other, later, later);
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe(
      "archived"
    );
    // A sibling untouched since launch belongs to an earlier process.
    const before = new Date(STARTED - 60_000);
    utimesSync(sibling, before, before);
    expect(transcriptEvent({ accounts, sessionId: SESSION_ID, startedMs: STARTED })).toBe("active");
  });
});

describe("remoteControlState", () => {
  const registry = new Registry([
    { pid: "7", account: "personal", sessionId: SESSION_ID, startedAt: STARTED },
  ]);
  const pane = (text: string) =>
    fakeExec((call) =>
      call.command === "tmux" && call.args[0] === "capture-pane" ? text : undefined
    );

  it("is - with no pid and ? with nothing recorded", () => {
    const { accounts } = makeMachine();
    expect(remoteControlState({ exec: pane(""), accounts, registry, pid: undefined })).toBe("-");
    expect(
      remoteControlState({ exec: pane(""), accounts, registry, pid: "7", tmuxSession: "ps-x" })
    ).toBe("?");
  });

  it("lets the pill beat a connect record, but not a terminal failure", () => {
    const { home, accounts } = makeMachine();
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(
        systemRecord({
          timestamp: "2026-11-19T10:00:01Z",
          content: "/remote-control is active",
          subtype: "bridge_status",
        })
      ),
    });
    expect(
      remoteControlState({
        exec: pane("x\n  /rc reconnecting…  \n"),
        accounts,
        registry,
        pid: "7",
        tmuxSession: "wts-x",
      })
    ).toBe("reconnecting");
    expect(
      remoteControlState({ exec: pane(""), accounts, registry, pid: "7", tmuxSession: "wts-x" })
    ).toBe("active");
    // A Desktop pane has no tmux session to read a pill from.
    expect(remoteControlState({ exec: pane("/rc failed"), accounts, registry, pid: "7" })).toBe(
      "active"
    );
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl(
        systemRecord({
          timestamp: "2026-11-19T10:00:01Z",
          content: "Remote Control disconnected (code 4090)",
        })
      ),
    });
    expect(
      remoteControlState({
        exec: pane("/rc active"),
        accounts,
        registry,
        pid: "7",
        tmuxSession: "wts-x",
      })
    ).toBe("archived");
  });

  it("reads the pill only at end of line", () => {
    expect(remoteControlPill("ran /rc earlier today\n")).toBeUndefined();
    expect(remoteControlPill("logo   /rc\nbody\n")).toBe("/rc");
    expect(remoteControlPill("a /rc connecting\nb /rc failed\n")).toBe("/rc failed");
  });
});

describe("versions", () => {
  const registry = new Registry([
    { pid: "7", account: "personal", sessionId: SESSION_ID, startedAt: STARTED },
  ]);

  it("reads a tmux pane's process title, else the transcript's last version", () => {
    const { home, accounts } = makeMachine();
    const title = (title: string) =>
      fakeExec((call) => (call.args[0] === "display-message" ? `${title}\n` : undefined));
    expect(
      sessionVersion({ exec: title("2.1.300"), accounts, registry, pid: "7", tmuxSession: "ps-x" })
    ).toBe("2.1.300");
    expect(
      sessionVersion({ exec: title("zsh"), accounts, registry, pid: "7", tmuxSession: "ps-x" })
    ).toBe("");
    transcript({
      home,
      sessionId: SESSION_ID,
      body: jsonl({ version: "2.1.280" }, { version: "2.1.290" }),
    });
    expect(
      sessionVersion({ exec: title("zsh"), accounts, registry, pid: "7", tmuxSession: "ps-x" })
    ).toBe("2.1.290");
    expect(sessionVersion({ exec: title("zsh"), accounts, registry, pid: "7" })).toBe("2.1.290");
    expect(
      sessionVersion({
        exec: title("2.1.300"),
        accounts,
        registry,
        pid: undefined,
        tmuxSession: "ps-x",
      })
    ).toBeNull();
  });

  it("finds the installed build from the symlink, else --version", () => {
    const home = tempHome();
    const target = write({ file: join(home, "versions", "2.1.300"), body: "" });
    const bin = join(home, "claude");
    symlinkSync(target, bin);
    expect(installedVersion({ exec: fakeExec(), claudeBin: bin })).toBe("2.1.300");
    const plain = write({ file: join(home, "plain-claude"), body: "" });
    expect(
      installedVersion({ exec: fakeExec(() => "2.1.301 (Claude Code)\n"), claudeBin: plain })
    ).toBe("2.1.301");
    expect(installedVersion({ exec: fakeExec(), claudeBin: plain })).toBe("-");
  });

  it("marks a stale build and tells nothing-running from unreadable", () => {
    expect(versionColumn({ version: null, installed: "2.1.300" })).toBe("-");
    expect(versionColumn({ version: "", installed: "2.1.300" })).toBe("?");
    expect(versionColumn({ version: "2.1.300", installed: "2.1.300" })).toBe("2.1.300");
    expect(versionColumn({ version: "2.1.299", installed: "2.1.300" })).toBe("2.1.299*");
    expect(versionColumn({ version: "2.1.299", installed: "-" })).toBe("2.1.299");
  });
});

describe("turnSince", () => {
  const over = { type: "assistant", message: { stop_reason: "end_turn", content: [] } };
  const closed = { type: "system", subtype: "turn_duration" };
  const calling = { type: "assistant", message: { stop_reason: "tool_use", content: [] } };
  const result = { type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } };
  const callAs = ({ command, id }: { command: string; id: string }) => ({
    type: "assistant",
    message: { stop_reason: "tool_use", content: [{ type: "tool_use", id, input: { command } }] },
  });
  const call = (command: string) => callAs({ command, id: command });
  const started = ({ command, id }: { command: string; id: string }) => ({
    type: "call-started",
    toolUseId: id,
    input: { command },
  });
  /** The state after `records` land on a transcript marked while its turn was running. */
  function after(...records: object[]) {
    const home = tempHome();
    const accounts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const file = write({
      file: join(home, "projects", "p", "id.jsonl"),
      body: jsonl({ type: "user" }, over, call("sessions reap --self")),
    });
    const mark = turnMark({ accounts, sessionId: "id", matches: runsSelfReap })!;
    if (records.length) appendFileSync(file, jsonl(...records));
    return turnSince({ accounts, sessionId: "id", mark });
  }

  it("is running until the turn is closed, whatever came before the mark", () => {
    expect(after()).toBe("running");
    expect(after(result, calling)).toBe("running");
    expect(after(result, over, closed)).toBe("ended");
  });

  it("is running again when a hook sends the session back to work", () => {
    const feedback = { type: "user", isMeta: true, message: { content: "Stop hook feedback:" } };
    // Still running its hooks, then blocked by one, then at work again, then done.
    expect(after(result, over)).toBe("running");
    expect(after(result, over, feedback)).toBe("running");
    expect(after(result, over, feedback, calling, result)).toBe("running");
    expect(after(result, over, feedback, over, closed)).toBe("ended");
  });

  it("is a new turn on anything queued or prompted, a slash command included", () => {
    for (const operation of ["enqueue", "dequeue", "remove"])
      expect(after({ type: "queue-operation", operation }, over, closed)).toBe("new-turn");
    // Queued and taken off the queue before the mark, so its delivery is the only trace after it.
    const delivered = { type: "attachment", attachment: { type: "queued_command" } };
    expect(after(result, delivered, over, closed)).toBe("new-turn");
    expect(after(over, { type: "user", message: { content: "hi" } })).toBe("new-turn");
    const slash = { type: "user", message: { content: "<command-name>/x</command-name>" } };
    expect(after(over, slash)).toBe("new-turn");
  });

  it("marks the newest call that ran the command, not the end of the file", () => {
    const home = tempHome();
    const accounts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const before = jsonl(call("sessions reap --self -n"), over, call("sessions reap --self — é"));
    const file = join(home, "projects", "p", "id.jsonl");
    write({ file, body: before + jsonl(result, over, closed) });
    const mark = turnMark({ accounts, sessionId: "id", matches: runsSelfReap })!;
    expect(mark).toBe(Buffer.byteLength(before));
    expect(turnSince({ accounts, sessionId: "id", mark })).toBe("ended");
  });

  it("marks a call by its first record, however late the reply holding it is written", () => {
    const home = tempHome();
    const accounts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const command = "sessions reap --self";
    const prompt = { type: "user", message: { content: "try again" } };
    const file = join(home, "projects", "p", "id.jsonl");
    const stateAfter = (...records: object[]) => {
      const before = jsonl(
        started({ command, id: "first" }),
        over,
        closed,
        prompt,
        started({ command, id: "second" })
      );
      write({ file, body: before + jsonl(...records) });
      const mark = turnMark({ accounts, sessionId: "id", matches: runsSelfReap })!;
      expect(mark).toBe(Buffer.byteLength(before));
      return turnSince({ accounts, sessionId: "id", mark });
    };
    expect(stateAfter({ type: "tools-used" })).toBe("running");
    expect(stateAfter(callAs({ command, id: "second" }), result, over, closed)).toBe("ended");
    expect(stateAfter(callAs({ command, id: "first" }), callAs({ command, id: "second" }))).toBe(
      "running"
    );
    const queued = { type: "queue-operation", operation: "enqueue" };
    expect(stateAfter(queued, callAs({ command, id: "second" }), over, closed)).toBe("new-turn");
  });

  it("has no mark when only a dry run, or something merely naming the command, matches", () => {
    const home = tempHome();
    const accounts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const edit = { type: "tool_use", id: "edit", input: { new_string: "sessions reap --self" } };
    write({
      file: join(home, "projects", "p", "id.jsonl"),
      body: jsonl(
        started({ command: "sessions reap --self -n", id: "dry" }),
        call("sessions reap --self -n"),
        {
          type: "assistant",
          message: { content: [edit] },
        }
      ),
    });
    expect(turnMark({ accounts, sessionId: "id", matches: runsSelfReap })).toBeUndefined();
  });

  it("tells a self-reap from its dry run, whatever is around it", () => {
    for (const command of [
      "sessions reap --self",
      "cd /code/my-new-app && sessions reap --self --delete-branch 2>&1",
      "sessions reap --self -n; sessions reap --self",
      'bash -c "sessions reap --self"',
    ])
      expect(runsSelfReap(command), command).toBe(true);
    for (const command of [
      "sessions reap --self -n",
      "sessions reap -n --self | cat",
      "sessions reap --self --dry-run",
      "sessions reap --label x",
    ])
      expect(runsSelfReap(command), command).toBe(false);
  });

  it("ignores meta notes and subagent records", () => {
    const meta = { type: "user", isMeta: true, message: { content: "a skill's text" } };
    const side = { type: "user", isSidechain: true, message: { content: "a subagent's brief" } };
    expect(after(meta, over, closed, side)).toBe("ended");
  });

  it("is a new turn when the transcript is gone, and has no mark to give", () => {
    const accounts = {
      implicit: true,
      list: [{ name: "", dir: tempHome() }],
    } as unknown as Accounts;
    expect(turnMark({ accounts, sessionId: "id", matches: runsSelfReap })).toBeUndefined();
    expect(turnSince({ accounts, sessionId: "id", mark: 0 })).toBe("new-turn");
  });
});
