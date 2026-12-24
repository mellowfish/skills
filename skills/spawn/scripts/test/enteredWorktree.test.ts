/**
 * A primary session that entered one of its worktrees (Claude Code's EnterWorktree) is one session,
 * not two: the worktree is held by `ps-<repo>`, not by a claude this tool did not start. Found
 * when a primary session working in one of its worktrees read as a foreign Desktop pane.
 */
import { describe, expect, it } from "vitest";
import { makeMachine } from "./machine.ts";

/** `ps-docs` running, and its claude — or a process under it — sitting in worktree `data-metrics`. */
function entered(options: { via: "self" | "descendant" }) {
  const machine = makeMachine();
  const main = machine.repo({ name: "docs" });
  const worktree = machine.worktree({
    repoName: "docs",
    label: "data-metrics",
    branch: "data-metrics",
  });
  let holder: string;
  if (options.via === "self") {
    // The registry follows the process's cwd, so the pane's own claude now reports the worktree.
    holder = machine.live({
      name: "ps-docs",
      dir: main,
      agent: { cwd: worktree, status: "busy", name: "Docs: Notes" },
    });
  } else {
    const pane = machine.live({
      name: "ps-docs",
      dir: main,
      agent: { status: "busy", name: "Docs: Notes" },
    });
    holder = "4242";
    machine.parents.set(holder, "4241");
    machine.parents.set("4241", pane);
    machine.parents.set(pane, "1");
    machine.agents.push({ pid: 4242, cwd: worktree, status: "busy", name: "Docs: Notes" });
  }
  return { machine, main, worktree, holder };
}

describe.each(["self", "descendant"] as const)("a primary in its worktree (%s)", (via) => {
  it("list shows the worktree held by the primary, not a foreign pane", async () => {
    const { machine, holder } = entered({ via });
    expect(await machine.sessions({ argv: ["list"] })).toBe(0);
    const out = machine.io.stdout;
    expect(out).not.toContain("not started by this tool");
    expect(out).toMatch(/^docs\s+-\s+up\s.*in worktree data-metrics$/m);
    expect(out).toMatch(/^docs\s+data-metrics\s+held\s.*ps-docs is in this worktree$/m);
    expect(out).toContain(
      "1 of 1 primary folders with a ps- session; 0 with a session started elsewhere"
    );
    expect(out).toContain(
      "1 linked worktrees: 0 with a wts- session, 0 with a session started elsewhere, 1 entered by a session of ours, 0 with none"
    );

    await machine.sessions({ argv: ["list", "--json"] });
    const rows = JSON.parse(machine.io.stdout) as Record<string, unknown>[];
    expect(rows.find((row) => row.worktree === "data-metrics")).toMatchObject({
      state: "held",
      heldBy: "ps-docs",
      pid: holder,
      session: "wts-data-metrics",
    });
  });

  it("resume leaves the worktree alone, naming the primary that holds it", async () => {
    const { machine, holder } = entered({ via });
    expect(
      await machine.sessions({ argv: ["resume", "--dir", "docs", "--kind", "worktree"] })
    ).toBe(0);
    expect(machine.launches()).toHaveLength(0);
    expect(machine.io.stdout).toContain(
      `already running ps-docs in worktree data-metrics (pid ${holder}, busy) — left alone`
    );
  });

  it("reap refuses it without killing the primary, and says how to free it", async () => {
    const { machine, worktree } = entered({ via });
    expect(await machine.sessions({ argv: ["reap", "--label", "data-metrics", "--force"] })).toBe(
      1
    );
    expect(machine.io.stderr).toContain(`SKIP ${worktree} — ps-docs has entered it`);
    expect(machine.io.stderr).toContain("leave the worktree in that session first");
    expect(machine.kills()).toEqual([]);
    expect(machine.gitWrites()).toEqual([]);
  });
});

it("a claude that descends from no session of ours is still a foreign pane", async () => {
  const machine = makeMachine();
  const main = machine.repo({ name: "docs" });
  const worktree = machine.worktree({
    repoName: "docs",
    label: "data-metrics",
    branch: "data-metrics",
  });
  machine.live({ name: "ps-docs", dir: main });
  machine.parents.set("4242", "77");
  machine.agents.push({ pid: 4242, cwd: worktree, status: "idle", name: "Desktop pane" });
  await machine.sessions({ argv: ["list"] });
  expect(machine.io.stdout).toMatch(
    /^docs\s+data-metrics\s+pane\s.*Desktop pane — not started by this tool$/m
  );
  expect(machine.io.stdout).not.toContain("in worktree data-metrics");
});
