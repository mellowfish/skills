/**
 * A primary session that entered one of its worktrees (Claude Code's EnterWorktree) is one session,
 * not two: the worktree is held by `ps-<repo>`, not by a claude this tool did not start. Found
 * when a primary session working in one of its worktrees read as a foreign Desktop pane.
 */
import { describe, expect, it } from "vitest";
import { machine } from "./machine.ts";

/** `ps-docs` running, and its claude — or a process under it — sitting in worktree `data-metrics`. */
function entered(o: { via: "self" | "descendant" }) {
  const m = machine();
  const main = m.repo("docs");
  const wt = m.worktree("docs", "data-metrics", { branch: "data-metrics" });
  let holder: string;
  if (o.via === "self") {
    // The registry follows the process's cwd, so the pane's own claude now reports the worktree.
    holder = m.live("ps-docs", main, { cwd: wt, status: "busy", name: "Docs: General (CLI)" });
  } else {
    const pane = m.live("ps-docs", main, { status: "busy", name: "Docs: General (CLI)" });
    holder = "4242";
    m.parents.set(holder, "4241");
    m.parents.set("4241", pane);
    m.parents.set(pane, "1");
    m.agents.push({ pid: 4242, cwd: wt, status: "busy", name: "Docs: General (CLI)" });
  }
  return { m, main, wt, holder };
}

describe.each(["self", "descendant"] as const)("a primary in its worktree (%s)", (via) => {
  it("list shows the worktree held by the primary, not a foreign pane", async () => {
    const { m, holder } = entered({ via });
    expect(await m.sessions(["list"])).toBe(0);
    const out = m.io.stdout;
    expect(out).not.toContain("not started by this tool");
    expect(out).toMatch(/^docs\s+-\s+up\s.*in worktree data-metrics$/m);
    expect(out).toMatch(/^docs\s+data-metrics\s+held\s.*ps-docs is in this worktree$/m);
    expect(out).toContain(
      "1 of 1 primary folders with a ps- session; 0 with a session started elsewhere"
    );
    expect(out).toContain(
      "1 linked worktrees: 0 with a wts- session, 0 with a session started elsewhere, 1 entered by a session of ours, 0 with none"
    );

    await m.sessions(["list", "--json"]);
    const rows = JSON.parse(m.io.stdout) as Record<string, unknown>[];
    expect(rows.find((r) => r.worktree === "data-metrics")).toMatchObject({
      state: "held",
      heldBy: "ps-docs",
      pid: holder,
      session: "wts-data-metrics",
    });
  });

  it("resume leaves the worktree alone, naming the primary that holds it", async () => {
    const { m, holder } = entered({ via });
    expect(await m.sessions(["resume", "--dir", "docs", "--kind", "worktree"])).toBe(0);
    expect(m.launches()).toHaveLength(0);
    expect(m.io.stdout).toContain(
      `already running ps-docs in worktree data-metrics (pid ${holder}, busy) — left alone`
    );
  });

  it("reap refuses it without killing the primary, and says how to free it", async () => {
    const { m, wt } = entered({ via });
    expect(await m.sessions(["reap", "--label", "data-metrics", "--force"])).toBe(1);
    expect(m.io.stderr).toContain(`SKIP ${wt} — ps-docs has entered it`);
    expect(m.io.stderr).toContain("leave the worktree in that session first");
    expect(m.kills()).toEqual([]);
    expect(m.gitWrites()).toEqual([]);
  });
});

it("a claude that descends from no session of ours is still a foreign pane", async () => {
  const m = machine();
  const main = m.repo("docs");
  const wt = m.worktree("docs", "data-metrics", { branch: "data-metrics" });
  m.live("ps-docs", main);
  m.parents.set("4242", "77");
  m.agents.push({ pid: 4242, cwd: wt, status: "idle", name: "Desktop pane" });
  await m.sessions(["list"]);
  expect(m.io.stdout).toMatch(
    /^docs\s+data-metrics\s+pane\s.*Desktop pane — not started by this tool$/m
  );
  expect(m.io.stdout).not.toContain("in worktree data-metrics");
});
