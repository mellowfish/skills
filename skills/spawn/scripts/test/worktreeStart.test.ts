import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizeLabel, timestampLabel } from "../worktree/labels.ts";
import { readRoster, write } from "./helpers.ts";
import { makeMachine } from "./machine.ts";

const LOCK = (session: string) => `worktree-session: live tmux session ${session}`;

describe("sanitizeLabel", () => {
  it("keeps case, collapses everything else to single dashes, and never yields a multiline name", () => {
    expect(sanitizeLabel({ text: "PROJ-210 fix the\nthing!!" })).toBe("PROJ-210-fix-the-thing");
    expect(sanitizeLabel({ text: "  --a__b--  " })).toBe("a__b");
    expect(sanitizeLabel({ text: "???" })).toBe("");
  });

  it("caps at 80, backing up to the last dash rather than tearing a word, and 0 disables the cap", () => {
    const words = Array.from({ length: 30 }, (_, index) => `word${index}`).join("-");
    const capped = sanitizeLabel({ text: words });
    expect(capped.length).toBeLessThanOrEqual(80);
    expect(words.startsWith(capped)).toBe(true);
    expect(words[capped.length]).toBe("-");
    expect(sanitizeLabel({ text: words, max: 0 })).toBe(words);
    expect(sanitizeLabel({ text: "x".repeat(100) }).length).toBe(80);
  });

  it("formats the timestamp fallback in local time", () => {
    expect(timestampLabel(new Date(2026, 10, 20, 9, 5, 7))).toBe("20261120-090507");
  });
});

describe("worktree start", () => {
  it("keeps a repo no root reaches on the roster, so resume --all finds its worktree after a reboot", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    rmSync(machine.config.rootsFile);
    expect(await machine.sessions({ argv: ["start", "--dir", repo, "--label", "x"] })).toBe(0);
    expect(readRoster(machine.config.rosterFile)).toEqual([]);
    expect(readFileSync(machine.config.rosterFile, "utf8")).toBe(
      `${JSON.stringify({ dir: repo, primary: false })}\n`
    );
    // Its repo is listed with it, but is no primary folder.
    expect(await machine.sessions({ argv: ["list"] })).toBe(0);
    expect(machine.io.stdout).toContain("=> 0 of 0 primary folders with a ps- session");
    expect(machine.io.stdout).toContain("no primary session — listed for its worktrees");
    machine.tmux.clear(); // the reboot
    machine.agents.length = 0;
    machine.conversation({ dir: join(repo, ".claude", "worktrees", "x") });
    expect(await machine.sessions({ argv: ["resume", "--all"] })).toBe(0);
    expect(machine.io.stdout).toContain("resumed wts-x");
    expect(machine.tmux.has("ps-api")).toBe(false);
  });

  it("creates a locked worktree off a fresh origin/<default>, then launches claude in it", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    expect(
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "PROJ-210 prune links"] })
    ).toBe(0);
    const worktree = join(repo, ".claude", "worktrees", "PROJ-210-prune-links");
    expect(machine.git("fetch")[0]!.args).toEqual(["fetch", "--quiet", "origin", "main"]);
    expect(machine.git("worktree", "add")[0]!.args).toEqual([
      "worktree",
      "add",
      "-q",
      "--no-track",
      "--lock",
      "--reason",
      LOCK("wts-PROJ-210-prune-links"),
      "-b",
      "PROJ-210-prune-links",
      worktree,
      "origin/main",
    ]);
    expect(machine.repos.get(repo)!.worktrees[0]!.locked).toBe(LOCK("wts-PROJ-210-prune-links"));
    expect(machine.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-210-prune-links",
      "-c",
      worktree,
      machine.claude,
      "--remote-control",
      "PROJ-210-prune-links",
      "--name",
      "PROJ-210-prune-links",
    ]);
    expect(machine.io.stdout).toContain("repo      api (origin/main -> PROJ-210-prune-links)");
    expect(machine.io.stdout).toMatch(/^=> started wts-PROJ-210-prune-links\n {5}repo /);
    expect(machine.io.stdout).not.toContain("attach");
  });

  it("falls back to a timestamp label, and refuses one that sanitizes to nothing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({ argv: ["start", "--dir", "api", "--no-fetch"] });
    expect(machine.launches()[0]!.args[3]).toBe("wts-20261120-090507");
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "???"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/label '\?\?\?' sanitizes to nothing/);
  });

  it("caps a free-typed label at 80 characters", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const words = Array.from({ length: 30 }, (_, index) => `word${index}`).join(" ");
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", words] });
    const session = machine.launches()[0]!.args[3];
    expect(session!.length).toBeLessThanOrEqual("wts-".length + 80);
  });

  it("uses the repo's branch prefix — unset or empty is none — and names the session after the label", async () => {
    const machine = makeMachine();
    machine.repo({ name: "bare" });
    machine.repo({ name: "plain", config: { "sessions.branchPrefix": "" } });
    machine.repo({ name: "fancy", config: { "sessions.branchPrefix": "cc/" } });
    await machine.sessions({ argv: ["start", "--dir", "bare", "--label", "x0"] });
    await machine.sessions({ argv: ["start", "--dir", "plain", "--label", "x1"] });
    await machine.sessions({
      argv: ["start", "--dir", "fancy", "--label", "x2", "--branch", "own/branch"],
    });
    await machine.sessions({ argv: ["start", "--dir", "fancy", "--label", "x3"] });
    const branches = machine
      .git("worktree", "add")
      .map((call) => call.args[call.args.indexOf("-b") + 1]);
    expect(branches).toEqual(["x0", "x1", "own/branch", "cc/x3"]);
  });

  it("warns, without refusing, about phase language in a label", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    expect(
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "phase-2-cleanup"] })
    ).toBe(0);
    expect(machine.io.stderr).toContain('label "phase-2-cleanup" carries phase language');
  });

  it("--no-fetch and --base skip the fetch; a failed fetch falls back to the local branch with a warning", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", "a", "--no-fetch"] });
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", "b", "--base", "v1.2"] });
    expect(machine.git("fetch")).toHaveLength(0);
    expect(machine.git("worktree", "add").map((call) => call.args.at(-1))).toEqual([
      "main",
      "v1.2",
    ]);
    machine.fail.fetch = true;
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", "c"] });
    expect(machine.io.stderr).toContain("fetch failed; basing on local main");
    expect(machine.git("worktree", "add")[2]!.args.at(-1)).toBe("main");
  });

  it("--path puts the worktree elsewhere", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const where = join(machine.home, "staging", "wt1");
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x", "--path", where] });
    expect(machine.git("worktree", "add")[0]!.args.at(-2)).toBe(where);
    expect(machine.launches()[0]!.args[5]).toBe(where);
  });

  it("forwards extra claude args before the prompt, which follows a literal --", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({
      argv: [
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
      ],
    });
    expect(machine.launches()[0]!.args.slice(6)).toEqual([
      machine.claude,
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
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({
      argv: ["start", "--dir", "api", "--label", "x", "--name", "Nice name"],
    });
    expect(machine.launches()[0]!.args.slice(3, 4)).toEqual(["wts-x"]);
    expect(machine.launches()[0]!.args).toContain("Nice name");
  });

  describe("--brief", () => {
    it("copies the brief into the worktree and points the prompt at the relative copy", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const brief = write({ file: join(machine.home, "brief.md"), body: "do the thing\n" });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x", "--brief", brief] });
      const worktree = join(machine.root, "api", ".claude", "worktrees", "x");
      expect(readFileSync(join(worktree, ".claude", "session-brief.md"), "utf8")).toBe(
        "do the thing\n"
      );
      expect(machine.launches()[0]!.args.slice(-2)).toEqual([
        "--",
        "Read .claude/session-brief.md — that is your full task brief — then carry it out.",
      ]);
      expect(machine.io.stdout).toContain("brief     .claude/session-brief.md");
    });

    it("refuses a missing file and --prompt together with it, before creating anything", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--brief", "/nope.md"] })
      ).toBe(1);
      expect(machine.io.stderr).toContain("no such brief file: /nope.md");
      const brief = write({ file: join(machine.home, "b.md"), body: "x" });
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--brief", brief, "--prompt", "p"],
        })
      ).toBe(1);
      expect(machine.io.stderr).toContain("--brief and --prompt are mutually exclusive");
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });
  });

  describe("--pr", () => {
    const pr = {
      headRefName: "PROJ-628-web-app",
      headRefOid: "abc1234def5678",
      state: "OPEN",
    };

    it("reviews at the PR head on a never-pushable <head>-review branch, labelled with the repo", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "service" });
      machine.prs.set("499", pr);
      expect(await machine.sessions({ argv: ["start", "--dir", "service", "--pr", "499"] })).toBe(
        0
      );
      const add = machine.git("worktree", "add")[0]!.args;
      expect(add.slice(add.indexOf("-b"))).toEqual([
        "-b",
        "PROJ-628-web-app-review",
        join(repo, ".claude", "worktrees", "PROJ-628-web-app-service-review"),
        "abc1234def5678",
      ]);
      expect(machine.git("fetch")[0]!.args).toEqual([
        "fetch",
        "--quiet",
        "origin",
        "pull/499/head",
      ]);
      expect(machine.repos.get(repo)!.config["branch.PROJ-628-web-app-review.pushRemote"]).toBe(
        "no-push"
      );
      expect(machine.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-service-review");
      expect(machine.launches()[0]!.args.at(-1)).toMatch(
        /^Review service PR #499 with the review:branch-review skill in teammate-PR mode: .*review branch PROJ-628-web-app-review at the PR head \(abc1234\), with pushRemote no-push set\. Never push\.$/
      );
    });

    it("never caps the review label, but does cap an explicit one", async () => {
      const machine = makeMachine();
      machine.repo({ name: "users-service" });
      const head = `PROJ-1-${"long-branch-name-".repeat(6)}end`;
      machine.prs.set("7", { ...pr, headRefName: head });
      await machine.sessions({ argv: ["start", "--dir", "users-service", "--pr", "7"] });
      expect(machine.launches()[0]!.args[3]).toBe(`wts-${head}-users-service-review`);
      expect(head.length + "-users-service-review".length).toBeGreaterThan(80);
    });

    it("strips no prefix unless sessions.stripPrefix names one, and then the first that matches", async () => {
      const machine = makeMachine();
      machine.repo({ name: "acme-users-service" });
      machine.prs.set("7", pr);
      await machine.sessions({ argv: ["start", "--dir", "acme-users-service", "--pr", "7"] });
      expect(machine.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-acme-users-service-review");
      const prefixed = makeMachine();
      prefixed.repo({
        name: "acme-users-service",
        config: { "sessions.stripPrefix": "initech-\nacme-" },
      });
      prefixed.prs.set("7", pr);
      await prefixed.sessions({ argv: ["start", "--dir", "acme-users-service", "--pr", "7"] });
      expect(prefixed.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-users-service-review");
    });

    it("honours sessions.shortName, and an explicit label wins over the review label", async () => {
      const machine = makeMachine();
      machine.repo({ name: "service", config: { "sessions.shortName": "svc" } });
      machine.prs.set("499", pr);
      await machine.sessions({ argv: ["start", "--dir", "service", "--pr", "499"] });
      expect(machine.launches()[0]!.args[3]).toBe("wts-PROJ-628-web-app-svc-review");
      const labelled = makeMachine();
      labelled.repo({ name: "service" });
      labelled.prs.set("499", pr);
      await labelled.sessions({
        argv: ["start", "--dir", "service", "--pr", "499", "--label", "mine"],
      });
      expect(labelled.launches()[0]!.args[3]).toBe("wts-mine");
      expect(labelled.git("worktree", "add")[0]!.args).toContain("PROJ-628-web-app-review");
    });

    it("refuses a non-number, --branch/--base, a closed PR, an unreadable PR and an existing review branch", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.prs.set("1", pr);
      machine.prs.set("2", { ...pr, state: "MERGED" });
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "x"] })).toBe(1);
      expect(machine.io.stderr).toContain("--pr needs a PR number, not 'x'");
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "1", "--branch", "b"] })
      ).toBe(1);
      expect(machine.io.stderr).toContain(
        "--pr sets the branch and base itself; drop --branch/--base"
      );
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "2"] })).toBe(1);
      expect(machine.io.stderr).toContain("PR #2 is MERGED — a teammate review needs an open PR");
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "3"] })).toBe(1);
      expect(machine.io.stderr).toContain("gh could not read PR #3 in api");
      machine.repos.get(repo)!.branches.add("PROJ-628-web-app-review");
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "1"] })).toBe(1);
      expect(machine.io.stderr).toMatch(
        /review branch PROJ-628-web-app-review already exists — a follow-up round resumes its worktree/
      );
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });

    it("rolls the worktree and branch back when the pushRemote guard cannot be set", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.prs.set("1", pr);
      machine.fail.pushRemote = true;
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "1"] })).toBe(1);
      expect(machine.io.stderr).toMatch(
        /could not set branch\..*\.pushRemote — rolled back what this start created/
      );
      expect(machine.repos.get(repo)!.worktrees).toEqual([]);
      expect(machine.repos.get(repo)!.branches.has("PROJ-628-web-app-review")).toBe(false);
      expect(machine.launches()).toHaveLength(0);
    });
  });

  it("is idempotent: the same label already running in its worktree is reported and left alone", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] });
    machine.agents.push({
      pid: 500,
      cwd: join(machine.root, "api", ".claude", "worktrees", "x"),
      status: "idle",
      name: "x",
    });
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] })).toBe(0);
    expect(machine.io.stdout).toMatch(
      /=> already running wts-x \(pid 500, idle\) — left alone\n {5}in .*worktrees\/x\n/
    );
    expect(machine.git("worktree", "add")).toHaveLength(1);
    expect(machine.launches()).toHaveLength(1);
  });

  it("refuses a name in use elsewhere, and a path with nothing running, naming the way out", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-x", dir: "/somewhere/else" });
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toMatch(
      /tmux session 'wts-x' already exists \(in \/somewhere\/else\) — pick another --label, or `sessions stop --label x`/
    );
    const secondMachine = makeMachine();
    secondMachine.repo({ name: "api" });
    secondMachine.worktree({ repoName: "api", label: "y" });
    expect(await secondMachine.sessions({ argv: ["start", "--dir", "api", "--label", "y"] })).toBe(
      1
    );
    expect(secondMachine.io.stderr).toMatch(
      /worktree path already exists: .*worktrees\/y — `sessions resume --path .*` puts a session in it/
    );
    expect(secondMachine.git("worktree", "add")).toHaveLength(0);
  });

  it("refuses an invalid branch name before writing anything", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    expect(
      await machine.sessions({
        argv: ["start", "--dir", "api", "--label", "x", "--branch", "bad branch"],
      })
    ).toBe(1);
    expect(machine.io.stderr).toContain("invalid branch name: bad branch");
    expect(machine.git("worktree", "add")).toHaveLength(0);
  });

  it.each([
    ["hook", "hook failed"],
    ["checkout", "smudge filter lfs failed"],
  ] as const)("leaves nothing behind when git's add fails at the %s", async (step, detail) => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    machine.fail.worktreeAdd = step;
    const argv = ["start", "--dir", "api", "--label", "x"];
    expect(await machine.sessions({ argv })).toBe(1);
    expect(machine.io.stderr).toContain(
      `git worktree add failed: ${detail} — rolled back what this start created`
    );
    expect(machine.launches()).toEqual([]);
    expect(machine.repos.get(repo)!.worktrees).toEqual([]);
    expect(machine.repos.get(repo)!.branches.has("x")).toBe(false);
    expect(existsSync(join(repo, ".claude", "worktrees", "x"))).toBe(false);
    machine.fail.worktreeAdd = "";
    expect(await machine.sessions({ argv })).toBe(0);
  });

  it("keeps a branch that was already local when git's add fails", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    machine.repos.get(repo)!.branches.add("mine");
    machine.fail.worktreeAdd = "hook";
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--checkout", "mine"] })).toBe(
      1
    );
    expect(machine.io.stderr).toContain("git worktree add failed: hook failed");
    expect(machine.repos.get(repo)!.worktrees).toEqual([]);
    expect(machine.repos.get(repo)!.branches.has("mine")).toBe(true);
  });

  it("leaves alone a folder another start made after this one checked for it", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    const file = join(repo, ".claude", "worktrees", "x", "theirs.txt");
    machine.on.showRef = () => write({ file, body: "theirs\n" });
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toContain("worktree path already exists");
    expect(existsSync(file)).toBe(true);
    expect(machine.git("worktree", "add")).toEqual([]);
    expect(machine.git("worktree", "remove")).toEqual([]);
  });

  it("rolls back the worktree and branch when tmux will not start the session", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    machine.fail.newSession = true;
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toContain(
      "tmux new-session failed for 'wts-x' — rolled back what this start created"
    );
    // The worktree was created locked, and a lock outranks --force, so the rollback unlocks first.
    const verbs = machine.git("worktree").map((call) => call.args[1]);
    expect(verbs.indexOf("unlock")).toBeGreaterThan(verbs.indexOf("add"));
    expect(verbs.indexOf("remove")).toBeGreaterThan(verbs.indexOf("unlock"));
    expect(machine.git("worktree", "remove")[0]!.args).toContain("--force");
    expect(machine.repos.get(repo)!.worktrees).toEqual([]);
    expect(machine.repos.get(repo)!.branches.has("x")).toBe(false);
    expect(existsSync(join(repo, ".claude", "worktrees", "x"))).toBe(false);
  });

  it("dry-run changes nothing, fetches nothing, and shows the plan with the quoted launch", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.prs.set("1", { headRefName: "H", headRefOid: "abc1234", state: "OPEN" });
    const brief = write({ file: join(machine.home, "b.md"), body: "x" });
    expect(
      await machine.sessions({
        argv: [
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
        ],
      })
    ).toBe(0);
    expect(await machine.sessions({ argv: ["start", "--dir", "api", "--pr", "1", "-n"] })).toBe(0);
    expect(machine.io.stdout).toMatch(
      /pr {8}#1 \(H\), review branch never pushed\n {5}base {6}abc1234/
    );
    expect(machine.gitWrites()).toEqual([]);
    expect(machine.launches()).toHaveLength(0);
    await machine.sessions({
      argv: [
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
      ],
    });
    expect(machine.io.stdout).toContain("base      origin/main");
    expect(machine.io.stdout).toContain(
      `brief     ${brief} -> ${join(machine.root, "api/.claude/worktrees/x/.claude/session-brief.md")}`
    );
    expect(machine.io.stdout).toContain("install   npm ci");
    expect(machine.io.stdout).toMatch(
      /command {3}.*--remote-control x --name x -- 'Read \.claude\/session-brief\.md/
    );
    expect(existsSync(join(machine.root, "api", ".claude"))).toBe(false);
  });

  it("--install runs the repo's own command in the worktree, and only warns, with its output, when it fails", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    await machine.sessions({
      argv: ["start", "--dir", "api", "--label", "a", "--install", "pnpm install"],
    });
    expect(machine.calls({ command: "sh" })[0]!.args).toEqual(["-c", "pnpm install"]);
    expect(machine.calls({ command: "sh" })[0]!.options?.cwd).toBe(
      join(machine.root, "api/.claude/worktrees/a")
    );
    machine.fail.install = true;
    expect(
      await machine.sessions({
        argv: ["start", "--dir", "api", "--label", "b", "--install", "pnpm install"],
      })
    ).toBe(0);
    expect(machine.io.stderr).toContain(
      "--install failed (exit 1) — the session will need to run it\n  resolving\n  fetched 3\n  ERR_WORKSPACE\n"
    );
    expect(machine.launches()).toHaveLength(2);
  });

  describe("--checkout", () => {
    it("takes over a local branch as it stands: no -b, the label resume would derive, never moved", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      const repoState = machine.repos.get(repo)!;
      repoState.branches.add("claude/PROJ-42-thing");
      repoState.tips.set("claude/PROJ-42-thing", "feedbee");
      repoState.remotes = new Set(["claude/PROJ-42-thing"]);
      machine.revCounts.set("claude/PROJ-42-thing..origin/claude/PROJ-42-thing", 2);
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--checkout", "claude/PROJ-42-thing"],
        })
      ).toBe(0);
      const worktree = join(repo, ".claude", "worktrees", "PROJ-42-thing");
      expect(machine.git("fetch")[0]!.args).toEqual([
        "fetch",
        "--quiet",
        "origin",
        "claude/PROJ-42-thing",
      ]);
      expect(machine.git("worktree", "add")[0]!.args).toEqual([
        "worktree",
        "add",
        "-q",
        "--lock",
        "--reason",
        LOCK("wts-PROJ-42-thing"),
        worktree,
        "claude/PROJ-42-thing",
      ]);
      expect(repoState.worktrees[0]!.head).toBe("feedbee");
      expect(machine.launches()[0]!.args[3]).toBe("wts-PROJ-42-thing");
      expect(machine.io.stdout).toContain("repo      api (existing claude/PROJ-42-thing)");
      expect(machine.io.stdout).toContain(
        "note      local claude/PROJ-42-thing is 2 behind origin/claude/PROJ-42-thing — left as it is"
      );
    });

    it("makes a tracking branch when the branch is only on origin, and accepts the origin/ spelling", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.repos.get(repo)!.remotes = new Set(["PROJ-7-pr"]);
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--checkout", "origin/PROJ-7-pr"],
        })
      ).toBe(0);
      const worktree = join(repo, ".claude", "worktrees", "PROJ-7-pr");
      expect(machine.git("worktree", "add")[0]!.args.slice(6)).toEqual([
        "--track",
        "-b",
        "PROJ-7-pr",
        worktree,
        "origin/PROJ-7-pr",
      ]);
      expect(machine.io.stdout).toContain(
        "repo      api (origin/PROJ-7-pr -> PROJ-7-pr, tracking it)"
      );
    });

    it("refuses a branch that is nowhere, one checked out elsewhere, and --branch/--base/--pr beside it", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--checkout", "nope"] })
      ).toBe(1);
      expect(machine.io.stderr).toContain("no branch nope in api, locally or on origin");
      const repoState = machine.repos.get(repo)!;
      repoState.branches.add("parked");
      repoState.head = "parked";
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--checkout", "parked"] })
      ).toBe(1);
      expect(machine.io.stderr).toContain(`parked is checked out in the main checkout ${repo}`);
      const held = machine.worktree({ repoName: "api", label: "busy", branch: "PROJ-9" });
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--checkout", "PROJ-9"] })
      ).toBe(1);
      expect(machine.io.stderr).toContain(`PROJ-9 is already checked out in ${held}`);
      for (const extra of [
        ["--branch", "x"],
        ["--base", "main"],
        ["--pr", "3"],
      ]) {
        expect(
          await machine.sessions({
            argv: ["start", "--dir", "api", "--checkout", "PROJ-9", ...extra],
          })
        ).toBe(1);
        expect(machine.io.stderr).toContain(
          "--checkout takes over an existing branch as it stands"
        );
      }
      expect(machine.git("worktree", "add")).toHaveLength(0);
      expect(repo).toBeTruthy();
    });

    it("points --branch at --checkout when the branch already exists", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.repos.get(repo)!.branches.add("taken");
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--label", "x", "--branch", "taken"],
        })
      ).toBe(1);
      expect(machine.io.stderr).toContain(
        "branch taken already exists — `--checkout taken` takes it over"
      );
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });

    it("points a label at --checkout when origin already has that branch", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.repos.get(repo)!.remotes = new Set(["PROJ-77-teammate-work"]);
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--label", "PROJ-77-teammate-work"],
        })
      ).toBe(1);
      expect(machine.io.stderr).toContain(
        "branch PROJ-77-teammate-work already exists on origin — `--checkout PROJ-77-teammate-work` takes it over"
      );
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });

    it("never deletes the branch it took over when a later step rolls the start back", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      const repoState = machine.repos.get(repo)!;
      repoState.branches.add("mine");
      machine.fail.newSession = true;
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--checkout", "mine"] })
      ).toBe(1);
      expect(machine.git("branch", "-D")).toEqual([]);
      expect(repoState.branches.has("mine")).toBe(true);
    });
  });

  describe("survival", () => {
    it("reports a claude that exits at once, keeps the worktree, and names a resume to retry", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      machine.fail.diesFor.add("wts-x");
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--label", "x", "--prompt", "go", "--", "--bad"],
        })
      ).toBe(1);
      const worktree = join(repo, ".claude", "worktrees", "x");
      expect(machine.io.stdout).toContain("FAILED wts-x — claude exited within 0s of launch");
      expect(machine.io.stdout).toContain(
        `retry: sessions resume --path ${worktree} --prompt go -- --bad`
      );
      expect(machine.io.stdout).toContain(`see why: cd ${worktree} && `);
      expect(machine.io.stdout).not.toContain("=> started");
      expect(machine.io.stderr).toContain(
        `wts-x did not stay up — its worktree is kept at ${worktree}`
      );
      expect(existsSync(join(worktree, ".git"))).toBe(true);
    });
  });

  describe("launch preparation", () => {
    it("approves external includes for the worktree in .claude.json, preserving the rest", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const file = join(machine.home, ".claude.json");
      write({
        file,
        body: JSON.stringify({ theme: "dark", projects: { "/other": { extra: 1 } } }),
      });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] });
      const worktree = join(machine.root, "api/.claude/worktrees/x");
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        theme: "dark",
        projects: {
          "/other": { extra: 1 },
          [worktree]: {
            hasClaudeMdExternalIncludesApproved: true,
            hasClaudeMdExternalIncludesWarningShown: true,
          },
        },
      });
    });

    it("skips quietly when there is no .claude.json, and warns when no folder above is trusted", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "a"] });
      expect(machine.io.stderr).toBe("");
      expect(existsSync(join(machine.home, ".claude.json"))).toBe(false);
      write({ file: join(machine.home, ".claude.json"), body: JSON.stringify({ projects: {} }) });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "b"] });
      expect(machine.io.stderr).toMatch(
        /no trusted folder above .*worktrees\/b — wts-b will wait at the trust prompt/
      );
      expect(machine.io.stderr).toContain("answer it once with: tmux attach -t wts-b");
    });

    it("stays quiet when a parent of the worktree is trusted", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      write({
        file: join(machine.home, ".claude.json"),
        body: JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } }),
      });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "a"] });
      expect(machine.io.stderr).toBe("");
    });
  });

  describe("the worktree-created hook", () => {
    const hookFile = ({ home, mode = 0o755 }: { home: string; mode?: number }) => {
      const file = write({
        file: join(home, ".config", "sessions", "hooks", "worktree-created"),
        body: "#!/bin/sh\n",
      });
      chmodSync(file, mode);
      return file;
    };

    it("runs in the new worktree before --install and the launch, with every documented variable", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      const hook = hookFile({ home: machine.home });
      await machine.sessions({
        argv: ["start", "--dir", "api", "--label", "x", "--install", "npm ci"],
      });
      const worktree = join(repo, ".claude", "worktrees", "x");
      const call = machine.exec.calls.find((call) => call.command === hook)!;
      expect(call.args).toEqual([worktree, repo]);
      expect(call.options?.cwd).toBe(worktree);
      expect(call.options?.env).toMatchObject({
        SESSIONS_LABEL: "x",
        SESSIONS_BRANCH: "x",
        SESSIONS_HARNESS: "claude",
        SESSIONS_ROOT: "code",
      });
      // No account map, so no account; nothing about accounts appears.
      expect(call.options?.env).not.toHaveProperty("SESSIONS_ACCOUNT");
      const at = (matches: (call: (typeof machine.exec.calls)[number]) => boolean) =>
        machine.exec.calls.findIndex(matches);
      expect(at((call) => call.command === hook)).toBeLessThan(at((call) => call.command === "sh"));
      expect(at((call) => call.command === "sh")).toBeLessThan(
        at((call) => call.args[0] === "new-session")
      );
      expect(machine.io.stderr).toContain("running ~/.config/sessions/hooks/worktree-created");
    });

    it("passes the account with a map, in that account's environment, and no root outside one", async () => {
      const machine = makeMachine({ accounts: "personal\t~/.claude\nwork\t~/.claude-work\n" });
      const out = join(machine.home, "elsewhere");
      mkdirSync(out);
      machine.repo({ name: "../elsewhere/api" });
      const hook = hookFile({ home: machine.home });
      await machine.sessions({
        argv: ["start", "--dir", join(out, "api"), "--label", "x", "--account", "work"],
      });
      const env = machine.exec.calls.find((call) => call.command === hook)!.options!.env!;
      expect(env.SESSIONS_ACCOUNT).toBe("work");
      expect(env.CLAUDE_CONFIG_DIR).toBe(join(machine.home, ".claude-work"));
      expect(env).not.toHaveProperty("SESSIONS_ROOT");
    });

    it("warns about a failing hook and launches anyway", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      hookFile({ home: machine.home });
      machine.fail.hook = true;
      expect(await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] })).toBe(0);
      expect(machine.io.stderr).toContain("worktree-created failed (exit 3) — launching anyway");
      // The hook's stdout is shown too: a shell hook reports with echo as often as with >&2.
      expect(machine.io.stderr).toContain("copying config\n          no .env template\n");
      expect(machine.launches()).toHaveLength(1);
    });

    it("skips a hook that is not executable, saying so, and runs none when there is none", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const hook = hookFile({ home: machine.home, mode: 0o644 });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] });
      expect(machine.exec.calls.some((call) => call.command === hook)).toBe(false);
      expect(machine.io.stderr).toContain("is not executable, so it was skipped");
      rmSync(hook);
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "y"] });
      expect(machine.io.stderr).not.toContain("worktree-created");
    });

    it("names the hook in a dry run without running it, and is not run again on a resume or restart", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const hook = hookFile({ home: machine.home });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x", "-n"] });
      expect(machine.io.stdout).toContain("hook      ~/.config/sessions/hooks/worktree-created");
      expect(machine.exec.calls.some((call) => call.command === hook)).toBe(false);
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] });
      // --force: a session launched here never registers with the fake claude.
      await machine.sessions({ argv: ["stop", "--label", "x", "--dir", "api", "--force"] });
      await machine.sessions({ argv: ["resume", "--label", "x", "--dir", "api"] });
      await machine.sessions({ argv: ["restart", "--label", "x", "--force"] });
      expect(machine.launches()).toHaveLength(3);
      expect(machine.exec.calls.filter((call) => call.command === hook)).toHaveLength(1);
    });

    it("runs once in a worktree start did not create, on its first resume", async () => {
      const machine = makeMachine();
      const repo = machine.repo({ name: "api" });
      const worktree = machine.worktree({ repoName: "api", label: "by-hand" });
      const hook = hookFile({ home: machine.home });
      const runs = () => machine.exec.calls.filter((call) => call.command === hook);
      await machine.sessions({ argv: ["resume", "--path", worktree, "-n"] });
      expect(machine.io.stdout).toContain(
        "would run ~/.config/sessions/hooks/worktree-created first"
      );
      expect(runs()).toHaveLength(0);
      await machine.sessions({ argv: ["resume", "--path", worktree] });
      expect(runs()).toHaveLength(1);
      expect(runs()[0]!.args).toEqual([worktree, repo]);
      expect(runs()[0]!.options?.env).toMatchObject({
        SESSIONS_LABEL: "by-hand",
        SESSIONS_BRANCH: "claude/by-hand",
      });
      await machine.sessions({ argv: ["restart", "--label", "by-hand", "--force", "-n"] });
      expect(machine.io.stdout).not.toContain("would run");
      await machine.sessions({ argv: ["restart", "--label", "by-hand", "--force"] });
      expect(runs()).toHaveLength(1);
    });

    it("runs on a restart before the kill, and a failure counts as its one run", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
      const hook = hookFile({ home: machine.home });
      machine.fail.hook = true;
      expect(await machine.sessions({ argv: ["restart", "--label", "x"] })).toBe(0);
      const at = (matches: (call: (typeof machine.exec.calls)[number]) => boolean) =>
        machine.exec.calls.findIndex(matches);
      expect(at((call) => call.command === hook)).toBeGreaterThan(-1);
      expect(at((call) => call.command === hook)).toBeLessThan(
        at((call) => call.args[0] === "kill-session")
      );
      await machine.sessions({ argv: ["restart", "--label", "x", "--force"] });
      expect(machine.exec.calls.filter((call) => call.command === hook)).toHaveLength(1);
    });
  });

  describe("accounts", () => {
    const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

    it("launches through env, remembers the account in the worktree's git dir, and shows it", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      write({
        file: join(machine.home, ".config", "sessions", "accounts"),
        body: map(machine.home),
      });
      await machine.sessions({
        argv: ["start", "--dir", "api", "--label", "x", "--account", "work"],
      });
      expect(machine.launches()[0]!.args.slice(6, 8)).toEqual([
        "env",
        `CLAUDE_CONFIG_DIR=${machine.home}/.claude-work`,
      ]);
      expect(readFileSync(join(machine.home, "gitdirs", "x", "sessions-account"), "utf8")).toBe(
        "work\n"
      );
      expect(machine.io.stdout).toContain("account   work   (--account)");
      // Approval goes in the .claude.json of the account the session runs on.
      write({ file: join(machine.home, ".claude-work", ".claude.json"), body: "{}" });
      await machine.sessions({
        argv: ["start", "--dir", "api", "--label", "y", "--account", "work"],
      });
      expect(
        JSON.parse(readFileSync(join(machine.home, ".claude-work", ".claude.json"), "utf8"))
          .projects
      ).toBeDefined();
    });

    it("refuses an unknown account before anything is created", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      write({
        file: join(machine.home, ".config", "sessions", "accounts"),
        body: map(machine.home),
      });
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--label", "x", "--account", "typo"],
        })
      ).toBe(1);
      expect(machine.io.stderr).toMatch(
        /unknown account 'typo' \(from --account\) — .* has: personal work/
      );
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });

    it("writes no account file with no map", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x"] });
      expect(existsSync(join(machine.home, "gitdirs", "x", "sessions-account"))).toBe(false);
      expect(machine.io.stdout).not.toContain("account");
    });
  });

  describe("what makes a call a worktree call", () => {
    it("refuses --continue, a second --dir, a worktree flag with no --dir, and --session", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      machine.repo({ name: "web" });
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--label", "x", "--continue"] })
      ).toBe(1);
      expect(machine.io.stderr).toMatch(
        /--continue is refused for a worktree — a fresh worktree has no conversation/
      );
      expect(
        await machine.sessions({ argv: ["start", "--dir", "api", "--dir", "web", "--label", "x"] })
      ).toBe(1);
      expect(machine.io.stderr).toMatch(/exactly one --dir \(got 2\)/);
      expect(await machine.sessions({ argv: ["start", "--label", "x"] })).toBe(1);
      expect(machine.io.stderr).toMatch(/exactly one --dir/);
      expect(
        await machine.sessions({
          argv: ["start", "--dir", "api", "--label", "x", "--session", "y"],
        })
      ).toBe(1);
      expect(machine.io.stderr).toMatch(/--session names a primary session/);
      expect(machine.launches()).toHaveLength(0);
    });

    it("keeps --dir alone a primary session", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      await machine.sessions({ argv: ["start", "--dir", "api"] });
      expect(machine.launches()[0]!.args[3]).toBe("ps-api");
      expect(machine.git("worktree", "add")).toHaveLength(0);
    });
  });
});
