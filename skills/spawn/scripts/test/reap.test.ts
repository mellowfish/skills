import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readRoster } from "../lib/roster.ts";
import { write } from "./helpers.ts";
import { type Machine, machine } from "./machine.ts";

const LOCK = "worktree-session: live tmux session wts-x";

/** A repo `api` with one locked worktree `x` on `claude/x`, and a live registered session in it. */
function setup(w: Parameters<Machine["worktree"]>[2] = {}, config: Record<string, string> = {}) {
  const m = machine();
  const repo = m.repo("api", config);
  const wt = m.worktree("api", "x", { locked: LOCK, ...w });
  m.live("wts-x", wt);
  const r = m.repos.get(repo)!;
  return { m, repo, wt, r, br: w.branch ?? "claude/x" };
}

const ghCalls = (m: Machine) => m.calls("gh").map((c) => c.args[c.args.indexOf("--head") + 1]);
const forced = (m: Machine) =>
  m.git().filter((c) => c.args.includes("--force") || c.args.includes("-f"));

describe("reap", () => {
  it("kills the session, unlocks and removes the worktree, clears its residue and deletes a merged branch", async () => {
    const { m, wt, r, br } = setup();
    r.merged.add(br);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-x"]);
    expect(m.gitWrites()).toEqual([
      `worktree unlock ${wt}`,
      `worktree remove ${wt}`,
      `branch -D ${br}`,
    ]);
    expect(m.io.stdout).toMatch(/=> reaped wts-x \(was pid \d+, idle\)/);
    expect(m.io.stdout).toContain(`     removed worktree ${wt}`);
    expect(m.io.stdout).toContain(`     cleared leftover ${wt}`);
    expect(m.io.stdout).toContain(
      `     deleted branch ${br} (merged into the main checkout's HEAD)\n`
    );
    expect(fs.existsSync(wt)).toBe(false);
    expect(r.wts).toHaveLength(0);
    expect(r.branches.has(br)).toBe(false);
    expect(ghCalls(m)).toEqual([]);
  });

  it("keeps a worktree holding work, locks it again, and leaves its branch alone", async () => {
    const { m, wt, r, br } = setup({ dirty: true });
    r.merged.add(br);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(m.io.stdout).toContain(`     KEPT worktree ${wt} (uncommitted or untracked work: file)`);
    expect(m.io.stdout).toContain(`     KEPT branch ${br} (checked out in the kept worktree)`);
    expect(r.wts[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    expect(r.branches.has(br)).toBe(true);
    expect(m.gitWrites().filter((w) => w.startsWith("branch"))).toEqual([]);
    expect(fs.existsSync(path.join(wt, ".git"))).toBe(true);
  });

  it("keeps a detached worktree whose commit no ref holds, naming the command that saves it", async () => {
    const { m, wt, r } = setup({ branch: null });
    const sha = r.wts[0]!.head.slice(0, 7);
    const why = `(detached at ${sha}, on no branch — \`git -C ${wt} branch <name> ${sha}\` first`;
    expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
    expect(m.io.stdout).toContain(`would keep worktree ${wt} ${why}`);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toContain(`KEPT worktree ${wt} ${why}`);
    expect(r.wts[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    expect(m.git("worktree", "remove")).toEqual([]);
  });

  it("removes a worktree whose only untracked file is the brief start copied in", async () => {
    const { m, wt, r } = setup();
    write(path.join(wt, ".claude", "session-brief.md"), "the task\n");
    expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
    expect(m.io.stdout).toContain(`would remove worktree ${wt}`);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toContain(`removed worktree ${wt}`);
    expect(r.wts).toEqual([]);
  });

  it("keeps the brief, and the worktree, beside other work", async () => {
    const { m, wt, r } = setup({ dirty: true });
    const brief = write(path.join(wt, ".claude", "session-brief.md"), "the task\n");
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toContain(`KEPT worktree ${wt} (uncommitted or untracked work: file)`);
    expect(fs.existsSync(brief)).toBe(true);
    expect(r.wts).toHaveLength(1);
  });

  it("takes a repo kept only for its worktrees off the roster with its last one", async () => {
    const { m, repo, r, br } = setup();
    r.merged.add(br);
    m.live("ps-api", repo);
    expect(await m.sessions(["stop", "--dir", "api"])).toBe(0);
    // The primary is gone, but the repo stays for its worktree.
    expect(readRoster(m.cfg.rosterFile)).toEqual([]);
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toContain('"primary":false');
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toBe("");
  });

  it("never passes --force to git, even with --force", async () => {
    const { m, r, br } = setup({ dirty: true, branch: "claude/x" });
    r.merged.add(br);
    m.agents[0]!.status = "busy";
    expect(await m.sessions(["reap", "--label", "x", "--force"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(forced(m)).toEqual([]);
    expect(r.wts).toHaveLength(1);
  });

  it("removes an unlocked worktree too — one made before locking, or adopted", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "x");
    m.live("wts-x", wt);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toContain(`removed worktree ${wt}`);
  });

  describe("the branch", () => {
    it("pushed but unmerged — an open PR's too — is kept: its upstream may since be gone", async () => {
      const { m, r, br } = setup();
      r.upstream.set(br, `origin/${br}`);
      expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
      expect(m.io.stdout).toContain(`would keep branch ${br} (unmerged commits, no merged PR)`);
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toContain(`     KEPT branch ${br} (unmerged commits, no merged PR)`);
      expect(r.branches.has(br)).toBe(true);
      expect(m.git("merge-base", "--is-ancestor").map((c) => c.args.at(-1))).not.toContain(
        `origin/${br}`
      );
    });

    it("with no commits of its own past a fresh origin/main, is -D'd without asking gh", async () => {
      const { m, r, br } = setup();
      r.onOrigin.add(br);
      expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
      expect(m.io.stdout).toContain(`would delete branch ${br} (origin/main holds every commit)`);
      expect(m.git("branch", "-D")).toEqual([]);
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
      expect(m.io.stdout).toContain(`     deleted branch ${br} (origin/main holds every commit)`);
      expect(m.gitWrites()).toContain(`branch -D ${br}`);
      expect(r.branches.has(br)).toBe(false);
      expect(ghCalls(m)).toEqual([]);
    });

    it("with unmerged commits and no merged PR, is kept with the reason", async () => {
      const { m, r, br } = setup();
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toContain(`     KEPT branch ${br} (unmerged commits, no merged PR)`);
      expect(r.branches.has(br)).toBe(true);
      expect(m.git("branch", "-D")).toEqual([]);
      // Looked up under its local name and the name it was pushed under.
      expect(ghCalls(m)).toEqual(["claude/x", "x"]);
    });

    it("is -D'd when a merged PR's head is its tip", async () => {
      const { m, r, br } = setup();
      m.mergedPrs.set("claude/x", ["other", r.tips.get(br)!]);
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toContain(`     deleted branch ${br} (PR merged)`);
      expect(m.gitWrites()).toContain(`branch -D ${br}`);
      expect(m.git("fetch")).toHaveLength(1);
      expect(r.branches.has(br)).toBe(false);
    });

    it("finds the PR under its pushed name: claude/ off, or the repo's sessions.branchPrefix off", async () => {
      const a = setup();
      a.m.mergedPrs.set("x", [a.r.tips.get(a.br)!]);
      await a.m.sessions(["reap", "--label", "x"]);
      expect(a.m.io.stdout).toContain("deleted branch claude/x (PR merged)");

      const b = setup({ branch: "cc/x" }, { "sessions.branchPrefix": "cc/" });
      b.m.mergedPrs.set("x", [b.r.tips.get("cc/x")!]);
      await b.m.sessions(["reap", "--label", "x"]);
      expect(ghCalls(b.m)).toEqual(["cc/x", "x"]);
      expect(b.m.io.stdout).toContain("deleted branch cc/x (PR merged)");
    });

    it("with commits after the merge, goes only if its touched paths match a fresh origin/main", async () => {
      const landed = setup();
      landed.m.mergedPrs.set("x", ["older"]);
      landed.r.changed.set(landed.br, ["a.ts", "b.ts"]);
      landed.r.landed.add(landed.br);
      await landed.m.sessions(["reap", "--label", "x"]);
      expect(landed.m.io.stdout).toContain("deleted branch claude/x (PR merged)");
      expect(landed.m.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
      expect(landed.m.git("fetch")[0]!.opts?.env?.GIT_TERMINAL_PROMPT).toBe("0");
      const quiet = landed.m.git("diff", "--quiet")[0]!.args;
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
      differs.m.mergedPrs.set("x", ["older"]);
      differs.r.changed.set(differs.br, ["a.ts"]);
      await differs.m.sessions(["reap", "--label", "x"]);
      expect(differs.m.io.stdout).toContain(
        "KEPT branch claude/x (PR merged, but commits after the merge differ from origin/main)"
      );
      expect(differs.r.branches.has("claude/x")).toBe(true);

      const nothing = setup();
      nothing.m.mergedPrs.set("x", ["older"]);
      await nothing.m.sessions(["reap", "--label", "x"]);
      expect(nothing.m.io.stdout).toContain("deleted branch claude/x (PR merged)");

      const noBase = setup();
      noBase.m.mergedPrs.set("x", ["older"]);
      noBase.m.fail.mergeBase = true;
      await noBase.m.sessions(["reap", "--label", "x"]);
      expect(noBase.m.io.stdout).toContain(
        "KEPT branch claude/x (PR merged, but no merge base with origin/main)"
      );
    });

    it("is kept, saying why, when gh is missing or fails", async () => {
      const missing = setup();
      missing.m.fail.gh = "missing";
      await missing.m.sessions(["reap", "--label", "x"]);
      expect(missing.m.io.stdout).toContain(
        "KEPT branch claude/x (unmerged commits; gh unavailable to check for a merged PR)"
      );
      const failed = setup();
      failed.m.fail.gh = "error";
      await failed.m.sessions(["reap", "--label", "x"]);
      expect(failed.m.io.stdout).toContain(
        "KEPT branch claude/x (unmerged commits; gh pr list failed)"
      );
      expect(failed.r.branches.has("claude/x")).toBe(true);
    });

    it("ending -review always stays, merged or not", async () => {
      const { m, r, wt } = setup({ branch: "feat-api-review" });
      r.merged.add("feat-api-review");
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toContain(`removed worktree ${wt}`);
      expect(m.io.stdout).toContain("KEPT branch feat-api-review (review branches stay local)");
      expect(r.branches.has("feat-api-review")).toBe(true);
      expect(m.git("branch")).toEqual([]);
    });

    it("of a detached worktree is not looked for, once some ref holds its commit", async () => {
      const { m, wt, r } = setup({ branch: null });
      m.heldBy.set(wt, "claude/x");
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toMatch(/detached at \w{7}, which claude\/x holds — no branch to delete/);
      expect(r.wts).toEqual([]);
      expect(m.git("branch")).toEqual([]);
      expect(m.calls("gh")).toEqual([]);
    });
  });

  it("skips busy and unregistered sessions without --force, touching nothing, and exits 1", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-busy", m.worktree("api", "busy"), { status: "busy" });
    m.live("wts-new", m.worktree("api", "new"), { registered: false });
    expect(await m.sessions(["reap", "--label", "busy"])).toBe(1);
    expect(m.io.stderr).toContain("SKIP wts-busy — status busy (mid-task); pass --force");
    expect(await m.sessions(["reap", "--label", "new"])).toBe(1);
    expect(m.io.stderr).toContain("SKIP wts-new — not registered yet");
    expect(m.kills()).toEqual([]);
    expect(m.gitWrites()).toEqual([]);
    expect(await m.sessions(["reap", "--label", "busy", "--force"])).toBe(0);
    expect(await m.sessions(["reap", "--label", "new", "--force"])).toBe(0);
    expect(m.kills()).toHaveLength(2);
  });

  it("with its session idle, still refuses a worktree another session is in, even with --force", async () => {
    const desk = setup();
    desk.m.agents.push({ pid: 9001, cwd: desk.wt, status: "idle", name: "Desk" });
    expect(await desk.m.sessions(["reap", "--label", "x", "--force"])).toBe(1);
    expect(desk.m.io.stderr).toContain(
      `SKIP ${desk.wt} — claude is running in it (pid 9001, Desk), not as a wts- session; close it first`
    );
    expect(desk.m.kills()).toEqual([]);
    expect(desk.m.gitWrites()).toEqual([]);

    const other = setup();
    other.m.tmux.set("scratch", { pid: "9002", dir: other.wt, argv: ["claude"] });
    expect(await other.m.sessions(["reap", "--label", "x", "--force"])).toBe(1);
    expect(other.m.io.stderr).toContain("tmux session scratch");
    expect(other.m.kills()).toEqual([]);
    expect(other.m.gitWrites()).toEqual([]);
  });

  it("kills a session in a main checkout but leaves the checkout alone", async () => {
    const m = machine();
    const repo = m.repo("api");
    m.live("wts-odd", repo);
    expect(await m.sessions(["reap", "--label", "odd"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(m.io.stdout).toContain(`${repo} is not a linked worktree — left alone`);
    expect(m.gitWrites()).toEqual([]);
    expect(fs.existsSync(path.join(repo, ".git"))).toBe(true);
  });

  it("kills a session whose worktree is already gone, and touches nothing else", async () => {
    const { m, wt } = setup();
    fs.rmSync(wt, { recursive: true });
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(m.io.stdout).toContain(`worktree already gone at ${wt} — nothing else touched`);
    expect(m.gitWrites()).toEqual([]);
  });

  it("a label with no session is a note", async () => {
    const m = machine();
    expect(await m.sessions(["reap", "--label", "nope"])).toBe(0);
    expect(m.io.stdout).toContain(
      "nothing to reap for 'nope': no session wts-nope, and no worktree by that label"
    );
  });

  describe("a worktree with no session", () => {
    /** `api` with an unlocked-by-reboot worktree `x` and nothing running anywhere. */
    function idle(w: Parameters<Machine["worktree"]>[2] = {}) {
      const m = machine();
      const repo = m.repo("api");
      const wt = m.worktree("api", "x", { locked: LOCK, ...w });
      return { m, repo, wt, r: m.repos.get(repo)! };
    }

    it("is reaped by label across every repo, with nothing to kill", async () => {
      const { m, wt, r } = idle();
      r.merged.add("claude/x");
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.kills()).toEqual([]);
      expect(m.io.stdout).toContain("=> reaping worktree x (no session running)");
      expect(m.gitWrites()).toEqual([
        `worktree unlock ${wt}`,
        `worktree remove ${wt}`,
        "branch -D claude/x",
      ]);
      expect(r.wts).toHaveLength(0);
    });

    it("is found by --dir with label or directory name, or by --path", async () => {
      for (const argv of [
        ["reap", "--dir", "api", "--label", "x"],
        ["reap", "--label", "x"],
        ["reap", "--path", ".claude/worktrees/x"],
      ]) {
        const { m, repo, r } = idle({ branch: "PROJ-1-thing" });
        r.merged.add("PROJ-1-thing");
        // `x` is the directory; the branch gives the label PROJ-1-thing. Both name it.
        expect(await m.sessions(argv, repo)).toBe(0);
        expect(r.wts).toHaveLength(0);
      }
      const byBranch = idle({ branch: "PROJ-1-thing" });
      expect(await byBranch.m.sessions(["reap", "--label", "PROJ-1-thing"])).toBe(0);
      expect(byBranch.r.wts).toHaveLength(0);
    });

    it("refuses a label two repos share, and one a named --dir lacks", async () => {
      const m = machine();
      m.repo("api");
      m.repo("web");
      m.worktree("api", "x");
      m.worktree("web", "x");
      expect(await m.sessions(["reap", "--label", "x"])).toBe(1);
      expect(m.io.stderr).toMatch(
        /--label x names 2 worktrees .* add --dir, or name one with --path/
      );
      expect(m.gitWrites()).toEqual([]);
      expect(await m.sessions(["reap", "--label", "x", "--dir", "web"])).toBe(0);
      expect(m.repos.get(path.join(m.root, "web"))!.wts).toHaveLength(0);
      expect(m.repos.get(path.join(m.root, "api"))!.wts).toHaveLength(1);
      expect(await m.sessions(["reap", "--label", "nope", "--dir", "api"])).toBe(1);
      expect(m.io.stderr).toContain("no session wts-nope and no worktree 'nope' in api");
    });

    it("refuses one a claude it does not own is running in — a Desktop pane, or a stranger's tmux", async () => {
      const desk = idle();
      desk.m.agents.push({ pid: 9001, cwd: desk.wt, status: "idle", name: "Desk" });
      expect(await desk.m.sessions(["reap", "--label", "x"])).toBe(1);
      expect(desk.m.io.stderr).toContain(
        `SKIP ${desk.wt} — claude is running in it (pid 9001, Desk), not as a wts- session; close it first`
      );
      expect(desk.m.gitWrites()).toEqual([]);

      const other = idle();
      other.m.tmux.set("scratch", { pid: "9002", dir: other.wt, argv: ["claude"] });
      expect(await other.m.sessions(["reap", "--label", "x", "--force"])).toBe(1);
      expect(other.m.io.stderr).toContain("tmux session scratch");
      expect(other.m.kills()).toEqual([]);
      expect(other.m.gitWrites()).toEqual([]);
    });

    it("named by --path, still goes through the session checks when a wts- session of another name runs in it", async () => {
      const { m, wt, repo } = idle();
      m.live("wts-renamed", wt, { status: "busy" });
      expect(await m.sessions(["reap", "--path", wt], repo)).toBe(1);
      expect(m.io.stderr).toContain("SKIP wts-renamed — status busy");
      expect(await m.sessions(["reap", "--path", wt, "--force"], repo)).toBe(0);
      expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-renamed"]);
    });

    it("holding work, is kept and locked under its label's session name", async () => {
      const { m, r } = idle({ dirty: true, locked: undefined });
      expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
      expect(m.io.stdout).toContain("KEPT worktree");
      expect(r.wts[0]!.locked).toBe(`${LOCK} (reaped, worktree kept)`);
    });

    it("dry run changes nothing but the record of origin it judges by", async () => {
      const { m, wt } = idle();
      expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
      expect(m.io.stdout).toContain("=> would reap worktree x (no session running)");
      expect(m.io.stdout).toContain(`would remove worktree ${wt}`);
      expect(m.gitWrites()).toEqual(["fetch --quiet origin main"]);
    });
  });

  it("never touches residue with no .git link: git would answer for the repo above it", async () => {
    const m = machine();
    const repo = m.repo("api");
    const gone = m.worktree("api", "x", { residue: true });
    fs.writeFileSync(path.join(gone, "notes.txt"), "unsaved");
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toContain(`${gone} has no .git link — git no longer tracks its files`);
    expect(m.gitWrites()).toEqual([]);
    expect(fs.existsSync(path.join(gone, "notes.txt"))).toBe(true);
    m.live("wts-x", gone);
    expect(await m.sessions(["reap", "--label", "x"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
    expect(m.gitWrites()).toEqual([]);
    expect(fs.existsSync(path.join(gone, "notes.txt"))).toBe(true);
    expect(fs.existsSync(path.join(repo, ".git"))).toBe(true);
  });

  describe("dry run", () => {
    it("names the session, the worktree and the branch, and changes nothing", async () => {
      const { m, wt, r, br } = setup();
      r.merged.add(br);
      expect(await m.sessions(["reap", "--label", "x", "-n"])).toBe(0);
      expect(m.io.stdout).toMatch(/=> would reap wts-x \(pid \d+, idle\)/);
      expect(m.io.stdout).toContain(`     would remove worktree ${wt}`);
      expect(m.io.stdout).toContain(
        `     would delete branch ${br} (merged into the main checkout's HEAD)`
      );
      expect(m.kills()).toEqual([]);
      expect(m.gitWrites()).toEqual([]);
      expect(r.wts[0]!.locked).toBe(LOCK);
    });

    it("says what each guard would keep, and fetches to judge a merged PR", async () => {
      const dirty = setup({ dirty: true });
      await dirty.m.sessions(["reap", "--label", "x", "-n"]);
      expect(dirty.m.io.stdout).toContain("would keep worktree");
      expect(dirty.m.io.stdout).toContain(
        "would keep branch claude/x (checked out in the kept worktree)"
      );

      const unmerged = setup();
      await unmerged.m.sessions(["reap", "--label", "x", "-n"]);
      expect(unmerged.m.io.stdout).toContain(
        "would keep branch claude/x (unmerged commits, no merged PR)"
      );

      const pr = setup();
      pr.m.mergedPrs.set("x", ["older"]);
      pr.r.changed.set(pr.br, ["a.ts"]);
      pr.r.landed.add(pr.br);
      await pr.m.sessions(["reap", "--label", "x", "-n"]);
      expect(pr.m.io.stdout).toContain("would delete branch claude/x (PR merged)");
      expect(pr.m.gitWrites()).toEqual(["fetch --quiet origin main"]);

      const review = setup({ branch: "y-review" });
      await review.m.sessions(["reap", "--label", "x", "-n"]);
      expect(review.m.io.stdout).toContain(
        "would keep branch y-review (review branches stay local)"
      );
    });
  });

  describe("refuses", () => {
    it("more than one worktree named, whatever the flags", async () => {
      const { m, wt } = setup();
      m.worktree("api", "y");
      for (const argv of [
        ["--label", "x", "--label", "y"],
        ["--path", wt, "--path", `${wt}/../y`],
      ]) {
        for (const flags of [[], ["-n"], ["--delete-branch"]]) {
          expect(await m.sessions(["reap", ...argv, ...flags])).toBe(1);
          expect(m.io.stderr).toContain("reap: takes one worktree at a time");
        }
      }
      expect(m.kills()).toEqual([]);
      expect(m.gitWrites()).toEqual([]);
    });

    it("--all, naming stop --all as the sweep that keeps worktrees", async () => {
      const { m } = setup();
      expect(await m.sessions(["reap", "--all"])).toBe(1);
      expect(m.io.stderr).toMatch(
        /reap: takes one --label or --path, not --all .* `sessions stop --all`/
      );
      expect(m.kills()).toEqual([]);
    });

    it("no --label, a --dir alone, --kind, --path, and args after --", async () => {
      const { m } = setup();
      for (const argv of [
        ["reap"],
        ["reap", "--dir", "api"],
        ["reap", "--label", "x", "--kind", "worktree"],
        ["reap", "--path", "/tmp/x"],
        ["reap", "--label", "x", "--path", "/tmp/x"],
        ["reap", "--label", "x", "--", "--model", "opus"],
      ]) {
        expect(await m.sessions(argv)).toBe(1);
        expect(m.io.stderr).toMatch(/^sessions: /);
      }
      expect(m.kills()).toEqual([]);
    });

    it("a label spelled with its prefix, and a --dir the session's worktree is not in", async () => {
      const { m } = setup();
      m.repo("web");
      expect(await m.sessions(["reap", "--label", "wts-x"])).toBe(1);
      expect(m.io.stderr).toContain(
        "--label takes the label without its prefix — 'x', not 'wts-x'"
      );
      expect(await m.sessions(["reap", "--label", "x", "--dir", "web"])).toBe(1);
      expect(m.io.stderr).toContain("wts-x is not a worktree of web");
      expect(await m.sessions(["reap", "--label", "x", "--dir", "api"])).toBe(0);
      expect(m.kills()).toHaveLength(1);
    });

    it("can never reach a ps- session", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.live("ps-api", repo);
      expect(await m.sessions(["reap", "--label", "api"])).toBe(0);
      expect(m.io.stdout).toContain("nothing to reap for 'api'");
      expect(m.kills()).toEqual([]);
      expect(m.tmux.has("ps-api")).toBe(true);
    });
  });
});
