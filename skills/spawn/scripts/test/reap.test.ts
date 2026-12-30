import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readRoster, write } from "./helpers.ts";
import { type Machine, type WorktreeOptions, makeMachine } from "./machine.ts";

const LOCK = "worktree-session: live tmux session wts-x";

/** A repo `api` with one locked worktree `x` on `claude/x`, and a live registered session in it. */
function setup({
  worktreeOptions = {},
  config = {},
}: { worktreeOptions?: WorktreeOptions; config?: Record<string, string> } = {}) {
  const machine = makeMachine();
  const repo = machine.repo({ name: "api", config });
  const worktree = machine.worktree({
    repoName: "api",
    label: "x",
    locked: LOCK,
    ...worktreeOptions,
  });
  machine.live({ name: "wts-x", dir: worktree });
  const repoState = machine.repos.get(repo)!;
  return { machine, repo, worktree, repoState, branch: worktreeOptions.branch ?? "claude/x" };
}

const ghCalls = (machine: Machine) =>
  machine.calls({ command: "gh" }).map((call) => call.args[call.args.indexOf("--head") + 1]);
const forced = (machine: Machine) =>
  machine.git().filter((call) => call.args.includes("--force") || call.args.includes("-f"));

describe("reap", () => {
  it("kills the session, unlocks and removes the worktree, clears its residue and deletes a merged branch", async () => {
    const { machine, worktree, repoState, branch } = setup();
    repoState.merged.add(branch);
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-x"]);
    expect(machine.gitWrites()).toEqual([
      `worktree unlock ${worktree}`,
      `worktree remove ${worktree}`,
      `branch -D ${branch}`,
    ]);
    expect(machine.io.stdout).toMatch(/=> reaped wts-x \(was pid \d+, idle\)/);
    expect(machine.io.stdout).toContain(`     removed worktree ${worktree}`);
    expect(machine.io.stdout).toContain(`     cleared leftover ${worktree}`);
    expect(machine.io.stdout).toContain(
      `     deleted branch ${branch} (merged into the main checkout's HEAD)\n`
    );
    expect(existsSync(worktree)).toBe(false);
    expect(repoState.worktrees).toHaveLength(0);
    expect(repoState.branches.has(branch)).toBe(false);
    expect(ghCalls(machine)).toEqual([]);
  });

  it("ends with the way out when it was run from inside the worktree it removed", async () => {
    const { machine, repo, worktree } = setup();
    const inside = join(worktree, "src");
    mkdirSync(inside);
    expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"], cwd: inside })).toBe(0);
    expect(machine.io.stdout).not.toContain("your shell");
    expect(await machine.sessions({ argv: ["reap", "--label", "x"], cwd: inside })).toBe(0);
    expect(machine.io.stdout).toMatch(/your shell is still in the removed worktree/);
    expect(machine.io.stdout.endsWith(`\ncd ${repo}\n`)).toBe(true);
  });

  it.each([
    { name: "run from elsewhere", dirty: false, isInside: false },
    { name: "the worktree is kept", dirty: true, isInside: true },
  ])("says nothing about the shell when $name", async ({ dirty, isInside }) => {
    const { machine, repo, worktree } = setup({ worktreeOptions: { dirty } });
    const cwd = isInside ? worktree : repo;
    expect(await machine.sessions({ argv: ["reap", "--label", "x"], cwd })).toBe(0);
    expect(machine.io.stdout).not.toContain("your shell");
  });

  it("touches nothing in git when the session cannot be killed", async () => {
    const { machine, worktree, repoState, branch } = setup();
    repoState.merged.add(branch);
    machine.fail.killFor.add("wts-x");
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toContain("tmux kill-session failed for 'wts-x': server is busy");
    expect(machine.gitWrites()).toEqual([]);
    expect(existsSync(worktree)).toBe(true);
  });

  it("keeps a worktree holding an untracked file that the person's git config hides", async () => {
    const { machine, worktree, repoState } = setup({
      worktreeOptions: { untracked: true },
      config: { "status.showUntrackedFiles": "no" },
    });
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(
      `KEPT worktree ${worktree} (uncommitted or untracked work: notes.md)`
    );
    expect(repoState.worktrees).toHaveLength(1);
  });

  it("keeps a worktree holding work, locks it again, and leaves its branch alone", async () => {
    const { machine, worktree, repoState, branch } = setup({ worktreeOptions: { dirty: true } });
    repoState.merged.add(branch);
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(machine.io.stdout).toContain(
      `     KEPT worktree ${worktree} (uncommitted or untracked work: file)`
    );
    expect(machine.io.stdout).toContain(
      `     KEPT branch ${branch} (checked out in the kept worktree)`
    );
    expect(repoState.worktrees[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    expect(repoState.branches.has(branch)).toBe(true);
    expect(machine.gitWrites().filter((write) => write.startsWith("branch"))).toEqual([]);
    expect(existsSync(join(worktree, ".git"))).toBe(true);
  });

  it("keeps a detached worktree whose commit no ref holds, naming the command that saves it", async () => {
    const { machine, worktree, repoState } = setup({ worktreeOptions: { branch: null } });
    const sha = repoState.worktrees[0]!.head.slice(0, 7);
    const why = `(detached at ${sha}, on no branch — \`git -C ${worktree} branch <name> ${sha}\` first`;
    expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
    expect(machine.io.stdout).toContain(`would keep worktree ${worktree} ${why}`);
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(`KEPT worktree ${worktree} ${why}`);
    expect(repoState.worktrees[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    expect(machine.git("worktree", "remove")).toEqual([]);
  });

  it("removes a worktree whose only untracked file is the brief start copied in", async () => {
    const { machine, worktree, repoState } = setup();
    write({ file: join(worktree, ".claude", "session-brief.md"), body: "the task\n" });
    expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
    expect(machine.io.stdout).toContain(`would remove worktree ${worktree}`);
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(`removed worktree ${worktree}`);
    expect(repoState.worktrees).toEqual([]);
  });

  it("keeps the brief, and the worktree, beside other work", async () => {
    const { machine, worktree, repoState } = setup({ worktreeOptions: { dirty: true } });
    const brief = write({
      file: join(worktree, ".claude", "session-brief.md"),
      body: "the task\n",
    });
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(
      `KEPT worktree ${worktree} (uncommitted or untracked work: file)`
    );
    expect(existsSync(brief)).toBe(true);
    expect(repoState.worktrees).toHaveLength(1);
  });

  it("takes a repo kept only for its worktrees off the roster with its last one", async () => {
    const { machine, repo, repoState, branch } = setup();
    repoState.merged.add(branch);
    machine.live({ name: "ps-api", dir: repo });
    expect(await machine.sessions({ argv: ["stop", "--dir", "api"] })).toBe(0);
    // The primary is gone, but the repo stays for its worktree.
    expect(readRoster(machine.config.rosterFile)).toEqual([]);
    expect(readFileSync(machine.config.rosterFile, "utf8")).toContain('"primary":false');
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(readFileSync(machine.config.rosterFile, "utf8")).toBe("");
  });

  it("never passes --force to git, even with --force", async () => {
    const { machine, repoState, branch } = setup({
      worktreeOptions: { dirty: true, branch: "claude/x" },
    });
    repoState.merged.add(branch);
    machine.agents[0]!.status = "busy";
    expect(await machine.sessions({ argv: ["reap", "--label", "x", "--force"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(forced(machine)).toEqual([]);
    expect(repoState.worktrees).toHaveLength(1);
  });

  it("removes an unlocked worktree too — one made before locking, or adopted", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.live({ name: "wts-x", dir: worktree });
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(`removed worktree ${worktree}`);
  });

  describe("the branch", () => {
    it("pushed but unmerged — an open PR's too — is kept: its upstream may since be gone", async () => {
      const { machine, repoState, branch } = setup();
      repoState.upstream.set(branch, `origin/${branch}`);
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
      expect(machine.io.stdout).toContain(
        `would keep branch ${branch} (unmerged commits, no merged PR)`
      );
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toContain(
        `     KEPT branch ${branch} (unmerged commits, no merged PR)`
      );
      expect(repoState.branches.has(branch)).toBe(true);
      expect(
        machine.git("merge-base", "--is-ancestor").map((call) => call.args.at(-1))
      ).not.toContain(`origin/${branch}`);
    });

    it("with no commits of its own past a fresh origin/main, is -D'd without asking gh", async () => {
      const { machine, repoState, branch } = setup();
      repoState.onOrigin.add(branch);
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
      expect(machine.io.stdout).toContain(
        `would delete branch ${branch} (origin/main holds every commit)`
      );
      expect(machine.git("branch", "-D")).toEqual([]);
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
      expect(machine.io.stdout).toContain(
        `     deleted branch ${branch} (origin/main holds every commit)`
      );
      expect(machine.gitWrites()).toContain(`branch -D ${branch}`);
      expect(repoState.branches.has(branch)).toBe(false);
      expect(ghCalls(machine)).toEqual([]);
    });

    it("with unmerged commits and no merged PR, is kept with the reason", async () => {
      const { machine, repoState, branch } = setup();
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toContain(
        `     KEPT branch ${branch} (unmerged commits, no merged PR)`
      );
      expect(repoState.branches.has(branch)).toBe(true);
      expect(machine.git("branch", "-D")).toEqual([]);
      // Looked up under its local name and the name it was pushed under.
      expect(ghCalls(machine)).toEqual(["claude/x", "x"]);
    });

    it("is -D'd when a merged PR's head is its tip", async () => {
      const { machine, repoState, branch } = setup();
      machine.mergedPrs.set("claude/x", ["other", repoState.tips.get(branch)!]);
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toContain(`     deleted branch ${branch} (PR merged)`);
      expect(machine.gitWrites()).toContain(`branch -D ${branch}`);
      expect(machine.git("fetch")).toHaveLength(1);
      expect(repoState.branches.has(branch)).toBe(false);
    });

    it("finds the PR under its pushed name: claude/ off, or the repo's sessions.branchPrefix off", async () => {
      const first = setup();
      first.machine.mergedPrs.set("x", [first.repoState.tips.get(first.branch)!]);
      await first.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(first.machine.io.stdout).toContain("deleted branch claude/x (PR merged)");

      const second = setup({
        worktreeOptions: { branch: "cc/x" },
        config: { "sessions.branchPrefix": "cc/" },
      });
      second.machine.mergedPrs.set("x", [second.repoState.tips.get("cc/x")!]);
      await second.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(ghCalls(second.machine)).toEqual(["cc/x", "x"]);
      expect(second.machine.io.stdout).toContain("deleted branch cc/x (PR merged)");
    });

    it("with commits after the merge, goes only if its touched paths match a fresh origin/main", async () => {
      const landed = setup();
      landed.machine.mergedPrs.set("x", ["older"]);
      landed.repoState.changed.set(landed.branch, ["a.ts", "b.ts"]);
      landed.repoState.landed.add(landed.branch);
      await landed.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(landed.machine.io.stdout).toContain("deleted branch claude/x (PR merged)");
      expect(landed.machine.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
      expect(landed.machine.git("fetch")[0]!.options?.env?.GIT_TERMINAL_PROMPT).toBe("0");
      const quiet = landed.machine.git("diff", "--quiet")[0]!.args;
      expect(quiet).toEqual([
        "diff",
        "--quiet",
        "refs/heads/claude/x",
        "origin/main",
        "--",
        "a.ts",
        "b.ts",
      ]);

      const differs = setup();
      differs.machine.mergedPrs.set("x", ["older"]);
      differs.repoState.changed.set(differs.branch, ["a.ts"]);
      await differs.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(differs.machine.io.stdout).toContain(
        "KEPT branch claude/x (PR merged, but commits after the merge differ from origin/main)"
      );
      expect(differs.repoState.branches.has("claude/x")).toBe(true);

      const nothing = setup();
      nothing.machine.mergedPrs.set("x", ["older"]);
      await nothing.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(nothing.machine.io.stdout).toContain("deleted branch claude/x (PR merged)");

      const noBase = setup();
      noBase.machine.mergedPrs.set("x", ["older"]);
      noBase.machine.fail.mergeBase = true;
      await noBase.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(noBase.machine.io.stdout).toContain(
        "KEPT branch claude/x (PR merged, but no merge base with origin/main)"
      );
    });

    it("compares every path under its real name, a renamed file's old one included", async () => {
      const { machine, repoState, branch } = setup();
      machine.mergedPrs.set("x", ["older"]);
      repoState.changed.set(branch, ["docs/café.md"]);
      await machine.sessions({ argv: ["reap", "--label", "x"] });
      const listing = machine.git("diff", "--name-only")[0]!.args;
      expect(listing).toEqual(expect.arrayContaining(["-z", "--no-renames"]));
      expect(machine.git("diff", "--quiet")[0]!.args.at(-1)).toBe("docs/café.md");
    });

    it("is kept when git cannot list what it changed", async () => {
      const { machine, repoState, branch } = setup();
      machine.mergedPrs.set("x", ["older"]);
      machine.fail.changedPaths = true;
      await machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(machine.io.stdout).toContain(
        "KEPT branch claude/x (PR merged, but git cannot list the files it changed)"
      );
      expect(repoState.branches.has(branch)).toBe(true);
    });

    it("is kept, saying why, when gh is missing or fails", async () => {
      const missing = setup();
      missing.machine.fail.gh = "missing";
      await missing.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(missing.machine.io.stdout).toContain(
        "KEPT branch claude/x (unmerged commits; gh unavailable to check for a merged PR)"
      );
      const failed = setup();
      failed.machine.fail.gh = "error";
      await failed.machine.sessions({ argv: ["reap", "--label", "x"] });
      expect(failed.machine.io.stdout).toContain(
        "KEPT branch claude/x (unmerged commits; gh pr list failed)"
      );
      expect(failed.repoState.branches.has("claude/x")).toBe(true);
    });

    it("ending -review always stays, merged or not", async () => {
      const { machine, repoState, worktree } = setup({
        worktreeOptions: { branch: "feat-api-review" },
      });
      repoState.merged.add("feat-api-review");
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toContain(`removed worktree ${worktree}`);
      expect(machine.io.stdout).toContain(
        "KEPT branch feat-api-review (review branches stay local)"
      );
      expect(repoState.branches.has("feat-api-review")).toBe(true);
      expect(machine.git("branch")).toEqual([]);
    });

    it("of a detached worktree is not looked for, once some ref holds its commit", async () => {
      const { machine, worktree, repoState } = setup({ worktreeOptions: { branch: null } });
      machine.heldBy.set(worktree, "claude/x");
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toMatch(
        /detached at \w{7}, which claude\/x holds — no branch to delete/
      );
      expect(repoState.worktrees).toEqual([]);
      expect(machine.git("branch")).toEqual([]);
      expect(machine.calls({ command: "gh" })).toEqual([]);
    });
  });

  it("skips busy and unregistered sessions without --force, touching nothing, and exits 1", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({
      name: "wts-busy",
      dir: machine.worktree({ repoName: "api", label: "busy" }),
      agent: { status: "busy" },
    });
    machine.live({
      name: "wts-new",
      dir: machine.worktree({ repoName: "api", label: "new" }),
      agent: { registered: false },
    });
    expect(await machine.sessions({ argv: ["reap", "--label", "busy"] })).toBe(1);
    expect(machine.io.stderr).toContain("SKIP wts-busy — status busy (mid-task); pass --force");
    expect(await machine.sessions({ argv: ["reap", "--label", "new"] })).toBe(1);
    expect(machine.io.stderr).toContain("SKIP wts-new — not registered yet");
    expect(machine.kills()).toEqual([]);
    expect(machine.gitWrites()).toEqual([]);
    expect(await machine.sessions({ argv: ["reap", "--label", "busy", "--force"] })).toBe(0);
    expect(await machine.sessions({ argv: ["reap", "--label", "new", "--force"] })).toBe(0);
    expect(machine.kills()).toHaveLength(2);
  });

  it("with its session idle, still refuses a worktree another session is in, even with --force", async () => {
    const desk = setup();
    desk.machine.agents.push({ pid: 9001, cwd: desk.worktree, status: "idle", name: "Desk" });
    expect(await desk.machine.sessions({ argv: ["reap", "--label", "x", "--force"] })).toBe(1);
    expect(desk.machine.io.stderr).toContain(
      `SKIP ${desk.worktree} — claude is running in it (pid 9001, Desk), not as a wts- session; close it first`
    );
    expect(desk.machine.kills()).toEqual([]);
    expect(desk.machine.gitWrites()).toEqual([]);

    const other = setup();
    other.machine.tmux.set("scratch", { pid: "9002", dir: other.worktree, argv: ["claude"] });
    expect(await other.machine.sessions({ argv: ["reap", "--label", "x", "--force"] })).toBe(1);
    expect(other.machine.io.stderr).toContain("tmux session scratch");
    expect(other.machine.kills()).toEqual([]);
    expect(other.machine.gitWrites()).toEqual([]);
  });

  it("kills a session in a main checkout but leaves the checkout alone", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    machine.live({ name: "wts-odd", dir: repo });
    expect(await machine.sessions({ argv: ["reap", "--label", "odd"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(machine.io.stdout).toContain(`${repo} is not a linked worktree — left alone`);
    expect(machine.gitWrites()).toEqual([]);
    expect(existsSync(join(repo, ".git"))).toBe(true);
  });

  it("kills a session whose worktree is already gone, and touches nothing else", async () => {
    const { machine, worktree } = setup();
    rmSync(worktree, { recursive: true });
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(machine.io.stdout).toContain(
      `worktree already gone at ${worktree} — nothing else touched`
    );
    expect(machine.gitWrites()).toEqual([]);
  });

  it("a label with no session is a note", async () => {
    const machine = makeMachine();
    expect(await machine.sessions({ argv: ["reap", "--label", "nope"] })).toBe(0);
    expect(machine.io.stdout).toContain(
      "nothing to reap for 'nope': no session wts-nope, and no worktree by that label"
    );
  });

  describe("a worktree with no session", () => {
    /** `api` with an unlocked-by-reboot worktree `x` and nothing running anywhere. */
    function idle(worktreeOptions: WorktreeOptions = {}) {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      const worktree = machine.worktree({
        repoName: "api",
        label: "x",
        locked: LOCK,
        ...worktreeOptions,
      });
      return { machine, repo, worktree, repoState: machine.repos.get(repo)! };
    }

    it("is reaped by label across every repo, with nothing to kill", async () => {
      const { machine, worktree, repoState } = idle();
      repoState.merged.add("claude/x");
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.kills()).toEqual([]);
      expect(machine.io.stdout).toContain("=> reaping worktree x (no session running)");
      expect(machine.gitWrites()).toEqual([
        `worktree unlock ${worktree}`,
        `worktree remove ${worktree}`,
        "branch -D claude/x",
      ]);
      expect(repoState.worktrees).toHaveLength(0);
    });

    it("is found by --dir with label or directory name, or by --path", async () => {
      for (const argv of [
        ["reap", "--dir", "api", "--label", "x"],
        ["reap", "--label", "x"],
        ["reap", "--path", ".claude/worktrees/x"],
      ]) {
        const { machine, repo, repoState } = idle({ branch: "PROJ-1-thing" });
        repoState.merged.add("PROJ-1-thing");
        // `x` is the directory; the branch gives the label PROJ-1-thing. Both name it.
        expect(await machine.sessions({ argv, cwd: repo })).toBe(0);
        expect(repoState.worktrees).toHaveLength(0);
      }
      const byBranch = idle({ branch: "PROJ-1-thing" });
      expect(await byBranch.machine.sessions({ argv: ["reap", "--label", "PROJ-1-thing"] })).toBe(
        0
      );
      expect(byBranch.repoState.worktrees).toHaveLength(0);
    });

    it("refuses a label two repos share, and one a named --dir lacks", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      machine.repo({ name: "web" });
      machine.worktree({ repoName: "api", label: "x" });
      machine.worktree({ repoName: "web", label: "x" });
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(1);
      expect(machine.io.stderr).toMatch(
        /--label x names 2 worktrees .* add --dir, or name one with --path/
      );
      expect(machine.gitWrites()).toEqual([]);
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "--dir", "web"] })).toBe(0);
      expect(machine.repos.get(join(machine.root, "web"))!.worktrees).toHaveLength(0);
      expect(machine.repos.get(join(machine.root, "api"))!.worktrees).toHaveLength(1);
      expect(await machine.sessions({ argv: ["reap", "--label", "nope", "--dir", "api"] })).toBe(1);
      expect(machine.io.stderr).toContain("no session wts-nope and no worktree 'nope' in api");
    });

    it("refuses one a claude it does not own is running in — a Desktop pane, or a stranger's tmux", async () => {
      const desk = idle();
      desk.machine.agents.push({ pid: 9001, cwd: desk.worktree, status: "idle", name: "Desk" });
      expect(await desk.machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(1);
      expect(desk.machine.io.stderr).toContain(
        `SKIP ${desk.worktree} — claude is running in it (pid 9001, Desk), not as a wts- session; close it first`
      );
      expect(desk.machine.gitWrites()).toEqual([]);

      const other = idle();
      other.machine.tmux.set("scratch", { pid: "9002", dir: other.worktree, argv: ["claude"] });
      expect(await other.machine.sessions({ argv: ["reap", "--label", "x", "--force"] })).toBe(1);
      expect(other.machine.io.stderr).toContain("tmux session scratch");
      expect(other.machine.kills()).toEqual([]);
      expect(other.machine.gitWrites()).toEqual([]);
    });

    it("named by --path, still goes through the session checks when a wts- session of another name runs in it", async () => {
      const { machine, worktree, repo } = idle();
      machine.live({ name: "wts-renamed", dir: worktree, agent: { status: "busy" } });
      expect(await machine.sessions({ argv: ["reap", "--path", worktree], cwd: repo })).toBe(1);
      expect(machine.io.stderr).toContain("SKIP wts-renamed — status busy");
      expect(
        await machine.sessions({ argv: ["reap", "--path", worktree, "--force"], cwd: repo })
      ).toBe(0);
      expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-renamed"]);
    });

    it("holding work, is kept and locked under its label's session name", async () => {
      const { machine, repoState } = idle({ dirty: true, locked: undefined });
      expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
      expect(machine.io.stdout).toContain("KEPT worktree");
      expect(repoState.worktrees[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    });

    it("dry run changes nothing but the record of origin it judges by", async () => {
      const { machine, worktree } = idle();
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
      expect(machine.io.stdout).toContain("=> would reap worktree x (no session running)");
      expect(machine.io.stdout).toContain(`would remove worktree ${worktree}`);
      expect(machine.gitWrites()).toEqual(["fetch --quiet origin main"]);
    });
  });

  it("never touches residue with no .git link: git would answer for the repo above it", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    const gone = machine.worktree({ repoName: "api", label: "x", residue: true });
    writeFileSync(join(gone, "notes.txt"), "unsaved");
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toContain(
      `${gone} has no .git link — git no longer tracks its files`
    );
    expect(machine.gitWrites()).toEqual([]);
    expect(existsSync(join(gone, "notes.txt"))).toBe(true);
    machine.live({ name: "wts-x", dir: gone });
    expect(await machine.sessions({ argv: ["reap", "--label", "x"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
    expect(machine.gitWrites()).toEqual([]);
    expect(existsSync(join(gone, "notes.txt"))).toBe(true);
    expect(existsSync(join(repo, ".git"))).toBe(true);
  });

  describe("dry run", () => {
    it("names the session, the worktree and the branch, and changes nothing", async () => {
      const { machine, worktree, repoState, branch } = setup();
      repoState.merged.add(branch);
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "-n"] })).toBe(0);
      expect(machine.io.stdout).toMatch(/=> would reap wts-x \(pid \d+, idle\)/);
      expect(machine.io.stdout).toContain(`     would remove worktree ${worktree}`);
      expect(machine.io.stdout).toContain(
        `     would delete branch ${branch} (merged into the main checkout's HEAD)`
      );
      expect(machine.kills()).toEqual([]);
      expect(machine.gitWrites()).toEqual([]);
      expect(repoState.worktrees[0]!.locked).toBe(LOCK);
    });

    it("says what each guard would keep, and fetches to judge a merged PR", async () => {
      const dirty = setup({ worktreeOptions: { dirty: true } });
      await dirty.machine.sessions({ argv: ["reap", "--label", "x", "-n"] });
      expect(dirty.machine.io.stdout).toContain("would keep worktree");
      expect(dirty.machine.io.stdout).toContain(
        "would keep branch claude/x (checked out in the kept worktree)"
      );

      const unmerged = setup();
      await unmerged.machine.sessions({ argv: ["reap", "--label", "x", "-n"] });
      expect(unmerged.machine.io.stdout).toContain(
        "would keep branch claude/x (unmerged commits, no merged PR)"
      );

      const pr = setup();
      pr.machine.mergedPrs.set("x", ["older"]);
      pr.repoState.changed.set(pr.branch, ["a.ts"]);
      pr.repoState.landed.add(pr.branch);
      await pr.machine.sessions({ argv: ["reap", "--label", "x", "-n"] });
      expect(pr.machine.io.stdout).toContain("would delete branch claude/x (PR merged)");
      expect(pr.machine.gitWrites()).toEqual(["fetch --quiet origin main"]);

      const review = setup({ worktreeOptions: { branch: "y-review" } });
      await review.machine.sessions({ argv: ["reap", "--label", "x", "-n"] });
      expect(review.machine.io.stdout).toContain(
        "would keep branch y-review (review branches stay local)"
      );
    });
  });

  describe("refuses", () => {
    it("more than one worktree named, whatever the flags", async () => {
      const { machine, worktree } = setup();
      machine.worktree({ repoName: "api", label: "y" });
      for (const argv of [
        ["--label", "x", "--label", "y"],
        ["--path", worktree, "--path", `${worktree}/../y`],
      ]) {
        for (const flags of [[], ["-n"], ["--delete-branch"]]) {
          expect(await machine.sessions({ argv: ["reap", ...argv, ...flags] })).toBe(1);
          expect(machine.io.stderr).toContain("reap: takes one worktree at a time");
        }
      }
      expect(machine.kills()).toEqual([]);
      expect(machine.gitWrites()).toEqual([]);
    });

    it("--all, naming stop --all as the sweep that keeps worktrees", async () => {
      const { machine } = setup();
      expect(await machine.sessions({ argv: ["reap", "--all"] })).toBe(1);
      expect(machine.io.stderr).toMatch(
        /reap: takes one --label or --path, not --all .* `sessions stop --all`/
      );
      expect(machine.kills()).toEqual([]);
    });

    it("no --label, a --dir alone, --kind, --path, and args after --", async () => {
      const { machine } = setup();
      for (const argv of [
        ["reap"],
        ["reap", "--dir", "api"],
        ["reap", "--label", "x", "--kind", "worktree"],
        ["reap", "--path", "/tmp/x"],
        ["reap", "--label", "x", "--path", "/tmp/x"],
        ["reap", "--label", "x", "--", "--model", "opus"],
      ]) {
        expect(await machine.sessions({ argv })).toBe(1);
        expect(machine.io.stderr).toMatch(/^sessions: /);
      }
      expect(machine.kills()).toEqual([]);
    });

    it("a label spelled with its prefix, and a --dir the session's worktree is not in", async () => {
      const { machine } = setup();
      machine.repo({ name: "web" });
      expect(await machine.sessions({ argv: ["reap", "--label", "wts-x"] })).toBe(1);
      expect(machine.io.stderr).toContain(
        "--label takes the label without its prefix — 'x', not 'wts-x'"
      );
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "--dir", "web"] })).toBe(1);
      expect(machine.io.stderr).toContain("wts-x is not a worktree of web");
      expect(await machine.sessions({ argv: ["reap", "--label", "x", "--dir", "api"] })).toBe(0);
      expect(machine.kills()).toHaveLength(1);
    });

    it("can never reach a ps- session", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.live({ name: "ps-api", dir: repo });
      expect(await machine.sessions({ argv: ["reap", "--label", "api"] })).toBe(0);
      expect(machine.io.stdout).toContain("nothing to reap for 'api'");
      expect(machine.kills()).toEqual([]);
      expect(machine.tmux.has("ps-api")).toBe(true);
    });
  });
});
