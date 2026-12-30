import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Context } from "../machine/context.ts";
import { assertWorktreeSession } from "../machine/names.ts";
import { planStopWorktrees } from "../worktree/restart.ts";
import { jsonl, readRoster, write } from "./helpers.ts";
import { makeMachine } from "./machine.ts";

const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

describe("resume", () => {
  it("puts a session into one worktree, named after its branch, always continuing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({
      repoName: "api",
      label: "PROJ-210-fix",
      branch: "claude/PROJ-210-fix",
    });
    machine.conversation({ dir: worktree });
    expect(
      await machine.sessions({ argv: ["resume", "--dir", "api", "--label", "PROJ-210-fix"] })
    ).toBe(0);
    expect(machine.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-210-fix",
      "-c",
      worktree,
      machine.claude,
      "--remote-control",
      "PROJ-210-fix",
      "--name",
      "PROJ-210-fix",
      "--continue",
    ]);
    expect(machine.io.stdout).toBe("=> resumed wts-PROJ-210-fix\n");
    expect(machine.gitWrites()).toEqual([]);
  });

  it("derives the label from the branch minus claude/ and the repo's branch prefix, not the directory", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api", config: { "sessions.branchPrefix": "cc/" } });
    machine.worktree({
      repoName: "api",
      label: "awesome-matsumoto-fd81fb",
      branch: "cc/PROJ-9-real-name",
    });
    machine.worktree({ repoName: "api", label: "other-dir", branch: "claude/PROJ-8" });
    await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
    expect(
      machine
        .launches()
        .map((call) => call.args[3])
        .sort()
    ).toEqual(["wts-PROJ-8", "wts-PROJ-9-real-name"]);
    expect(machine.io.stdout).toContain("--\n2 of 2 resumed");
  });

  it("selects by label, directory name or full path within the repo, and refuses one it cannot find", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const first = machine.worktree({ repoName: "api", label: "dir-a", branch: "claude/label-a" });
    machine.worktree({ repoName: "api", label: "dir-b", branch: "claude/label-b" });
    await machine.sessions({ argv: ["resume", "--dir", "api", "--label", "dir-a"] });
    await machine.sessions({ argv: ["resume", "--dir", "api", "--label", first] });
    expect(machine.launches().map((call) => call.args[3])).toEqual(["wts-label-a"]);
    expect(await machine.sessions({ argv: ["resume", "--dir", "api", "--label", "nope"] })).toBe(1);
    expect(machine.io.stderr).toMatch(
      /no worktree 'nope' in api — `sessions list` shows what is on disk/
    );
  });

  it("takes a worktree wherever it lives by --path, with no --repo", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({
      repoName: "api",
      label: "x",
      dir: join(machine.home, "staging", "handmade"),
      branch: "feature/staged",
    });
    expect(await machine.sessions({ argv: ["resume", "--path", worktree] })).toBe(0);
    expect(machine.launches()[0]!.args.slice(3, 6)).toEqual(["wts-feature-staged", "-c", worktree]);
    // The directory is a hand-made one: nothing git-side was touched.
    expect(machine.gitWrites()).toEqual([]);
  });

  it("--path with --label names the session; --path refuses the main checkout and a stranger's repo", async () => {
    const machine = makeMachine();
    const api = machine.repo({ name: "api" });
    machine.repo({ name: "web" });
    const worktree = machine.worktree({
      repoName: "api",
      label: "x",
      dir: join(machine.home, "stage"),
      branch: "b",
    });
    await machine.sessions({
      argv: ["resume", "--path", worktree, "--label", "Named Differently"],
    });
    expect(machine.launches()[0]!.args[3]).toBe("wts-Named-Differently");
    expect(await machine.sessions({ argv: ["resume", "--path", api] })).toBe(1);
    expect(machine.io.stderr).toMatch(/is the main checkout of api, not a linked worktree/);
    expect(await machine.sessions({ argv: ["resume", "--dir", "web", "--path", worktree] })).toBe(
      1
    );
    expect(machine.io.stderr).toMatch(/belongs to api, not to the --dir named/);
    expect(await machine.sessions({ argv: ["resume", "--path", "/no/such"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/\/no\/such is not a git worktree/);
  });

  it("starts fresh where --continue would find nothing: no transcript, or only a claude -p one", async () => {
    // Each case: the transcripts' entrypoints, and whether --continue should be passed.
    const cases: [string, string[], boolean][] = [
      ["no transcript", [], false],
      ["only a -p run", ["sdk-cli"], false],
      ["a Desktop conversation", ["claude-desktop"], true],
      ["a -p run beside a CLI one", ["sdk-cli", "cli"], true],
    ];
    for (const [why, entrypoints, continueConversation] of cases) {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const worktree = machine.worktree({ repoName: "api", label: "x", conversation: false });
      for (const entrypoint of entrypoints) machine.conversation({ dir: worktree, entrypoint });
      expect(
        await machine.sessions({ argv: ["resume", "--dir", "api", "--label", "x"] }),
        why
      ).toBe(0);
      expect(machine.launches()[0]!.args.includes("--continue"), why).toBe(continueConversation);
      expect(machine.io.stdout, why).toBe("=> resumed wts-x\n");
    }
  });

  it("a sweep skips a worktree nothing was ever said in, which naming it still starts", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "used" });
    const blank = machine.worktree({ repoName: "api", label: "blank", conversation: false });
    // What an earlier blank launch leaves: a transcript with no prompt and no reply.
    write({
      file: join(
        machine.home,
        ".claude",
        "projects",
        blank.replace(/[^A-Za-z0-9]/g, "-"),
        "b.jsonl"
      ),
      body: jsonl(
        { type: "custom-title", customTitle: "blank" },
        { type: "attachment", entrypoint: "cli", cwd: blank },
        { type: "user", entrypoint: "cli", isMeta: true, message: { content: "caveat" } }
      ),
    });
    for (const sweep of [
      ["resume", "--all", "-n"],
      ["resume", "--dir", "api", "--kind", "worktree"],
    ]) {
      expect(await machine.sessions({ argv: sweep })).toBe(0);
      expect(machine.io.stderr).toBe(
        `SKIP wts-blank — no conversation to resume — \`sessions resume --path ${blank}\` starts a fresh one\n`
      );
    }
    expect(machine.launches().map((call) => call.args[3])).toEqual(["wts-used"]);
    await machine.sessions({ argv: ["resume", "--path", blank] });
    expect(machine.launches()[1]!.args[3]).toBe("wts-blank");
    expect(machine.launches()[1]!.args).not.toContain("--continue");
  });

  it("a sweep keeps a worktree whose conversation is on another account", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    machine.worktree({ repoName: "api", label: "a" });
    await machine.sessions({
      argv: ["resume", "--all", "--kind", "worktree", "--account", "work"],
    });
    expect(machine.launches().map((call) => call.args[3])).toEqual(["wts-a"]);
  });

  it("checks every launch survived, once per pass, and fails the ones that did not", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.repo({ name: "alpha" });
    machine.repo({ name: "api" });
    const one = machine.worktree({ repoName: "api", label: "one" });
    machine.worktree({ repoName: "api", label: "two" });
    machine.fail.diesFor.add("wts-one");
    machine.fail.diesFor.add("ps-alpha");
    expect(await machine.sessions({ argv: ["resume", "--all"] })).toBe(1);
    expect(machine.io.stdout).toContain("FAILED wts-one — claude exited within 0s of launch\n");
    expect(machine.io.stdout).toContain(`     retry: sessions resume --path ${one}\n`);
    expect(machine.io.stdout).toContain("FAILED ps-alpha — claude exited within 0s of launch\n");
    expect(machine.io.stdout).toContain("     retry: sessions resume --dir alpha\n");
    expect(machine.io.stdout).toMatch(/--\n1 of 3 resumed\n$/);
  });

  it("resume --all spans the roster's primaries and every linked worktree", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.conversation({ dir: machine.repo({ name: "alpha" }) });
    machine.repo({ name: "api" });
    machine.repo({ name: "web" });
    machine.conversation({ dir: machine.worktree({ repoName: "api", label: "one" }) });
    machine.conversation({ dir: machine.worktree({ repoName: "web", label: "two" }) });
    expect(await machine.sessions({ argv: ["resume", "--all"] })).toBe(0);
    expect(machine.launches().map((call) => call.args[3])).toEqual([
      "ps-alpha",
      "wts-one",
      "wts-two",
    ]);
    expect(machine.launches().every((call) => call.args.includes("--continue"))).toBe(true);
    expect(machine.io.stdout).toBe(
      "=> resumed ps-alpha\n=> resumed wts-one\n=> resumed wts-two\n--\n3 of 3 resumed\n"
    );
  });

  it("--kind narrows --all to one kind", async () => {
    const machineWithBothKinds = () => {
      const machine = makeMachine({ roster: "alpha\tAlpha\n" });
      machine.repo({ name: "alpha" });
      machine.repo({ name: "api" });
      machine.worktree({ repoName: "api", label: "one" });
      return machine;
    };
    const machine = machineWithBothKinds();
    await machine.sessions({ argv: ["resume", "--all", "--kind", "worktree"] });
    expect(machine.launches().map((call) => call.args[3])).toEqual(["wts-one"]);
    const primaryMachine = machineWithBothKinds();
    await primaryMachine.sessions({ argv: ["resume", "--all", "--kind", "primary"] });
    expect(primaryMachine.launches().map((call) => call.args[3])).toEqual(["ps-alpha"]);
    expect(await primaryMachine.sessions({ argv: ["resume", "--all", "--kind", "nope"] })).toBe(1);
    expect(primaryMachine.io.stderr).toMatch(/--kind takes primary or worktree, not 'nope'/);
  });

  it("does not mistake a worktree for a repo when sweeping, nor list the main checkout as linked", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    // A linked worktree sitting directly under the code root has a .git FILE, not a directory.
    const worktree = machine.worktree({
      repoName: "api",
      label: "x",
      dir: join(machine.root, "api-wt"),
    });
    await machine.sessions({ argv: ["resume", "--all", "--kind", "worktree"] });
    expect(machine.launches().map((call) => call.args[5])).toEqual([worktree]);
  });

  describe("skips, each with its reason", () => {
    it("a worktree already held by a registered session, or by an unregistered tmux claude", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const first = machine.worktree({ repoName: "api", label: "a" });
      const second = machine.worktree({ repoName: "api", label: "b" });
      machine.agents.push({ pid: 77, cwd: first, status: "idle", name: "Desktop pane" });
      machine.live({ name: "other-name", dir: second, agent: { registered: false } });
      await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
      expect(machine.io.stdout).toContain("=> already running wts-a (pid 77, idle) — left alone");
      expect(machine.io.stdout).toContain(
        "=> already running wts-b (tmux session other-name, not registered yet) — left alone"
      );
      expect(machine.io.stdout).toContain("--\n0 of 2 resumed");
      expect(machine.launches()).toHaveLength(0);
    });

    it("a detached HEAD, with the command that clears it — and --reattach for one a branch sits on", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const stranded = machine.worktree({ repoName: "api", label: "s", branch: null });
      const attached = machine.worktree({ repoName: "api", label: "t", branch: null });
      machine.pointsAt.set(attached, "PROJ-510");
      await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
      expect(machine.io.stderr).toMatch(
        /SKIP wts-s — detached at [0-9a-f]{7}, on no branch — `git branch <name> [0-9a-f]{7}` first/
      );
      expect(machine.io.stderr).toMatch(
        /SKIP wts-t — detached at [0-9a-f]{7} — `git checkout PROJ-510` reattaches it, or pass --reattach/
      );
      expect(stranded).not.toEqual(attached);
      expect(machine.gitWrites()).toEqual([]);
      expect(machine.launches()).toHaveLength(0);
    });

    it("--reattach checks the branch out, then resumes under it; dry-run only says so", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const worktree = machine.worktree({ repoName: "api", label: "t", branch: null });
      machine.pointsAt.set(worktree, "PROJ-510");
      await machine.sessions({
        argv: ["resume", "--dir", "api", "--kind", "worktree", "--reattach", "-n"],
      });
      expect(machine.io.stdout).toContain(
        "=> would resume wts-PROJ-510\n     would reattach to PROJ-510"
      );
      expect(machine.gitWrites()).toEqual([]);
      expect(machine.launches()).toHaveLength(0);
      await machine.sessions({
        argv: ["resume", "--dir", "api", "--kind", "worktree", "--reattach"],
      });
      expect(machine.gitWrites()).toEqual(["checkout --quiet PROJ-510"]);
      expect(machine.io.stdout).toContain("=> resumed wts-PROJ-510\n     reattached to PROJ-510");
      expect(machine.launches()[0]!.args[3]).toBe("wts-PROJ-510");
    });

    it("--reattach skips, rather than fails, when git refuses the checkout; and never touches a stranded HEAD", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      const worktree = machine.worktree({ repoName: "api", label: "t", branch: null });
      const stranded = machine.worktree({ repoName: "api", label: "u", branch: null });
      machine.pointsAt.set(worktree, "B");
      machine.fail.checkout = true;
      await machine.sessions({
        argv: ["resume", "--dir", "api", "--kind", "worktree", "--reattach"],
      });
      expect(machine.io.stderr).toContain(
        "SKIP wts-t — could not check out B — is it checked out elsewhere?"
      );
      expect(machine.io.stderr).toContain("SKIP wts-u — detached at");
      expect(worktree).not.toEqual(stranded);
      expect(machine.launches()).toHaveLength(0);
    });

    it("a name already taken, and two worktrees claiming one name in a run", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      machine.repo({ name: "web" });
      const first = machine.worktree({ repoName: "api", label: "a", branch: "claude/same" });
      machine.worktree({ repoName: "web", label: "b", branch: "claude/same" });
      machine.live({ name: "wts-taken", dir: "/elsewhere", agent: {} });
      const taken = machine.worktree({ repoName: "api", label: "t", branch: "claude/taken" });
      await machine.sessions({ argv: ["resume", "--all", "--kind", "worktree"] });
      expect(machine.io.stderr).toContain(
        `SKIP wts-taken — tmux session wts-taken is taken — name this one differently with \`sessions resume --path ${taken} --label <name>\``
      );
      // The first launch took the name in tmux, so the second finds it taken.
      expect(machine.io.stderr).toMatch(
        /tmux session wts-same is taken — name this one differently/
      );
      expect(machine.launches().map((call) => call.args[5])).toEqual([first]);
      // A dry run launches nothing, so it is the claim made within the run that catches it.
      machine.tmux.clear();
      await machine.sessions({ argv: ["resume", "--all", "--kind", "worktree", "-n"] });
      expect(machine.io.stderr).toMatch(
        /another worktree claimed wts-same this run — name this one with/
      );
    });

    it("residue with no .git link, and a remembered account the map has lost", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      write({
        file: join(machine.home, ".config", "sessions", "accounts"),
        body: map(machine.home),
      });
      const gone = machine.worktree({ repoName: "api", label: "g", residue: true });
      const lost = machine.worktree({ repoName: "api", label: "l" });
      write({ file: join(machine.home, "gitdirs", "l", "sessions-account"), body: "ghost\n" });
      await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
      expect(machine.io.stderr).toContain(
        "SKIP wts-g — residue, no .git link — inspect and remove it by hand, then `git worktree prune`"
      );
      expect(machine.io.stderr).toMatch(
        /SKIP wts-l — unknown account 'ghost' \(from the worktree's remembered account\)/
      );
      expect(gone).not.toEqual(lost);
      expect(machine.launches()).toHaveLength(0);
    });

    it("exits 1 when a launch itself failed", async () => {
      const machine = makeMachine();
      machine.repo({ name: "api" });
      machine.worktree({ repoName: "api", label: "a" });
      machine.fail.newSession = true;
      expect(
        await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] })
      ).toBe(1);
      expect(machine.io.stdout).toContain("FAILED");
    });
  });

  it("launches on the worktree's remembered account, and remembers it again", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    const worktree = machine.worktree({ repoName: "api", label: "a" });
    write({ file: join(machine.home, "gitdirs", "a", "sessions-account"), body: "work\n" });
    await machine.sessions({ argv: ["resume", "--path", worktree] });
    expect(machine.launches()[0]!.args.slice(6, 8)).toEqual([
      "env",
      `CLAUDE_CONFIG_DIR=${machine.home}/.claude-work`,
    ]);
    expect(machine.io.stdout).toContain("account work");
    expect(readFileSync(join(machine.home, "gitdirs", "a", "sessions-account"), "utf8")).toBe(
      "work\n"
    );
    // --account overrides what the worktree remembers.
    await machine.sessions({
      argv: ["restart", "--label", "a", "--account", "personal", "--force"],
    });
    expect(readFileSync(join(machine.home, "gitdirs", "a", "sessions-account"), "utf8")).toBe(
      "personal\n"
    );
  });

  it("is idempotent: re-running over live sessions launches nothing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "a" });
    await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
    expect(machine.launches()).toHaveLength(1);
    await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
    expect(machine.launches()).toHaveLength(1);
    expect(machine.io.stdout).toContain(
      "already running wts-a (tmux session wts-a, not registered yet)"
    );
  });

  it("--prompt needs exactly one worktree; --resume after -- replaces --continue; --continue is refused", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "a" });
    machine.worktree({ repoName: "api", label: "b" });
    expect(
      await machine.sessions({
        argv: ["resume", "--dir", "api", "--kind", "worktree", "--prompt", "go"],
      })
    ).toBe(1);
    expect(machine.io.stderr).toContain("--prompt needs exactly one session");
    await machine.sessions({
      argv: ["resume", "--dir", "api", "--label", "a", "--prompt", "go", "--", "--resume", "abc"],
    });
    expect(machine.launches()[0]!.args.slice(6)).toEqual([
      machine.claude,
      "--remote-control",
      "a",
      "--name",
      "a",
      "--resume",
      "abc",
      "--",
      "go",
    ]);
    expect(await machine.sessions({ argv: ["resume", "--all", "--continue"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/resume: --continue is not needed — resume always resumes/);
    expect(await machine.sessions({ argv: ["resume", "--all", "--prompt", "go"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/--prompt needs exactly one session/);
  });

  it("never sends one --prompt to several sessions, of either kind", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.repo({ name: "web" });
    for (const argv of [
      ["resume", "--all", "--kind", "primary", "--prompt", "go"],
      ["resume", "--dir", "api", "--dir", "web", "--prompt", "go"],
      ["start", "--dir", "api", "--dir", "web", "--prompt", "go"],
      ["restart", "--all", "--kind", "primary", "--prompt", "go"],
      ["restart", "--dir", "api", "--dir", "web", "--prompt", "go"],
    ]) {
      machine.io.stderr = "";
      expect(await machine.sessions({ argv: [...argv, "-n"] })).toBe(1);
      expect(machine.io.stderr).toMatch(/--prompt needs exactly one session/);
    }
  });

  it("refuses the combinations that make no sense", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.repo({ name: "web" });
    machine.worktree({ repoName: "api", label: "a" });
    const cases: [string[], RegExp][] = [
      [["resume"], /name --dir, --label with --dir, --path, or pass --all/],
      [["resume", "--label", "a"], /--label needs exactly one --dir/],
      [
        ["resume", "--dir", "api", "--dir", "web", "--label", "a"],
        /--label needs exactly one --dir/,
      ],
      [["resume", "--all", "--label", "a"], /--all and --dir\/--label\/--path together/],
      [
        ["resume", "--dir", "api", "--label", "a", "--kind", "primary"],
        /name worktrees, which --kind primary excludes/,
      ],
      [["resume", "--dir", "api", "--reattach"], /--reattach is for worktrees/],
      [
        ["resume", "--dir", "api", "--path", "x", "--label", "a", "--label", "b"],
        /one --path, one --label/,
      ],
    ];
    for (const [argv, pattern] of cases) {
      expect(await machine.sessions({ argv })).toBe(1);
      expect(machine.io.stderr).toMatch(pattern);
    }
    expect(machine.launches()).toHaveLength(0);
  });

  it("dry-run launches nothing and shows each command", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "a" });
    machine.conversation({ dir: worktree });
    expect(
      await machine.sessions({
        argv: ["resume", "--dir", "api", "--kind", "worktree", "-n", "--", "--model", "opus"],
      })
    ).toBe(0);
    expect(machine.io.stdout).toContain(
      `=> would resume wts-a\n     in ${worktree}, branch claude/a`
    );
    expect(machine.io.stdout).toMatch(
      /\n {5}\S*claude --remote-control a --name a --continue --model opus/
    );
    expect(machine.launches()).toHaveLength(0);
  });

  it("primary resume of a repo that has worktrees is still the primary session", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "a" });
    await machine.sessions({ argv: ["resume", "--dir", "api"] });
    expect(machine.launches().map((call) => call.args[3])).toEqual(["ps-api"]);
  });
});

describe("restart", () => {
  it("kills and relaunches the session in the same worktree under the same name, continuing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "PROJ-514-admin" });
    machine.conversation({ dir: worktree });
    machine.live({ name: "wts-PROJ-514-admin", dir: worktree, agent: { name: "PROJ-514-admin" } });
    expect(await machine.sessions({ argv: ["restart", "--label", "PROJ-514-admin"] })).toBe(0);
    expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-PROJ-514-admin"]);
    expect(machine.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-514-admin",
      "-c",
      worktree,
      machine.claude,
      "--remote-control",
      "PROJ-514-admin",
      "--name",
      "PROJ-514-admin",
      "--continue",
    ]);
    expect(machine.io.stdout).toMatch(/=> restarted wts-PROJ-514-admin \(was pid \d+, idle\)\n$/);
    expect(machine.io.stdout).toContain("Desktop may show restarted sessions as archived");
    expect(machine.gitWrites()).toEqual([]);
  });

  it("keeps the session name even when the branch has been renamed since", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({
      repoName: "api",
      label: "x",
      branch: "claude/renamed-later",
    });
    machine.live({ name: "wts-original-name", dir: worktree });
    await machine.sessions({ argv: ["restart", "--label", "original-name"] });
    expect(machine.launches()[0]!.args[3]).toBe("wts-original-name");
  });

  it("--all spans both kinds, primaries first, and says the Desktop note once", async () => {
    const machine = makeMachine();
    const api = machine.repo({ name: "api" });
    machine.repo({ name: "alpha" });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.conversation({ dir: worktree });
    machine.conversation({ dir: join(machine.root, "alpha") });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "wts-x", dir: worktree });
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(0);
    expect(machine.launches().map((call) => call.args[3])).toEqual(["ps-alpha", "wts-x"]);
    expect(machine.io.stdout.match(/Desktop may show/g)).toHaveLength(1);
    expect(machine.launches().every((call) => call.args.includes("--continue"))).toBe(true);
    expect(api).toBeTruthy();
  });

  it("--all --kind worktree leaves primaries alone", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.repo({ name: "alpha" });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree"] });
    expect(machine.kills().map((call) => call.args[2])).toEqual(["=wts-x"]);
  });

  it("refuses a session whose worktree is gone, and --force does not override that", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-x", dir: join(machine.root, "api", ".claude", "worktrees", "x") });
    expect(await machine.sessions({ argv: ["restart", "--label", "x", "--force"] })).toBe(1);
    expect(machine.io.stderr).toMatch(
      /SKIP wts-x — worktree gone \(.*worktrees\/x\)\n {5}recreate it on its branch/
    );
    expect(machine.io.stderr).toContain("the transcript survives in projects/");
    expect(machine.kills()).toHaveLength(0);
    expect(machine.launches()).toHaveLength(0);
  });

  it("skips a busy or unregistered session unless --force, and exits 1", async () => {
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
    machine.live({ name: "wts-ok", dir: machine.worktree({ repoName: "api", label: "ok" }) });
    expect(await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree"] })).toBe(1);
    expect(machine.io.stderr).toContain(
      "SKIP wts-busy — status busy (mid-task); pass --force to restart anyway"
    );
    expect(machine.io.stderr).toContain(
      "SKIP wts-new — not registered yet; wait a few seconds and retry"
    );
    expect(machine.kills().map((call) => call.args[2])).toEqual(["=wts-ok"]);
    expect(machine.io.stdout).toContain("--\n1 of 3 restarted");
    expect(
      await machine.sessions({ argv: ["restart", "--label", "busy", "--label", "new", "--force"] })
    ).toBe(0);
    expect(machine.kills()).toHaveLength(3);
  });

  it("restores the account from the worktree, falls back to the one running, and reports a move", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.live({ name: "wts-x", dir: worktree, agent: { account: "personal" } });
    // Nothing remembered: the account it is running on is the right one to bring it back on.
    await machine.sessions({ argv: ["restart", "--label", "x"] });
    expect(machine.launches()[0]!.args.slice(6, 9)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
    expect(readFileSync(join(machine.home, "gitdirs", "x", "sessions-account"), "utf8")).toBe(
      "personal\n"
    );
    machine.agents.length = 0;
    machine.agents.push({
      pid: [...machine.tmux.values()][0]!.pid,
      cwd: worktree,
      status: "idle",
      name: "x",
    });
  });

  it("--account moves a session and says its conversation stays behind", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.live({ name: "wts-x", dir: worktree });
    // Registry entries are tagged with the account they were read from: the fake answers for both
    // accounts, so the session reads as running on the first (personal).
    await machine.sessions({ argv: ["restart", "--label", "x", "--account", "work", "-n"] });
    expect(machine.io.stdout).toContain(
      "     account personal -> work — shows in that account's Remote Control; --continue finds no conversation there"
    );
    expect(machine.kills()).toHaveLength(0);
  });

  it("refuses an unknown --account before killing anything", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    expect(await machine.sessions({ argv: ["restart", "--label", "x", "--account", "typo"] })).toBe(
      1
    );
    expect(machine.io.stderr).toMatch(/unknown account 'typo'/);
    expect(machine.kills()).toHaveLength(0);
  });

  it("skips, without killing, a session whose remembered account the map has lost", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    write({ file: join(machine.home, "gitdirs", "x", "sessions-account"), body: "ghost\n" });
    expect(await machine.sessions({ argv: ["restart", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/SKIP wts-x — unknown account 'ghost'/);
    expect(machine.kills()).toHaveLength(0);
  });

  it("reports a session that was killed but did not come back, with how to retry", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.live({ name: "wts-x", dir: worktree });
    machine.fail.newSession = true;
    expect(await machine.sessions({ argv: ["restart", "--label", "x"] })).toBe(1);
    expect(machine.io.stdout).toContain(
      `FAILED wts-x — killed, but it did not come back up: duplicate session\n     retry: sessions resume --path ${worktree}`
    );
  });

  it("launches nothing over a session that could not be killed", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    machine.fail.killFor.add("wts-x");
    expect(await machine.sessions({ argv: ["restart", "--label", "x"] })).toBe(1);
    expect(machine.io.stdout).toContain(
      "FAILED wts-x — tmux kill-session failed for 'wts-x': server is busy\n     retry: sessions restart --label x"
    );
    expect(machine.launches()).toEqual([]);
  });

  it("--label with --dir requires the session's worktree to belong to that repo", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.repo({ name: "web" });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    expect(await machine.sessions({ argv: ["restart", "--dir", "web", "--label", "x"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/wts-x is not a worktree of web/);
    expect(machine.kills()).toHaveLength(0);
    expect(await machine.sessions({ argv: ["restart", "--dir", "api", "--label", "x"] })).toBe(0);
    expect(machine.kills()).toHaveLength(1);
  });

  it("--prompt needs exactly one target, and --resume after -- replaces --continue", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-a", dir: machine.worktree({ repoName: "api", label: "a" }) });
    machine.live({ name: "wts-b", dir: machine.worktree({ repoName: "api", label: "b" }) });
    expect(
      await machine.sessions({
        argv: ["restart", "--label", "a", "--label", "b", "--prompt", "go"],
      })
    ).toBe(1);
    expect(machine.io.stderr).toContain("--prompt needs exactly one session");
    await machine.sessions({
      argv: ["restart", "--label", "a", "--prompt", "go", "--", "--resume", "abc"],
    });
    expect(machine.launches()[0]!.args.slice(6)).toEqual([
      machine.claude,
      "--remote-control",
      "a",
      "--name",
      "a",
      "--resume",
      "abc",
      "--",
      "go",
    ]);
  });

  it("dry-run kills nothing and shows the plan", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-a", dir: machine.worktree({ repoName: "api", label: "a" }) });
    expect(await machine.sessions({ argv: ["restart", "--all", "--kind", "worktree", "-n"] })).toBe(
      0
    );
    expect(machine.io.stdout).toMatch(
      /=> would restart wts-a \(pid \d+, idle\)\n {5}in .*\n {5}\S*claude /
    );
    expect(machine.kills()).toHaveLength(0);
    expect(machine.launches()).toHaveLength(0);
  });

  it("a session with nothing named, a missing session, and the stray prefix are refused usefully", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    expect(await machine.sessions({ argv: ["restart", "--label", "ghost"] })).toBe(1);
    expect(machine.io.stderr).toContain("SKIP wts-ghost — no such session");
    expect(await machine.sessions({ argv: ["restart", "--label", "wts-ghost"] })).toBe(1);
    expect(machine.io.stderr).toMatch(
      /--label takes the label without its prefix — 'ghost', not 'wts-ghost'/
    );
    expect(await machine.sessions({ argv: ["restart", "--kind", "worktree"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/--kind narrows --all/);
    expect(await machine.sessions({ argv: ["restart"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/name at least one --dir or --label, or pass --all/);
  });
});

describe("stop", () => {
  it("kills the session and leaves the worktree, branch and lock alone", async () => {
    const machine = makeMachine();
    const repo = machine.repo({ name: "api" });
    const worktree = machine.worktree({
      repoName: "api",
      label: "x",
      locked: "worktree-session: live tmux session wts-x",
    });
    machine.live({ name: "wts-x", dir: worktree });
    expect(await machine.sessions({ argv: ["stop", "--label", "x"] })).toBe(0);
    expect(machine.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-x"]);
    expect(machine.io.stdout).toMatch(/^=> stopped wts-x \(was pid \d+, idle\)\n$/);
    expect(existsSync(worktree)).toBe(true);
    expect(machine.repos.get(repo)!.worktrees).toHaveLength(1);
    expect(machine.gitWrites()).toEqual([]);
  });

  it("refuses anything after --, so a misplaced -n stops nothing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    expect(await machine.sessions({ argv: ["stop", "--all", "--", "-n"] })).toBe(1);
    expect(machine.io.stderr).toContain("stop: takes nothing after --");
    expect(machine.kills()).toEqual([]);
  });

  it("refuses busy and unregistered sessions without --force, exiting 1", async () => {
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
    expect(await machine.sessions({ argv: ["stop", "--label", "busy", "--label", "new"] })).toBe(1);
    expect(machine.io.stderr).toContain("SKIP wts-busy — status busy (mid-task); pass --force");
    expect(machine.io.stderr).toContain("SKIP wts-new — not registered yet");
    expect(machine.kills()).toHaveLength(0);
    expect(
      await machine.sessions({ argv: ["stop", "--label", "busy", "--label", "new", "--force"] })
    ).toBe(0);
    expect(machine.kills()).toHaveLength(2);
  });

  it("--all stops both kinds, taking only the primaries off the roster", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.repo({ name: "api" });
    machine.repo({ name: "alpha" });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    expect(await machine.sessions({ argv: ["stop", "--all"] })).toBe(0);
    expect(
      machine
        .kills()
        .map((call) => call.args[2])
        .sort()
    ).toEqual(["=ps-alpha", "=wts-x"]);
    // The worktree is still on disk, so its repo stays, kept for it alone.
    expect(readFileSync(machine.config.rosterFile, "utf8")).toBe(
      `${JSON.stringify({ dir: join(machine.root, "api"), primary: false })}\n`
    );
  });

  it("--all --kind worktree keeps the roster and primaries", async () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.repo({ name: "api" });
    machine.repo({ name: "alpha" });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha"), agent: { name: "Alpha" } });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    const before = readRoster(machine.config.rosterFile);
    await machine.sessions({ argv: ["stop", "--all", "--kind", "worktree"] });
    expect(machine.kills().map((call) => call.args[2])).toEqual(["=wts-x"]);
    expect(readRoster(machine.config.rosterFile)).toEqual(before);
    machine.kills().length = 0;
    const none = makeMachine();
    expect(await none.sessions({ argv: ["stop", "--all"] })).toBe(0);
    expect(none.io.stdout).toContain("no ps- sessions running");
    expect(none.io.stdout).toContain("no wts- sessions running");
  });

  it("dry-run kills nothing; a label with no session is a note, not a failure", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    expect(await machine.sessions({ argv: ["stop", "--label", "x", "-n"] })).toBe(0);
    expect(machine.io.stdout).toMatch(/^=> would stop wts-x \(pid \d+, idle\)\n$/);
    expect(machine.kills()).toHaveLength(0);
    expect(await machine.sessions({ argv: ["stop", "--label", "nope"] })).toBe(0);
    expect(machine.io.stdout).toContain("=> wts-nope is not running — nothing to stop");
  });
});

describe("list", () => {
  it("is one table over both kinds, grouped by repo, with a WORKTREE column", async () => {
    const machine = makeMachine();
    machine.repo({ name: "alpha" });
    machine.repo({ name: "api" });
    const up = machine.worktree({
      repoName: "api",
      label: "PROJ-1-up",
      branch: "claude/PROJ-1-up",
    });
    const down = machine.worktree({
      repoName: "api",
      label: "down-one",
      branch: "claude/down-one",
    });
    const hand = machine.worktree({
      repoName: "api",
      label: "hand",
      dir: join(machine.home, "staging", "hand"),
      branch: "feat",
    });
    const detached = machine.worktree({ repoName: "api", label: "det", branch: null });
    machine.pointsAt.set(detached, "PROJ-510");
    machine.live({
      name: "wts-PROJ-1-up",
      dir: up,
      agent: { status: "waiting", waitingFor: "input" },
    });
    machine.agents.push({ pid: 9, cwd: down, status: "idle", name: "Desktop thing" });
    expect(await machine.sessions({ argv: ["list"] })).toBe(0);
    const lines = machine.io.stdout.split("\n");
    expect(lines[0]).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+REMOTE\s+VER\s+STATUS\s+BRANCH\s+NOTE$/);
    const rowAt = (pattern: RegExp) => lines.findIndex((line) => pattern.test(line));
    const apiRow = rowAt(/^api\s+-\s+down/);
    // The repo's primary row, then its worktrees, before the next repo.
    expect(rowAt(/^alpha\s+-\s+down/)).toBeLessThan(apiRow);
    expect(lines[apiRow + 1]).toMatch(
      /^api\s+PROJ-1-up\s+up\s+\?\s+2\.1\.300\s+waiting\(input\)\s+claude\/PROJ-1-up/
    );
    expect(lines[apiRow + 2]).toMatch(
      /^api\s+down-one\s+pane\s.*Desktop thing — not started by this tool/
    );
    expect(lines[apiRow + 3]).toMatch(new RegExp(`^api\\s+feat\\s+down\\s.*feat\\s+${hand}$`));
    expect(lines[apiRow + 4]).toMatch(/^api\s+det\s+down\s.*\(detached -> PROJ-510\)/);
    expect(machine.io.stdout).toContain(
      "=> 4 linked worktrees: 1 with a wts- session, 1 with a session started elsewhere, 2 with none"
    );
    // The standard directory needs no path in NOTE.
    expect(lines[apiRow + 1]).not.toContain(".claude/worktrees");
  });

  it("a worktree up under a renamed session shows the session's name as its label", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({
      name: "wts-renamed",
      dir: machine.worktree({ repoName: "api", label: "orig", branch: "claude/orig" }),
    });
    await machine.sessions({ argv: ["list", "--json"] });
    const rows = JSON.parse(machine.io.stdout);
    expect(rows.find((row: { kind: string }) => row.kind === "worktree")).toMatchObject({
      worktree: "renamed",
      session: "wts-renamed",
      state: "up",
    });
  });

  it("--json carries both kinds, with every path, and null on a primary row's worktree", async () => {
    const machine = makeMachine();
    const api = machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.live({ name: "ps-api", dir: api });
    machine.live({ name: "wts-x", dir: worktree });
    await machine.sessions({ argv: ["list", "--json"] });
    const rows = JSON.parse(machine.io.stdout);
    expect(
      rows.map((row: { kind: string; folder: string; worktree: string | null; state: string }) => [
        row.kind,
        row.folder,
        row.worktree,
        row.state,
      ])
    ).toEqual([
      ["primary", "api", null, "up"],
      ["worktree", "api", "x", "up"],
    ]);
    expect(rows[1]).toMatchObject({
      dir: worktree,
      repoDir: api,
      session: "wts-x",
      branch: "claude/x",
      detached: false,
      residue: false,
    });
    expect(rows[0]).toMatchObject({ dir: api, session: "ps-api" });
  });

  it("--kind narrows to one kind", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "x" });
    await machine.sessions({ argv: ["list", "--json", "--kind", "worktree"] });
    expect(JSON.parse(machine.io.stdout).map((row: { kind: string }) => row.kind)).toEqual([
      "worktree",
    ]);
    await machine.sessions({ argv: ["list", "--json", "--kind", "primary"] });
    expect(JSON.parse(machine.io.stdout).map((row: { kind: string }) => row.kind)).toEqual([
      "primary",
    ]);
  });

  it("--disconnected keeps only sessions whose Remote Control is gone, across both kinds", async () => {
    const machine = makeMachine();
    const api = machine.repo({ name: "api" });
    const worktree = machine.worktree({ repoName: "api", label: "x" });
    machine.worktree({ repoName: "api", label: "healthy" });
    machine.live({
      name: "ps-api",
      dir: api,
      agent: { sessionId: "sid-p", startedAt: Date.parse("2026-11-20T09:00:00Z") },
    });
    machine.live({
      name: "wts-x",
      dir: worktree,
      agent: { sessionId: "sid-w", startedAt: Date.parse("2026-11-20T09:00:00Z") },
    });
    for (const sessionId of ["sid-p", "sid-w"])
      write({
        file: join(machine.home, ".claude", "projects", "p", `${sessionId}.jsonl`),
        body:
          JSON.stringify({
            type: "system",
            timestamp: "2026-11-20T10:00:00.000Z",
            content: "Remote Control disconnected — archived (code 4090)",
          }) + "\n",
      });
    await machine.sessions({ argv: ["list", "--disconnected", "--json"] });
    expect(
      JSON.parse(machine.io.stdout).map((row: { kind: string; remote: string }) => [
        row.kind,
        row.remote,
      ])
    ).toEqual([
      ["primary", "archived"],
      ["worktree", "archived"],
    ]);
    // A prompt a person queued since: possibly in use, so out of the queue but still shown.
    appendFileSync(
      join(machine.home, ".claude", "projects", "p", "sid-p.jsonl"),
      jsonl({
        type: "user",
        timestamp: "2026-11-20T10:05:00.000Z",
        promptSource: "queued",
        origin: { kind: "human" },
        message: { content: "hi" },
      })
    );
    await machine.sessions({ argv: ["list", "--disconnected", "--json"] });
    expect(JSON.parse(machine.io.stdout).map((row: { kind: string }) => row.kind)).toEqual([
      "worktree",
    ]);
    await machine.sessions({ argv: ["list", "--kind", "primary"] });
    expect(machine.io.stdout).toMatch(/\napi\s+-\s+up\s+archived\? /);
    await machine.sessions({ argv: ["list", "--disconnected", "--kind", "worktree"] });
    expect(machine.io.stdout).toMatch(/^FOLDER\s+WORKTREE[\s\S]*\napi\s+x\s+up\s+archived/);
    expect(machine.io.stdout).not.toContain("healthy");
    const none = makeMachine();
    none.repo({ name: "api" });
    await none.sessions({ argv: ["list", "--disconnected"] });
    expect(none.io.stdout).toContain("=> no disconnected sessions");
  });

  it("a repo below every root's depth is found through its live worktree session, with its primary row", async () => {
    const machine = makeMachine();
    mkdirSync(join(machine.root, "deep", "er", "cfg", ".git"), { recursive: true });
    machine.repos.set(join(machine.root, "deep/er/cfg"), {
      branches: new Set(["main"]),
      tips: new Map(),
      merged: new Set(),
      remoteTips: new Map(),
      onOrigin: new Set(),
      changed: new Map(),
      landed: new Set(),
      upstream: new Map(),
      worktrees: [],
      config: {},
    });
    const worktree = machine.worktree({ repoName: "deep/er/cfg", label: "x" });
    await machine.sessions({ argv: ["list", "--json"] });
    expect(JSON.parse(machine.io.stdout)).toEqual([]);
    machine.live({ name: "wts-x", dir: worktree });
    await machine.sessions({ argv: ["list", "--json"] });
    expect(
      JSON.parse(machine.io.stdout).map((row: { kind: string; folder: string }) => [
        row.kind,
        row.folder,
      ])
    ).toEqual([
      ["primary", "~/code/deep/er/cfg"],
      ["worktree", "~/code/deep/er/cfg"],
    ]);
    // A root searched deep enough finds it by name.
    write({ file: machine.config.rootsFile, body: `code\t${machine.root}\tdepth=3\n` });
    machine.tmux.clear();
    await machine.sessions({ argv: ["list", "--json"] });
    expect(
      JSON.parse(machine.io.stdout).map((row: { kind: string; folder: string }) => [
        row.kind,
        row.folder,
      ])
    ).toEqual([
      ["primary", "cfg"],
      ["worktree", "cfg"],
    ]);
  });

  it("a live wts- session whose worktree is gone is still listed, as residue", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({
      name: "wts-lost",
      dir: join(machine.root, "api", ".claude", "worktrees", "lost"),
    });
    await machine.sessions({ argv: ["list", "--json"] });
    expect(
      JSON.parse(machine.io.stdout).find((row: { worktree: string }) => row.worktree === "lost")
    ).toMatchObject({
      kind: "worktree",
      state: "up",
      residue: true,
      session: "wts-lost",
    });
  });

  it("with a map, shows the account running or the one a resume would choose", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    machine.worktree({ repoName: "api", label: "x" });
    write({ file: join(machine.home, "gitdirs", "x", "sessions-account"), body: "work\n" });
    machine.worktree({ repoName: "api", label: "y" });
    write({ file: join(machine.home, "gitdirs", "y", "sessions-account"), body: "ghost\n" });
    await machine.sessions({ argv: ["list"] });
    expect(machine.io.stdout).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+ACCOUNT\s+REMOTE/);
    expect(machine.io.stdout).toMatch(/api\s+x\s+down\s+\(work\)/);
    expect(machine.io.stdout).toMatch(/api\s+y\s+down\s+!ghost/);
  });

  it("takes nothing after --, and writes nothing", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "x" });
    expect(await machine.sessions({ argv: ["list", "--", "--x"] })).toBe(1);
    await machine.sessions({ argv: ["list"] });
    expect(machine.gitWrites()).toEqual([]);
    expect(machine.launches()).toHaveLength(0);
    expect(machine.kills()).toHaveLength(0);
  });
});

describe("the ps-/wts- boundary", () => {
  const world = () => {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.repo({ name: "alpha" });
    machine.repo({ name: "api" });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "wts-x", dir: machine.worktree({ repoName: "api", label: "x" }) });
    machine.live({ name: "mine", dir: "/somewhere", agent: {} });
    return machine;
  };
  const killed = (machine: ReturnType<typeof world>) => machine.kills().map((call) => call.args[2]);

  it("worktree verbs reach only wts- sessions, however they are spelled", async () => {
    const machine = world();
    await machine.sessions({ argv: ["stop", "--all", "--kind", "worktree"] });
    expect(killed(machine)).toEqual(["=wts-x"]);
    // A label is always prefixed, so the name of a primary or an unrelated session names nothing.
    await machine.sessions({ argv: ["stop", "--label", "ps-alpha"] });
    await machine.sessions({ argv: ["stop", "--label", "alpha"] });
    await machine.sessions({ argv: ["stop", "--label", "mine"] });
    await machine.sessions({ argv: ["restart", "--label", "mine"] });
    await machine.sessions({ argv: ["restart", "--label", "ps-alpha", "--force"] });
    expect(killed(machine)).toEqual(["=wts-x"]);
    expect([...machine.tmux.keys()].sort()).toEqual(["mine", "ps-alpha"]);
  });

  it("primary verbs reach only ps- sessions", async () => {
    const machine = world();
    await machine.sessions({ argv: ["stop", "--all", "--kind", "primary"] });
    expect(killed(machine)).toEqual(["=ps-alpha"]);
    // A repo is always prefixed with ps-, so naming a worktree's label or session reaches nothing.
    await machine.sessions({ argv: ["stop", "--dir", "x"] });
    await machine.sessions({ argv: ["stop", "--dir", "wts-x"] });
    await machine.sessions({ argv: ["restart", "--dir", "x"] });
    expect(killed(machine)).toEqual(["=ps-alpha"]);
    expect([...machine.tmux.keys()].sort()).toEqual(["mine", "wts-x"]);
  });

  it("restart --all rolls exactly the two kinds and nothing else", async () => {
    const machine = world();
    await machine.sessions({ argv: ["restart", "--all"] });
    expect(killed(machine).sort()).toEqual(["=ps-alpha", "=wts-x"]);
    expect(machine.tmux.has("mine")).toBe(true);
  });

  it("the guards refuse a name outside the prefix even when called directly", () => {
    expect(() => assertWorktreeSession("ps-alpha")).toThrow(
      /refusing 'ps-alpha' — not a wts-\* session/
    );
    expect(() => assertWorktreeSession("mine")).toThrow(/not a wts-\* session/);
    expect(() => assertWorktreeSession("wts-x")).not.toThrow();
    const machine = world();
    const context = {
      exec: machine.exec,
      config: machine.config,
      io: machine.io,
    } as unknown as Context;
    expect(() =>
      planStopWorktrees({ context, sessions: ["ps-alpha"], force: true, dry: false })
    ).toThrow(/not a wts-\*/);
    expect(machine.kills()).toHaveLength(0);
  });

  it("list shows only sessions under the two prefixes, and never reads a ps- session as a worktree's", async () => {
    const machine = world();
    // A ps- session sitting in a linked worktree's directory is not that worktree's session.
    machine.live({ name: "ps-stray", dir: machine.worktree({ repoName: "api", label: "y" }) });
    await machine.sessions({ argv: ["list", "--json"] });
    const rows = JSON.parse(machine.io.stdout) as {
      kind: string;
      session: string;
      worktree: string | null;
      state: string;
    }[];
    expect(rows.some((row) => row.session === "mine")).toBe(false);
    expect(rows.find((row) => row.worktree === "y")).toMatchObject({
      kind: "worktree",
      session: "wts-y",
      state: "held",
      heldBy: "ps-stray",
    });
    expect(rows.find((row) => row.worktree === "x")).toMatchObject({
      state: "up",
      session: "wts-x",
    });
  });

  it("resume never launches under the primary prefix, nor treats a ps- session as taken or as its own", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.worktree({ repoName: "api", label: "alpha", branch: "claude/alpha" });
    machine.live({ name: "ps-alpha", dir: "/elsewhere", agent: {} });
    await machine.sessions({ argv: ["resume", "--dir", "api", "--kind", "worktree"] });
    expect(machine.launches().map((call) => call.args[3])).toEqual(["wts-alpha"]);
  });
});
