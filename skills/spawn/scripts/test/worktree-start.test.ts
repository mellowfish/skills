import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readRoster } from "../lib/roster.ts";
import { sanitizeLabel, timestampLabel } from "../lib/worktree-support.ts";
import { write } from "./helpers.ts";
import { machine } from "./machine.ts";

const LOCK = (s: string) => `worktree-session: live tmux session ${s}`;

describe("sanitizeLabel", () => {
  it("keeps case, collapses everything else to single dashes, and never yields a multiline name", () => {
    expect(sanitizeLabel("PROJ-210 fix the\nthing!!")).toBe("PROJ-210-fix-the-thing");
    expect(sanitizeLabel("  --a__b--  ")).toBe("a__b");
    expect(sanitizeLabel("???")).toBe("");
  });

  it("caps at 80, backing up to the last dash rather than tearing a word, and 0 disables the cap", () => {
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join("-");
    const capped = sanitizeLabel(words);
    expect(capped.length).toBeLessThanOrEqual(80);
    expect(words.startsWith(capped)).toBe(true);
    expect(words[capped.length]).toBe("-");
    expect(sanitizeLabel(words, 0)).toBe(words);
    expect(sanitizeLabel("x".repeat(100)).length).toBe(80);
  });

  it("formats the timestamp fallback in local time", () => {
    expect(timestampLabel(new Date(2026, 10, 20, 9, 5, 7))).toBe("20261120-090507");
  });
});

describe("worktree start", () => {
  it("keeps a repo no root reaches on the roster, so resume --all finds its worktree after a reboot", async () => {
    const m = machine();
    const repo = m.repo("api");
    fs.rmSync(m.cfg.rootsFile);
    expect(await m.sessions(["start", "--dir", repo, "--label", "x"])).toBe(0);
    expect(readRoster(m.cfg.rosterFile)).toEqual([]);
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toBe(
      `${JSON.stringify({ dir: repo, primary: false })}\n`
    );
    // Its repo is listed with it, but is no primary folder.
    expect(await m.sessions(["list"])).toBe(0);
    expect(m.io.stdout).toContain("=> 0 of 0 primary folders with a ps- session");
    expect(m.io.stdout).toContain("no primary session — listed for its worktrees");
    m.tmux.clear(); // the reboot
    m.agents.length = 0;
    m.conversation(path.join(repo, ".claude", "worktrees", "x"));
    expect(await m.sessions(["resume", "--all"])).toBe(0);
    expect(m.io.stdout).toContain("resumed wts-x");
    expect(m.tmux.has("ps-api")).toBe(false);
  });

  it("creates a locked worktree off a fresh origin/<default>, then launches claude in it", async () => {
    const m = machine();
    const repo = m.repo("api");
    expect(await m.sessions(["start", "--dir", "api", "--label", "PROJ-210 prune links"])).toBe(0);
    const wt = path.join(repo, ".claude", "worktrees", "PROJ-210-prune-links");
    expect(m.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
    expect(m.git("worktree", "add")[0]!.args).toEqual([
      "worktree",
      "add",
      "-q",
      "--no-track",
      "--lock",
      "--reason",
      LOCK("wts-PROJ-210-prune-links"),
      "-b",
      "PROJ-210-prune-links",
      wt,
      "origin/main",
    ]);
    expect(m.repos.get(repo)!.wts[0]!.locked).toBe(LOCK("wts-PROJ-210-prune-links"));
    expect(m.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-210-prune-links",
      "-c",
      wt,
      m.claude,
      "--remote-control",
      "PROJ-210-prune-links",
      "--name",
      "PROJ-210-prune-links",
    ]);
    expect(m.io.stdout).toContain("repo      api (origin/main -> PROJ-210-prune-links)");
    expect(m.io.stdout).toMatch(/^=> started wts-PROJ-210-prune-links\n {5}repo /);
    expect(m.io.stdout).not.toContain("attach");
  });

  it("falls back to a timestamp label, and refuses one that sanitizes to nothing", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions(["start", "--dir", "api", "--no-fetch"]);
    expect(m.launches()[0]!.args[3]).toBe("wts-20261120-090507");
    expect(await m.sessions(["start", "--dir", "api", "--label", "???"])).toBe(1);
    expect(m.io.stderr).toMatch(/label '\?\?\?' sanitizes to nothing/);
  });

  it("caps a free-typed label at 80 characters", async () => {
    const m = machine();
    m.repo("api");
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    await m.sessions(["start", "--dir", "api", "--label", words]);
    const sess = m.launches()[0]!.args[3];
    expect(sess!.length).toBeLessThanOrEqual("wts-".length + 80);
  });

  it("uses the repo's branch prefix — unset or empty is none — and names the session after the label", async () => {
    const m = machine();
    m.repo("bare");
    m.repo("plain", { "sessions.branchPrefix": "" });
    m.repo("fancy", { "sessions.branchPrefix": "cc/" });
    await m.sessions(["start", "--dir", "bare", "--label", "x0"]);
    await m.sessions(["start", "--dir", "plain", "--label", "x1"]);
    await m.sessions(["start", "--dir", "fancy", "--label", "x2", "--branch", "own/branch"]);
    await m.sessions(["start", "--dir", "fancy", "--label", "x3"]);
    const branches = m.git("worktree", "add").map((c) => c.args[c.args.indexOf("-b") + 1]);
    expect(branches).toEqual(["x0", "x1", "own/branch", "cc/x3"]);
  });

  it("warns, without refusing, about phase language in a label", async () => {
    const m = machine();
    m.repo("api");
    expect(await m.sessions(["start", "--dir", "api", "--label", "phase-2-cleanup"])).toBe(0);
    expect(m.io.stderr).toContain('label "phase-2-cleanup" carries phase language');
  });

  it("--no-fetch and --base skip the fetch; a failed fetch falls back to the local branch with a warning", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions(["start", "--dir", "api", "--label", "a", "--no-fetch"]);
    await m.sessions(["start", "--dir", "api", "--label", "b", "--base", "v1.2"]);
    expect(m.git("fetch")).toHaveLength(0);
    expect(m.git("worktree", "add").map((c) => c.args.at(-1))).toEqual(["main", "v1.2"]);
    m.fail.fetch = true;
    await m.sessions(["start", "--dir", "api", "--label", "c"]);
    expect(m.io.stderr).toContain("fetch failed; basing on local main");
    expect(m.git("worktree", "add")[2]!.args.at(-1)).toBe("main");
  });

  it("--path puts the worktree elsewhere", async () => {
    const m = machine();
    m.repo("api");
    const where = path.join(m.home, "staging", "wt1");
    await m.sessions(["start", "--dir", "api", "--label", "x", "--path", where]);
    expect(m.git("worktree", "add")[0]!.args.at(-2)).toBe(where);
    expect(m.launches()[0]!.args[5]).toBe(where);
  });

  it("forwards extra claude args before the prompt, which follows a literal --", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions([
      "start",
      "--dir",
      "api",
      "--label",
      "x",
      "--prompt",
      "say 'hi'\nnow",
      "--",
      "--add-dir",
      "/tmp/a",
    ]);
    expect(m.launches()[0]!.args.slice(6)).toEqual([
      m.claude,
      "--remote-control",
      "x",
      "--name",
      "x",
      "--add-dir",
      "/tmp/a",
      "--",
      "say 'hi'\nnow",
    ]);
  });

  it("--name sets the name claude reports, not the session or branch", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions(["start", "--dir", "api", "--label", "x", "--name", "Nice name"]);
    expect(m.launches()[0]!.args.slice(3, 4)).toEqual(["wts-x"]);
    expect(m.launches()[0]!.args).toContain("Nice name");
  });

  describe("--brief", () => {
    it("copies the brief into the worktree and points the prompt at the relative copy", async () => {
      const m = machine();
      m.repo("api");
      const brief = write(path.join(m.home, "brief.md"), "do the thing\n");
      await m.sessions(["start", "--dir", "api", "--label", "x", "--brief", brief]);
      const wt = path.join(m.root, "api", ".claude", "worktrees", "x");
      expect(fs.readFileSync(path.join(wt, ".claude", "session-brief.md"), "utf8")).toBe(
        "do the thing\n"
      );
      expect(m.launches()[0]!.args.slice(-2)).toEqual([
        "--",
        "Read .claude/session-brief.md — that is your full task brief — then carry it out.",
      ]);
      expect(m.io.stdout).toContain("brief     .claude/session-brief.md");
    });

    it("refuses a missing file and --prompt together with it, before creating anything", async () => {
      const m = machine();
      m.repo("api");
      expect(await m.sessions(["start", "--dir", "api", "--brief", "/nope.md"])).toBe(1);
      expect(m.io.stderr).toContain("no such brief file: /nope.md");
      const brief = write(path.join(m.home, "b.md"), "x");
      expect(await m.sessions(["start", "--dir", "api", "--brief", brief, "--prompt", "p"])).toBe(
        1
      );
      expect(m.io.stderr).toContain("--brief and --prompt are mutually exclusive");
      expect(m.git("worktree", "add")).toHaveLength(0);
    });
  });

  describe("--pr", () => {
    const pr = {
      headRefName: "PROJ-628-web-app",
      headRefOid: "abc1234def5678",
      state: "OPEN",
    };

    it("reviews at the PR head on a never-pushable <head>-review branch, labelled with the repo", async () => {
      const m = machine();
      const repo = m.repo("service");
      m.prs.set("499", pr);
      expect(await m.sessions(["start", "--dir", "service", "--pr", "499"])).toBe(0);
      const add = m.git("worktree", "add")[0]!.args;
      expect(add.slice(add.indexOf("-b"))).toEqual([
        "-b",
        "PROJ-628-web-app-review",
        path.join(repo, ".claude", "worktrees", "PROJ-628-web-app-service-review"),
        "abc1234def5678",
      ]);
      expect(m.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "pull/499/head"]);
      expect(m.repos.get(repo)!.config["branch.PROJ-628-web-app-review.pushRemote"]).toBe(
        "no-push"
      );
      expect(m.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-service-review");
      expect(m.launches()[0]!.args.at(-1)).toMatch(
        /^Review service PR #499 with the review:branch-review skill in teammate-PR mode: .*review branch PROJ-628-web-app-review at the PR head \(abc1234\), with pushRemote no-push set\. Never push\.$/
      );
    });

    it("never caps the review label, but does cap an explicit one", async () => {
      const m = machine();
      m.repo("users-service");
      const head = `PROJ-1-${"long-branch-name-".repeat(6)}end`;
      m.prs.set("7", { ...pr, headRefName: head });
      await m.sessions(["start", "--dir", "users-service", "--pr", "7"]);
      expect(m.launches()[0]!.args[3]).toBe(`wts-${head}-users-service-review`);
      expect(head.length + "-users-service-review".length).toBeGreaterThan(80);
    });

    it("strips no prefix unless sessions.stripPrefix names one, and then the first that matches", async () => {
      const m = machine();
      m.repo("acme-users-service");
      m.prs.set("7", pr);
      await m.sessions(["start", "--dir", "acme-users-service", "--pr", "7"]);
      expect(m.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-acme-users-service-review");
      const n = machine();
      n.repo("acme-users-service", { "sessions.stripPrefix": "initech-\nacme-" });
      n.prs.set("7", pr);
      await n.sessions(["start", "--dir", "acme-users-service", "--pr", "7"]);
      expect(n.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-users-service-review");
    });

    it("honours sessions.shortName, and an explicit label wins over the review label", async () => {
      const m = machine();
      m.repo("service", { "sessions.shortName": "svc" });
      m.prs.set("499", pr);
      await m.sessions(["start", "--dir", "service", "--pr", "499"]);
      expect(m.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-svc-review");
      const n = machine();
      n.repo("service");
      n.prs.set("499", pr);
      await n.sessions(["start", "--dir", "service", "--pr", "499", "--label", "mine"]);
      expect(n.launches()[0]!.args[3]).toBe("wts-mine");
      expect(n.git("worktree", "add")[0]!.args).toContain("PROJ-628-web-app-review");
    });

    it("refuses a non-number, --branch/--base, a closed PR, an unreadable PR and an existing review branch", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.prs.set("1", pr);
      m.prs.set("2", { ...pr, state: "MERGED" });
      expect(await m.sessions(["start", "--dir", "api", "--pr", "x"])).toBe(1);
      expect(m.io.stderr).toContain("--pr needs a PR number, not 'x'");
      expect(await m.sessions(["start", "--dir", "api", "--pr", "1", "--branch", "b"])).toBe(1);
      expect(m.io.stderr).toContain("--pr sets the branch and base itself; drop --branch/--base");
      expect(await m.sessions(["start", "--dir", "api", "--pr", "2"])).toBe(1);
      expect(m.io.stderr).toContain("PR #2 is MERGED — a teammate review needs an open PR");
      expect(await m.sessions(["start", "--dir", "api", "--pr", "3"])).toBe(1);
      expect(m.io.stderr).toContain("gh could not read PR #3 in api");
      m.repos.get(repo)!.branches.add("PROJ-628-web-app-review");
      expect(await m.sessions(["start", "--dir", "api", "--pr", "1"])).toBe(1);
      expect(m.io.stderr).toMatch(
        /review branch PROJ-628-web-app-review already exists — a follow-up round resumes its worktree/
      );
      expect(m.git("worktree", "add")).toHaveLength(0);
    });

    it("rolls the worktree and branch back when the pushRemote guard cannot be set", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.prs.set("1", pr);
      m.fail.pushRemote = true;
      expect(await m.sessions(["start", "--dir", "api", "--pr", "1"])).toBe(1);
      expect(m.io.stderr).toMatch(
        /could not set branch\..*\.pushRemote — rolled back the worktree and branch/
      );
      expect(m.repos.get(repo)!.wts).toEqual([]);
      expect(m.repos.get(repo)!.branches.has("PROJ-628-web-app-review")).toBe(false);
      expect(m.launches()).toHaveLength(0);
    });
  });

  it("is idempotent: the same label already running in its worktree is reported and left alone", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions(["start", "--dir", "api", "--label", "x"]);
    m.agents.push({
      pid: 500,
      cwd: path.join(m.root, "api", ".claude", "worktrees", "x"),
      status: "idle",
      name: "x",
    });
    expect(await m.sessions(["start", "--dir", "api", "--label", "x"])).toBe(0);
    expect(m.io.stdout).toMatch(
      /=> already running wts-x \(pid 500, idle\) — left alone\n {5}in .*worktrees\/x\n/
    );
    expect(m.git("worktree", "add")).toHaveLength(1);
    expect(m.launches()).toHaveLength(1);
  });

  it("refuses a name in use elsewhere, and a path with nothing running, naming the way out", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-x", "/somewhere/else");
    expect(await m.sessions(["start", "--dir", "api", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /tmux session 'wts-x' already exists \(in \/somewhere\/else\) — pick another --label, or `sessions stop --label x`/
    );
    const m2 = machine();
    m2.repo("api");
    m2.worktree("api", "y");
    expect(await m2.sessions(["start", "--dir", "api", "--label", "y"])).toBe(1);
    expect(m2.io.stderr).toMatch(
      /worktree path already exists: .*worktrees\/y — `sessions resume --path .*` puts a session in it/
    );
    expect(m2.git("worktree", "add")).toHaveLength(0);
  });

  it("refuses an invalid branch name before writing anything", async () => {
    const m = machine();
    m.repo("api");
    expect(
      await m.sessions(["start", "--dir", "api", "--label", "x", "--branch", "bad branch"])
    ).toBe(1);
    expect(m.io.stderr).toContain("invalid branch name: bad branch");
    expect(m.git("worktree", "add")).toHaveLength(0);
  });

  it("rolls back the worktree and branch when tmux will not start the session", async () => {
    const m = machine();
    const repo = m.repo("api");
    m.fail.newSession = true;
    expect(await m.sessions(["start", "--dir", "api", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toContain(
      "tmux new-session failed for 'wts-x' — rolled back the worktree and branch"
    );
    // The worktree was created locked, and a lock outranks --force, so the rollback unlocks first.
    const verbs = m.git("worktree").map((c) => c.args[1]);
    expect(verbs.indexOf("unlock")).toBeGreaterThan(verbs.indexOf("add"));
    expect(verbs.indexOf("remove")).toBeGreaterThan(verbs.indexOf("unlock"));
    expect(m.git("worktree", "remove")[0]!.args).toContain("--force");
    expect(m.repos.get(repo)!.wts).toEqual([]);
    expect(m.repos.get(repo)!.branches.has("claude/x")).toBe(false);
    expect(fs.existsSync(path.join(repo, ".claude", "worktrees", "x"))).toBe(false);
  });

  it("dry-run changes nothing, fetches nothing, and shows the plan with the quoted launch", async () => {
    const m = machine();
    m.repo("api");
    m.prs.set("1", { headRefName: "H", headRefOid: "abc1234", state: "OPEN" });
    const brief = write(path.join(m.home, "b.md"), "x");
    expect(
      await m.sessions([
        "start",
        "--dir",
        "api",
        "--label",
        "x",
        "--brief",
        brief,
        "--install",
        "npm ci",
        "-n",
      ])
    ).toBe(0);
    expect(await m.sessions(["start", "--dir", "api", "--pr", "1", "-n"])).toBe(0);
    expect(m.io.stdout).toMatch(/pr {8}#1 \(H\), review branch never pushed\n {5}base {6}abc1234/);
    expect(m.gitWrites()).toEqual([]);
    expect(m.launches()).toHaveLength(0);
    await m.sessions([
      "start",
      "--dir",
      "api",
      "--label",
      "x",
      "--brief",
      brief,
      "--install",
      "npm ci",
      "-n",
    ]);
    expect(m.io.stdout).toContain("base      origin/main");
    expect(m.io.stdout).toContain(
      `brief     ${brief} -> ${path.join(m.root, "api/.claude/worktrees/x/.claude/session-brief.md")}`
    );
    expect(m.io.stdout).toContain("install   npm ci");
    expect(m.io.stdout).toMatch(
      /command {3}.*--remote-control x --name x -- 'Read \.claude\/session-brief\.md/
    );
    expect(fs.existsSync(path.join(m.root, "api", ".claude"))).toBe(false);
  });

  it("--install runs the repo's own command in the worktree, and only warns, with its output, when it fails", async () => {
    const m = machine();
    m.repo("api");
    await m.sessions(["start", "--dir", "api", "--label", "a", "--install", "pnpm install"]);
    expect(m.calls("sh")[0]!.args).toEqual(["-c", "pnpm install"]);
    expect(m.calls("sh")[0]!.opts?.cwd).toBe(path.join(m.root, "api/.claude/worktrees/a"));
    m.fail.install = true;
    expect(
      await m.sessions(["start", "--dir", "api", "--label", "b", "--install", "pnpm install"])
    ).toBe(0);
    expect(m.io.stderr).toContain(
      "--install failed (exit 1) — the session will need to run it\n  resolving\n  fetched 3\n  ERR_WORKSPACE\n"
    );
    expect(m.launches()).toHaveLength(2);
  });

  describe("--checkout", () => {
    it("takes over a local branch as it stands: no -b, the label resume would derive, never moved", async () => {
      const m = machine();
      const repo = m.repo("api");
      const r = m.repos.get(repo)!;
      r.branches.add("claude/PROJ-42-thing");
      r.tips.set("claude/PROJ-42-thing", "feedbee");
      r.remotes = new Set(["claude/PROJ-42-thing"]);
      m.revCounts.set("claude/PROJ-42-thing..origin/claude/PROJ-42-thing", 2);
      expect(
        await m.sessions(["start", "--dir", "api", "--checkout", "claude/PROJ-42-thing"])
      ).toBe(0);
      const wt = path.join(repo, ".claude", "worktrees", "PROJ-42-thing");
      expect(m.git("fetch")[0]!.args).toEqual([
        "fetch",
        "--quiet",
        "origin",
        "claude/PROJ-42-thing",
      ]);
      expect(m.git("worktree", "add")[0]!.args).toEqual([
        "worktree",
        "add",
        "-q",
        "--lock",
        "--reason",
        LOCK("wts-PROJ-42-thing"),
        wt,
        "claude/PROJ-42-thing",
      ]);
      expect(r.wts[0]!.head).toBe("feedbee");
      expect(m.launches()[0]!.args[3]).toBe("wts-PROJ-42-thing");
      expect(m.io.stdout).toContain("repo      api (existing claude/PROJ-42-thing)");
      expect(m.io.stdout).toContain(
        "note      local claude/PROJ-42-thing is 2 behind origin/claude/PROJ-42-thing — left as it is"
      );
    });

    it("makes a tracking branch when the branch is only on origin, and accepts the origin/ spelling", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.repos.get(repo)!.remotes = new Set(["PROJ-7-pr"]);
      expect(await m.sessions(["start", "--dir", "api", "--checkout", "origin/PROJ-7-pr"])).toBe(0);
      const wt = path.join(repo, ".claude", "worktrees", "PROJ-7-pr");
      expect(m.git("worktree", "add")[0]!.args.slice(6)).toEqual([
        "--track",
        "-b",
        "PROJ-7-pr",
        wt,
        "origin/PROJ-7-pr",
      ]);
      expect(m.io.stdout).toContain("repo      api (origin/PROJ-7-pr -> PROJ-7-pr, tracking it)");
    });

    it("refuses a branch that is nowhere, one checked out elsewhere, and --branch/--base/--pr beside it", async () => {
      const m = machine();
      const repo = m.repo("api");
      expect(await m.sessions(["start", "--dir", "api", "--checkout", "nope"])).toBe(1);
      expect(m.io.stderr).toContain("no branch nope in api, locally or on origin");
      const r = m.repos.get(repo)!;
      r.branches.add("parked");
      r.head = "parked";
      expect(await m.sessions(["start", "--dir", "api", "--checkout", "parked"])).toBe(1);
      expect(m.io.stderr).toContain(`parked is checked out in the main checkout ${repo}`);
      const held = m.worktree("api", "busy", { branch: "PROJ-9" });
      expect(await m.sessions(["start", "--dir", "api", "--checkout", "PROJ-9"])).toBe(1);
      expect(m.io.stderr).toContain(`PROJ-9 is already checked out in ${held}`);
      for (const extra of [
        ["--branch", "x"],
        ["--base", "main"],
        ["--pr", "3"],
      ]) {
        expect(await m.sessions(["start", "--dir", "api", "--checkout", "PROJ-9", ...extra])).toBe(
          1
        );
        expect(m.io.stderr).toContain("--checkout takes over an existing branch as it stands");
      }
      expect(m.git("worktree", "add")).toHaveLength(0);
      expect(repo).toBeTruthy();
    });

    it("points --branch at --checkout when the branch already exists", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.repos.get(repo)!.branches.add("taken");
      expect(await m.sessions(["start", "--dir", "api", "--label", "x", "--branch", "taken"])).toBe(
        1
      );
      expect(m.io.stderr).toContain(
        "branch taken already exists — `--checkout taken` takes it over"
      );
      expect(m.git("worktree", "add")).toHaveLength(0);
    });

    it("points a label at --checkout when origin already has that branch", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.repos.get(repo)!.remotes = new Set(["PROJ-77-teammate-work"]);
      expect(await m.sessions(["start", "--dir", "api", "--label", "PROJ-77-teammate-work"])).toBe(
        1
      );
      expect(m.io.stderr).toContain(
        "branch PROJ-77-teammate-work already exists on origin — `--checkout PROJ-77-teammate-work` takes it over"
      );
      expect(m.git("worktree", "add")).toHaveLength(0);
    });

    it("never deletes the branch it took over when a later step rolls the start back", async () => {
      const m = machine();
      const repo = m.repo("api");
      const r = m.repos.get(repo)!;
      r.branches.add("mine");
      m.fail.newSession = true;
      expect(await m.sessions(["start", "--dir", "api", "--checkout", "mine"])).toBe(1);
      expect(m.git("branch", "-D")).toEqual([]);
      expect(r.branches.has("mine")).toBe(true);
    });
  });

  describe("survival", () => {
    it("reports a claude that exits at once, keeps the worktree, and names a resume to retry", async () => {
      const m = machine();
      const repo = m.repo("api");
      m.fail.diesFor.add("wts-x");
      expect(
        await m.sessions(["start", "--dir", "api", "--label", "x", "--prompt", "go", "--", "--bad"])
      ).toBe(1);
      const wt = path.join(repo, ".claude", "worktrees", "x");
      expect(m.io.stdout).toContain("FAILED wts-x — claude exited within 0s of launch");
      expect(m.io.stdout).toContain(`retry: sessions resume --path ${wt} --prompt go -- --bad`);
      expect(m.io.stdout).toContain(`see why: cd ${wt} && `);
      expect(m.io.stdout).not.toContain("=> started");
      expect(m.io.stderr).toContain(`wts-x did not stay up — its worktree is kept at ${wt}`);
      expect(fs.existsSync(path.join(wt, ".git"))).toBe(true);
    });
  });

  describe("launch preparation", () => {
    it("approves external includes for the worktree in .claude.json, preserving the rest", async () => {
      const m = machine();
      m.repo("api");
      const file = path.join(m.home, ".claude.json");
      write(file, JSON.stringify({ theme: "dark", projects: { "/other": { x: 1 } } }));
      await m.sessions(["start", "--dir", "api", "--label", "x"]);
      const wt = path.join(m.root, "api/.claude/worktrees/x");
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
        theme: "dark",
        projects: {
          "/other": { x: 1 },
          [wt]: {
            hasClaudeMdExternalIncludesApproved: true,
            hasClaudeMdExternalIncludesWarningShown: true,
          },
        },
      });
    });

    it("skips quietly when there is no .claude.json, and warns when no folder above is trusted", async () => {
      const m = machine();
      m.repo("api");
      await m.sessions(["start", "--dir", "api", "--label", "a"]);
      expect(m.io.stderr).toBe("");
      expect(fs.existsSync(path.join(m.home, ".claude.json"))).toBe(false);
      write(path.join(m.home, ".claude.json"), JSON.stringify({ projects: {} }));
      await m.sessions(["start", "--dir", "api", "--label", "b"]);
      expect(m.io.stderr).toMatch(
        /no trusted folder above .*worktrees\/b — wts-b will wait at the trust prompt/
      );
      expect(m.io.stderr).toContain("answer it once with: tmux attach -t wts-b");
    });

    it("stays quiet when a parent of the worktree is trusted", async () => {
      const m = machine();
      const repo = m.repo("api");
      write(
        path.join(m.home, ".claude.json"),
        JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } })
      );
      await m.sessions(["start", "--dir", "api", "--label", "a"]);
      expect(m.io.stderr).toBe("");
    });
  });

  describe("the worktree-created hook", () => {
    const hookFile = (home: string, mode = 0o755) => {
      const f = write(
        path.join(home, ".config", "sessions", "hooks", "worktree-created"),
        "#!/bin/sh\n"
      );
      fs.chmodSync(f, mode);
      return f;
    };

    it("runs in the new worktree before --install and the launch, with every documented variable", async () => {
      const m = machine();
      const repo = m.repo("api");
      const hook = hookFile(m.home);
      await m.sessions(["start", "--dir", "api", "--label", "x", "--install", "npm ci"]);
      const wt = path.join(repo, ".claude", "worktrees", "x");
      const call = m.exec.calls.find((c) => c.cmd === hook)!;
      expect(call.args).toEqual([wt, repo]);
      expect(call.opts?.cwd).toBe(wt);
      expect(call.opts?.env).toMatchObject({
        SESSIONS_LABEL: "x",
        SESSIONS_BRANCH: "x",
        SESSIONS_HARNESS: "claude",
        SESSIONS_ROOT: "code",
      });
      // No account map, so no account; nothing about accounts appears.
      expect(call.opts?.env).not.toHaveProperty("SESSIONS_ACCOUNT");
      const at = (pred: (c: (typeof m.exec.calls)[number]) => boolean) =>
        m.exec.calls.findIndex(pred);
      expect(at((c) => c.cmd === hook)).toBeLessThan(at((c) => c.cmd === "sh"));
      expect(at((c) => c.cmd === "sh")).toBeLessThan(at((c) => c.args[0] === "new-session"));
      expect(m.io.stderr).toContain("running ~/.config/sessions/hooks/worktree-created");
    });

    it("passes the account with a map, in that account's environment, and no root outside one", async () => {
      const m = machine({ accounts: "personal\t~/.claude\nwork\t~/.claude-work\n" });
      const out = path.join(m.home, "elsewhere");
      fs.mkdirSync(out);
      m.repo("../elsewhere/api");
      const hook = hookFile(m.home);
      await m.sessions([
        "start",
        "--dir",
        path.join(out, "api"),
        "--label",
        "x",
        "--account",
        "work",
      ]);
      const env = m.exec.calls.find((c) => c.cmd === hook)!.opts!.env!;
      expect(env.SESSIONS_ACCOUNT).toBe("work");
      expect(env.CLAUDE_CONFIG_DIR).toBe(path.join(m.home, ".claude-work"));
      expect(env).not.toHaveProperty("SESSIONS_ROOT");
    });

    it("warns about a failing hook and launches anyway", async () => {
      const m = machine();
      m.repo("api");
      hookFile(m.home);
      m.fail.hook = true;
      expect(await m.sessions(["start", "--dir", "api", "--label", "x"])).toBe(0);
      expect(m.io.stderr).toContain("worktree-created failed (exit 3) — launching anyway");
      // The hook's stdout is shown too: a shell hook reports with echo as often as with >&2.
      expect(m.io.stderr).toContain("copying config\n          no .env template\n");
      expect(m.launches()).toHaveLength(1);
    });

    it("skips a hook that is not executable, saying so, and runs none when there is none", async () => {
      const m = machine();
      m.repo("api");
      const hook = hookFile(m.home, 0o644);
      await m.sessions(["start", "--dir", "api", "--label", "x"]);
      expect(m.exec.calls.some((c) => c.cmd === hook)).toBe(false);
      expect(m.io.stderr).toContain("is not executable, so it was skipped");
      fs.rmSync(hook);
      await m.sessions(["start", "--dir", "api", "--label", "y"]);
      expect(m.io.stderr).not.toContain("worktree-created");
    });

    it("names the hook in a dry run without running it, and is not run again on a resume or restart", async () => {
      const m = machine();
      m.repo("api");
      const hook = hookFile(m.home);
      await m.sessions(["start", "--dir", "api", "--label", "x", "-n"]);
      expect(m.io.stdout).toContain("hook      ~/.config/sessions/hooks/worktree-created");
      expect(m.exec.calls.some((c) => c.cmd === hook)).toBe(false);
      await m.sessions(["start", "--dir", "api", "--label", "x"]);
      // --force: a session launched here never registers with the fake claude.
      await m.sessions(["stop", "--label", "x", "--dir", "api", "--force"]);
      await m.sessions(["resume", "--label", "x", "--dir", "api"]);
      await m.sessions(["restart", "--label", "x", "--force"]);
      expect(m.launches()).toHaveLength(3);
      expect(m.exec.calls.filter((c) => c.cmd === hook)).toHaveLength(1);
    });

    it("runs once in a worktree start did not create, on its first resume", async () => {
      const m = machine();
      const repo = m.repo("api");
      const wt = m.worktree("api", "by-hand");
      const hook = hookFile(m.home);
      const runs = () => m.exec.calls.filter((c) => c.cmd === hook);
      await m.sessions(["resume", "--path", wt, "-n"]);
      expect(m.io.stdout).toContain("would run ~/.config/sessions/hooks/worktree-created first");
      expect(runs()).toHaveLength(0);
      await m.sessions(["resume", "--path", wt]);
      expect(runs()).toHaveLength(1);
      expect(runs()[0]!.args).toEqual([wt, repo]);
      expect(runs()[0]!.opts?.env).toMatchObject({
        SESSIONS_LABEL: "by-hand",
        SESSIONS_BRANCH: "claude/by-hand",
      });
      await m.sessions(["restart", "--label", "by-hand", "--force", "-n"]);
      expect(m.io.stdout).not.toContain("would run");
      await m.sessions(["restart", "--label", "by-hand", "--force"]);
      expect(runs()).toHaveLength(1);
    });

    it("runs on a restart before the kill, and a failure counts as its one run", async () => {
      const m = machine();
      m.repo("api");
      m.live("wts-x", m.worktree("api", "x"));
      const hook = hookFile(m.home);
      m.fail.hook = true;
      expect(await m.sessions(["restart", "--label", "x"])).toBe(0);
      const at = (pred: (c: (typeof m.exec.calls)[number]) => boolean) =>
        m.exec.calls.findIndex(pred);
      expect(at((c) => c.cmd === hook)).toBeGreaterThan(-1);
      expect(at((c) => c.cmd === hook)).toBeLessThan(at((c) => c.args[0] === "kill-session"));
      await m.sessions(["restart", "--label", "x", "--force"]);
      expect(m.exec.calls.filter((c) => c.cmd === hook)).toHaveLength(1);
    });
  });

  describe("accounts", () => {
    const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

    it("launches through env, remembers the account in the worktree's git dir, and shows it", async () => {
      const m = machine();
      m.repo("api");
      write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
      await m.sessions(["start", "--dir", "api", "--label", "x", "--account", "work"]);
      expect(m.launches()[0]!.args.slice(6, 8)).toEqual([
        "env",
        `CLAUDE_CONFIG_DIR=${m.home}/.claude-work`,
      ]);
      expect(fs.readFileSync(path.join(m.home, "gitdirs", "x", "sessions-account"), "utf8")).toBe(
        "work\n"
      );
      expect(m.io.stdout).toContain("account   work   (--account)");
      // Approval goes in the .claude.json of the account the session runs on.
      write(path.join(m.home, ".claude-work", ".claude.json"), "{}");
      await m.sessions(["start", "--dir", "api", "--label", "y", "--account", "work"]);
      expect(
        JSON.parse(fs.readFileSync(path.join(m.home, ".claude-work", ".claude.json"), "utf8"))
          .projects
      ).toBeDefined();
    });

    it("refuses an unknown account before anything is created", async () => {
      const m = machine();
      m.repo("api");
      write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
      expect(await m.sessions(["start", "--dir", "api", "--label", "x", "--account", "typo"])).toBe(
        1
      );
      expect(m.io.stderr).toMatch(
        /unknown account 'typo' \(from --account\) — .* has: personal work/
      );
      expect(m.git("worktree", "add")).toHaveLength(0);
    });

    it("writes no account file with no map", async () => {
      const m = machine();
      m.repo("api");
      await m.sessions(["start", "--dir", "api", "--label", "x"]);
      expect(fs.existsSync(path.join(m.home, "gitdirs", "x", "sessions-account"))).toBe(false);
      expect(m.io.stdout).not.toContain("account");
    });
  });

  describe("what makes a call a worktree call", () => {
    it("refuses --continue, a second --dir, a worktree flag with no --dir, and --session", async () => {
      const m = machine();
      m.repo("api");
      m.repo("web");
      expect(await m.sessions(["start", "--dir", "api", "--label", "x", "--continue"])).toBe(1);
      expect(m.io.stderr).toMatch(
        /--continue is refused for a worktree — a fresh worktree has no conversation/
      );
      expect(await m.sessions(["start", "--dir", "api", "--dir", "web", "--label", "x"])).toBe(1);
      expect(m.io.stderr).toMatch(/exactly one --dir \(got 2\)/);
      expect(await m.sessions(["start", "--label", "x"])).toBe(1);
      expect(m.io.stderr).toMatch(/exactly one --dir/);
      expect(await m.sessions(["start", "--dir", "api", "--label", "x", "--session", "y"])).toBe(1);
      expect(m.io.stderr).toMatch(/--session names a primary session/);
      expect(m.launches()).toHaveLength(0);
    });

    it("keeps --dir alone a primary session", async () => {
      const m = machine();
      m.repo("api");
      await m.sessions(["start", "--dir", "api"]);
      expect(m.launches()[0]!.args[3]).toBe("ps-api");
      expect(m.git("worktree", "add")).toHaveLength(0);
    });
  });
});
