import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type Accounts, loadAccounts } from "../lib/accounts.ts";
import {
  hasConversation,
  installedVersion,
  rcPill,
  rcStatus,
  rcTranscriptEvent,
  sessionCleared,
  sessionVersion,
  transcriptOf,
  turnMark,
  turnSince,
} from "../lib/harness/claude-code.ts";
import { Registry, statusDetail, versionCol } from "../lib/registry.ts";
import { runsSelfReap } from "../lib/self-reap.ts";
import { cfgFor, fakeExec, jsonl, tempHome, write } from "./helpers.ts";

const SID = "11111111-2222-3333-4444-555555555555";
const STARTED = Date.parse("2026-11-19T10:00:00Z");

function machine(map = "personal\t~/.claude\nwork\t~/work-claude\n") {
  const home = tempHome();
  write(path.join(home, ".config", "sessions", "accounts"), map);
  const cfg = cfgFor(home, { CLAUDE_CONFIG_DIR: "/inherited" });
  return { home, cfg, accts: loadAccounts(cfg) };
}

function transcript(home: string, sid: string, body: string, account = ".claude") {
  return write(path.join(home, account, "projects", "-repo", `${sid}.jsonl`), body);
}

const sys = (timestamp: string, content: string, subtype = "informational") => ({
  type: "system",
  subtype,
  timestamp,
  content,
});

describe("Registry", () => {
  it("reads every account with its own environment and tags each entry", () => {
    const { cfg, accts } = machine();
    const exec = fakeExec((c) =>
      c.opts?.env?.CLAUDE_CONFIG_DIR
        ? JSON.stringify([{ pid: 2, cwd: "/b" }])
        : JSON.stringify([{ pid: 1, cwd: "/a", status: "idle" }])
    );
    const reg = Registry.load(exec, cfg, accts);
    expect(reg.agents).toEqual([
      { pid: 1, cwd: "/a", status: "idle", account: "personal" },
      { pid: 2, cwd: "/b", account: "work" },
    ]);
    expect(exec.calls.map((c) => c.args)).toEqual([
      ["agents", "--json"],
      ["agents", "--json"],
    ]);
    expect(exec.calls[0]!.opts?.env).not.toHaveProperty("CLAUDE_CONFIG_DIR");
  });

  it("treats a failed or malformed call as no sessions", () => {
    const { cfg, accts } = machine();
    const exec = fakeExec((c) => (c.opts?.env?.CLAUDE_CONFIG_DIR ? "not json" : undefined));
    expect(Registry.load(exec, cfg, accts).agents).toEqual([]);
  });

  it("looks up by pid as a string, and by cwd excluding one pid", () => {
    const reg = new Registry([
      { pid: 10, account: "a", cwd: "/r", sessionId: SID, startedAt: STARTED, waitingFor: "x" },
      { pid: 11, account: "b", cwd: "/r", status: "busy" },
    ]);
    expect(reg.status("10")).toBe("unknown");
    expect(reg.isRegistered("10")).toBe(true);
    expect(reg.isRegistered("")).toBe(false);
    expect(reg.status("11")).toBe("busy");
    expect(reg.accountOf("11")).toBe("b");
    expect(reg.sessionRec("10")).toEqual({ sessionId: SID, startedAt: STARTED });
    expect(reg.sessionRec("99")).toEqual({ sessionId: "", startedAt: 0 });
    expect(reg.inCwd("/r", "10").map((a) => a.pid)).toEqual([11]);
    expect(statusDetail("waiting", reg.byPid("10"), true)).toBe("waiting(x,cleared)");
    expect(statusDetail("idle", reg.byPid("11"), false)).toBe("idle");
  });
});

describe("transcripts", () => {
  it("finds a transcript in any account's projects", () => {
    const { home, accts } = machine();
    const f = transcript(home, SID, "", "work-claude");
    expect(transcriptOf(accts, SID)).toBe(f);
    expect(transcriptOf(accts, "missing")).toBeUndefined();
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
  ])("sessionCleared: %s", (_, recs, want) => {
    const { home, accts } = machine();
    transcript(home, SID, jsonl(...recs));
    expect(sessionCleared(accts, SID)).toBe(want);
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
  ])("%s", (_, recs, want) => {
    const { home, accts } = machine();
    transcript(home, SID, jsonl({ type: "system", entrypoint: "cli" }, ...recs));
    expect(hasConversation(accts.list[0]!.dir, "/repo")).toBe(want);
  });
});

describe("rcTranscriptEvent", () => {
  const user = (timestamp: string, promptSource: string, kind: string) => ({
    type: "user",
    timestamp,
    promptSource,
    origin: { kind },
    message: { content: "hi" },
  });
  const archive = sys("2026-11-19T11:00:00.000Z", "Remote Control disconnected — x (code 4090)");
  const LATER = "2026-11-19T11:03:00.000Z";

  it.each([
    ["a queued prompt from a person", [user(LATER, "queued", "human")], "archived?"],
    [
      "one queued before the archive",
      [user("2026-11-19T10:59:00.000Z", "queued", "human")],
      "archived",
    ],
    ["a prompt typed in the terminal", [user(LATER, "typed", "human")], "archived"],
    [
      "a peer message and its reply",
      [user(LATER, "system", "peer"), { type: "assistant", timestamp: LATER }],
      "archived",
    ],
    ["a task notification", [user(LATER, "system", "task-notification")], "archived"],
    [
      "a rising sequence number",
      [{ type: "bridge-session", bridgeSessionId: "cse_1", lastSequenceNum: 99 }],
      "archived",
    ],
    [
      "a connect record, prompt or not",
      [
        user(LATER, "queued", "human"),
        sys("2026-11-19T11:04:00.000Z", "/remote-control is active", "bridge_status"),
      ],
      "active",
    ],
  ])("after an archive, %s", (_, recs, want) => {
    const { home, accts } = machine();
    transcript(home, SID, jsonl(archive, ...recs));
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe(want);
  });

  it("doubts an archive left in the old file when a /clear moved the prompt to a new one", () => {
    const { home, accts } = machine();
    const bridge = (n: number) => ({
      type: "bridge-session",
      bridgeSessionId: "cse_1",
      lastSequenceNum: n,
    });
    const old = transcript(home, "old", jsonl(bridge(5), archive));
    const later = new Date(STARTED + 3_600_000);
    fs.utimesSync(old, later, later);
    transcript(home, SID, jsonl(bridge(9), user(LATER, "queued", "human")));
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("archived?");
  });

  it("leaves auth and other failures as they are, whatever was queued since", () => {
    const { home, accts } = machine();
    for (const [why, want] of [
      ["OAuth expired", "auth"],
      ["network", "failed"],
    ]) {
      const drop = sys("2026-11-19T11:00:00.000Z", `Remote Control disconnected — ${why}`);
      transcript(home, SID, jsonl(drop, user(LATER, "queued", "human")));
      expect(rcTranscriptEvent(accts, SID, STARTED)).toBe(want);
    }
  });

  it("is the last event since launch, by timestamp", () => {
    const { home, accts } = machine();
    transcript(
      home,
      SID,
      jsonl(
        sys("2026-11-19T09:00:00.000Z", "Remote Control disconnected — (code 4090)"),
        sys("2026-11-19T10:00:01.000Z", "/remote-control is active · x", "bridge_status"),
        sys("2026-11-19T10:05:00.123Z", "Remote Control disconnected — OAuth expired")
      )
    );
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("auth");
    // Before launch the archive banner is a replay from --continue, not this process.
    expect(rcTranscriptEvent(accts, SID, Date.parse("2026-11-19T10:06:00Z"))).toBe("");
  });

  it("classifies archive, auth and other failures, and lets /remote-control clear a banner", () => {
    const { home, accts } = machine();
    const at = (c: string) => sys("2026-11-19T10:01:00Z", c);
    transcript(home, SID, jsonl(at("Remote Control disconnected — closed (code 4090)")));
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("archived");
    transcript(home, SID, jsonl(at("Remote Control disconnected — network")));
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("failed");
    transcript(
      home,
      SID,
      jsonl(
        at("Remote Control disconnected — network"),
        sys("2026-11-19T10:02:00Z", "<command-name>/remote-control</command-name>")
      )
    );
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("");
  });

  it("ignores a banner quoted in a non-system record", () => {
    const { home, accts } = machine();
    transcript(
      home,
      SID,
      jsonl({
        type: "user",
        timestamp: "2026-11-19T10:01:00Z",
        content: "Remote Control disconnected",
      })
    );
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("");
  });

  it("follows the bridge into sibling transcripts written since launch", () => {
    const { home, accts } = machine();
    const bridge = { type: "bridge-session", bridgeSessionId: "cse_1" };
    transcript(
      home,
      SID,
      jsonl(bridge, sys("2026-11-19T10:00:01Z", "/remote-control is active", "bridge_status"))
    );
    const sib = transcript(
      home,
      "sibling",
      jsonl(bridge, sys("2026-11-19T11:00:00Z", "Remote Control disconnected (code 4090)"))
    );
    const other = transcript(
      home,
      "other",
      jsonl(
        { type: "bridge-session", bridgeSessionId: "cse_2" },
        sys("2026-11-19T12:00:00Z", "Remote Control disconnected — x")
      )
    );
    const later = new Date(STARTED + 3_600_000);
    fs.utimesSync(sib, later, later);
    fs.utimesSync(other, later, later);
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("archived");
    // A sibling untouched since launch belongs to an earlier process.
    const before = new Date(STARTED - 60_000);
    fs.utimesSync(sib, before, before);
    expect(rcTranscriptEvent(accts, SID, STARTED)).toBe("active");
  });
});

describe("rcStatus", () => {
  const reg = new Registry([{ pid: 7, account: "personal", sessionId: SID, startedAt: STARTED }]);
  const pane = (text: string) =>
    fakeExec((c) => (c.cmd === "tmux" && c.args[0] === "capture-pane" ? text : undefined));

  it("is - with no pid and ? with nothing recorded", () => {
    const { accts } = machine();
    expect(rcStatus(pane(""), accts, reg, undefined)).toBe("-");
    expect(rcStatus(pane(""), accts, reg, "7", "ps-x")).toBe("?");
  });

  it("lets the pill beat a connect record, but not a terminal failure", () => {
    const { home, accts } = machine();
    transcript(
      home,
      SID,
      jsonl(sys("2026-11-19T10:00:01Z", "/remote-control is active", "bridge_status"))
    );
    expect(rcStatus(pane("x\n  /rc reconnecting…  \n"), accts, reg, "7", "wts-x")).toBe(
      "reconnecting"
    );
    expect(rcStatus(pane(""), accts, reg, "7", "wts-x")).toBe("active");
    // A Desktop pane has no tmux session to read a pill from.
    expect(rcStatus(pane("/rc failed"), accts, reg, "7")).toBe("active");
    transcript(
      home,
      SID,
      jsonl(sys("2026-11-19T10:00:01Z", "Remote Control disconnected (code 4090)"))
    );
    expect(rcStatus(pane("/rc active"), accts, reg, "7", "wts-x")).toBe("archived");
  });

  it("reads the pill only at end of line", () => {
    expect(rcPill("ran /rc earlier today\n")).toBe("");
    expect(rcPill("logo   /rc\nbody\n")).toBe("/rc");
    expect(rcPill("a /rc connecting\nb /rc failed\n")).toBe("/rc failed");
  });
});

describe("versions", () => {
  const reg = new Registry([{ pid: 7, account: "personal", sessionId: SID, startedAt: STARTED }]);

  it("reads a tmux pane's process title, else the transcript's last version", () => {
    const { home, accts } = machine();
    const title = (t: string) =>
      fakeExec((c) => (c.args[0] === "display-message" ? `${t}\n` : undefined));
    expect(sessionVersion(title("2.1.300"), accts, reg, "7", "ps-x")).toBe("2.1.300");
    expect(sessionVersion(title("zsh"), accts, reg, "7", "ps-x")).toBe("");
    transcript(home, SID, jsonl({ version: "2.1.280" }, { version: "2.1.290" }));
    expect(sessionVersion(title("zsh"), accts, reg, "7", "ps-x")).toBe("2.1.290");
    expect(sessionVersion(title("zsh"), accts, reg, "7")).toBe("2.1.290");
    expect(sessionVersion(title("2.1.300"), accts, reg, undefined, "ps-x")).toBeNull();
  });

  it("finds the installed build from the symlink, else --version", () => {
    const home = tempHome();
    const target = write(path.join(home, "versions", "2.1.300"), "");
    const bin = path.join(home, "claude");
    fs.symlinkSync(target, bin);
    expect(installedVersion(fakeExec(), bin)).toBe("2.1.300");
    const plain = write(path.join(home, "plain-claude"), "");
    expect(
      installedVersion(
        fakeExec(() => "2.1.301 (Claude Code)\n"),
        plain
      )
    ).toBe("2.1.301");
    expect(installedVersion(fakeExec(), plain)).toBe("-");
  });

  it("marks a stale build and tells nothing-running from unreadable", () => {
    expect(versionCol(null, "2.1.300")).toBe("-");
    expect(versionCol("", "2.1.300")).toBe("?");
    expect(versionCol("2.1.300", "2.1.300")).toBe("2.1.300");
    expect(versionCol("2.1.299", "2.1.300")).toBe("2.1.299*");
    expect(versionCol("2.1.299", "-")).toBe("2.1.299");
  });
});

describe("turnSince", () => {
  const over = { type: "assistant", message: { stop_reason: "end_turn", content: [] } };
  const closed = { type: "system", subtype: "turn_duration" };
  const calling = { type: "assistant", message: { stop_reason: "tool_use", content: [] } };
  const result = { type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } };
  const call = (command: string) => ({
    type: "assistant",
    message: { stop_reason: "tool_use", content: [{ type: "tool_use", input: { command } }] },
  });
  /** The state after `recs` land on a transcript marked while its turn was running. */
  function after(...recs: object[]) {
    const home = tempHome();
    const accts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const f = write(
      path.join(home, "projects", "p", "id.jsonl"),
      jsonl({ type: "user" }, over, call("sessions reap --self"))
    );
    const mark = turnMark(accts, "id", runsSelfReap)!;
    if (recs.length) fs.appendFileSync(f, jsonl(...recs));
    return turnSince(accts, "id", mark);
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
    const accts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const before = jsonl(call("sessions reap --self -n"), over, call("sessions reap --self — é"));
    const f = path.join(home, "projects", "p", "id.jsonl");
    write(f, before + jsonl(result, over, closed));
    const mark = turnMark(accts, "id", runsSelfReap)!;
    expect(mark).toBe(Buffer.byteLength(before));
    expect(turnSince(accts, "id", mark)).toBe("ended");
  });

  it("has no mark when only a dry run, or something merely naming the command, matches", () => {
    const home = tempHome();
    const accts = { implicit: true, list: [{ name: "", dir: home }] } as unknown as Accounts;
    const edit = { type: "tool_use", input: { new_string: "sessions reap --self" } };
    write(
      path.join(home, "projects", "p", "id.jsonl"),
      jsonl(call("sessions reap --self -n"), { type: "assistant", message: { content: [edit] } })
    );
    expect(turnMark(accts, "id", runsSelfReap)).toBeUndefined();
  });

  it("tells a self-reap from its dry run, whatever is around it", () => {
    for (const c of [
      "sessions reap --self",
      "cd /code/my-new-app && sessions reap --self --delete-branch 2>&1",
      "sessions reap --self -n; sessions reap --self",
      'bash -c "sessions reap --self"',
    ])
      expect(runsSelfReap(c), c).toBe(true);
    for (const c of [
      "sessions reap --self -n",
      "sessions reap -n --self | cat",
      "sessions reap --self --dry-run",
      "sessions reap --label x",
    ])
      expect(runsSelfReap(c), c).toBe(false);
  });

  it("ignores meta notes and subagent records", () => {
    const meta = { type: "user", isMeta: true, message: { content: "a skill's text" } };
    const side = { type: "user", isSidechain: true, message: { content: "a subagent's brief" } };
    expect(after(meta, over, closed, side)).toBe("ended");
  });

  it("is a new turn when the transcript is gone, and has no mark to give", () => {
    const accts = { implicit: true, list: [{ name: "", dir: tempHome() }] } as unknown as Accounts;
    expect(turnMark(accts, "id", runsSelfReap)).toBeUndefined();
    expect(turnSince(accts, "id", 0)).toBe("new-turn");
  });
});
