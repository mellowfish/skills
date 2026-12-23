import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type Ctx } from "../lib/primary.ts";
import { readRoster } from "../lib/roster.ts";
import { assertWorktreeSession, planStopWorktrees } from "../lib/worktree.ts";
import { jsonl, write } from "./helpers.ts";
import { machine } from "./machine.ts";

const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

describe("resume", () => {
  it("puts a session into one worktree, named after its branch, always continuing", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "PROJ-210-fix", { branch: "claude/PROJ-210-fix" });
    m.conversation(wt);
    expect(await m.sessions(["resume", "--dir", "api", "--label", "PROJ-210-fix"])).toBe(0);
    expect(m.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-210-fix",
      "-c",
      wt,
      m.claude,
      "--remote-control",
      "PROJ-210-fix",
      "--name",
      "PROJ-210-fix",
      "--continue",
    ]);
    expect(m.io.stdout).toBe("=> resumed wts-PROJ-210-fix\n");
    expect(m.gitWrites()).toEqual([]);
  });

  it("derives the label from the branch minus claude/ and the repo's branch prefix, not the directory", async () => {
    const m = machine();
    m.repo("api", { "sessions.branchPrefix": "cc/" });
    m.worktree("api", "awesome-matsumoto-fd81fb", { branch: "cc/PROJ-9-real-name" });
    m.worktree("api", "other-dir", { branch: "claude/PROJ-8" });
    await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
    expect(
      m
        .launches()
        .map((c) => c.args[3])
        .sort()
    ).toEqual(["wts-PROJ-8", "wts-PROJ-9-real-name"]);
    expect(m.io.stdout).toContain("--\n2 of 2 resumed");
  });

  it("selects by label, directory name or full path within the repo, and refuses one it cannot find", async () => {
    const m = machine();
    m.repo("api");
    const a = m.worktree("api", "dir-a", { branch: "claude/label-a" });
    m.worktree("api", "dir-b", { branch: "claude/label-b" });
    await m.sessions(["resume", "--dir", "api", "--label", "dir-a"]);
    await m.sessions(["resume", "--dir", "api", "--label", a]);
    expect(m.launches().map((c) => c.args[3])).toEqual(["wts-label-a"]);
    expect(await m.sessions(["resume", "--dir", "api", "--label", "nope"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /no worktree 'nope' in api — `sessions list` shows what is on disk/
    );
  });

  it("takes a worktree wherever it lives by --path, with no --repo", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "x", {
      dir: path.join(m.home, "staging", "handmade"),
      branch: "feature/staged",
    });
    expect(await m.sessions(["resume", "--path", wt])).toBe(0);
    expect(m.launches()[0]!.args.slice(3, 6)).toEqual(["wts-feature-staged", "-c", wt]);
    // The directory is a hand-made one: nothing git-side was touched.
    expect(m.gitWrites()).toEqual([]);
  });

  it("--path with --label names the session; --path refuses the main checkout and a stranger's repo", async () => {
    const m = machine();
    const api = m.repo("api");
    m.repo("web");
    const wt = m.worktree("api", "x", { dir: path.join(m.home, "stage"), branch: "b" });
    await m.sessions(["resume", "--path", wt, "--label", "Named Differently"]);
    expect(m.launches()[0]!.args[3]).toBe("wts-Named-Differently");
    expect(await m.sessions(["resume", "--path", api])).toBe(1);
    expect(m.io.stderr).toMatch(/is the main checkout of api, not a linked worktree/);
    expect(await m.sessions(["resume", "--dir", "web", "--path", wt])).toBe(1);
    expect(m.io.stderr).toMatch(/belongs to api, not to the --dir named/);
    expect(await m.sessions(["resume", "--path", "/no/such"])).toBe(1);
    expect(m.io.stderr).toMatch(/\/no\/such is not a git worktree/);
  });

  it("starts fresh where --continue would find nothing: no transcript, or only a claude -p one", async () => {
    // Each case: the transcripts' entrypoints, and whether --continue should be passed.
    const cases: [string, string[], boolean][] = [
      ["no transcript", [], false],
      ["only a -p run", ["sdk-cli"], false],
      ["a Desktop conversation", ["claude-desktop"], true],
      ["a -p run beside a CLI one", ["sdk-cli", "cli"], true],
    ];
    for (const [why, entrypoints, cont] of cases) {
      const m = machine();
      m.repo("api");
      const wt = m.worktree("api", "x", { conversation: false });
      for (const e of entrypoints) m.conversation(wt, e);
      expect(await m.sessions(["resume", "--dir", "api", "--label", "x"]), why).toBe(0);
      expect(m.launches()[0]!.args.includes("--continue"), why).toBe(cont);
      expect(m.io.stdout, why).toBe("=> resumed wts-x\n");
    }
  });

  it("a sweep skips a worktree nothing was ever said in, which naming it still starts", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "used");
    const blank = m.worktree("api", "blank", { conversation: false });
    // What an earlier blank launch leaves: a transcript with no prompt and no reply.
    write(
      path.join(m.home, ".claude", "projects", blank.replace(/[^A-Za-z0-9]/g, "-"), "b.jsonl"),
      jsonl(
        { type: "custom-title", customTitle: "blank" },
        { type: "attachment", entrypoint: "cli", cwd: blank },
        { type: "user", entrypoint: "cli", isMeta: true, message: { content: "caveat" } }
      )
    );
    for (const sweep of [
      ["resume", "--all", "-n"],
      ["resume", "--dir", "api", "--kind", "worktree"],
    ]) {
      expect(await m.sessions(sweep)).toBe(0);
      expect(m.io.stderr).toBe(
        `SKIP wts-blank — no conversation to resume — \`sessions resume --path ${blank}\` starts a fresh one\n`
      );
    }
    expect(m.launches().map((c) => c.args[3])).toEqual(["wts-used"]);
    await m.sessions(["resume", "--path", blank]);
    expect(m.launches()[1]!.args[3]).toBe("wts-blank");
    expect(m.launches()[1]!.args).not.toContain("--continue");
  });

  it("a sweep keeps a worktree whose conversation is on another account", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    m.worktree("api", "a");
    await m.sessions(["resume", "--all", "--kind", "worktree", "--account", "work"]);
    expect(m.launches().map((c) => c.args[3])).toEqual(["wts-a"]);
  });

  it("checks every launch survived, once per pass, and fails the ones that did not", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.repo("alpha");
    m.repo("api");
    const one = m.worktree("api", "one");
    m.worktree("api", "two");
    m.fail.diesFor.add("wts-one");
    m.fail.diesFor.add("ps-alpha");
    expect(await m.sessions(["resume", "--all"])).toBe(1);
    expect(m.io.stdout).toContain("FAILED wts-one — claude exited within 0s of launch\n");
    expect(m.io.stdout).toContain(`     retry: sessions resume --path ${one}\n`);
    expect(m.io.stdout).toContain("FAILED ps-alpha — claude exited within 0s of launch\n");
    expect(m.io.stdout).toContain("     retry: sessions resume --dir alpha\n");
    expect(m.io.stdout).toMatch(/--\n1 of 3 resumed\n$/);
  });

  it("resume --all spans the roster's primaries and every linked worktree", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.conversation(m.repo("alpha"));
    m.repo("api");
    m.repo("web");
    m.conversation(m.worktree("api", "one"));
    m.conversation(m.worktree("web", "two"));
    expect(await m.sessions(["resume", "--all"])).toBe(0);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-alpha", "wts-one", "wts-two"]);
    expect(m.launches().every((c) => c.args.includes("--continue"))).toBe(true);
    expect(m.io.stdout).toBe(
      "=> resumed ps-alpha\n=> resumed wts-one\n=> resumed wts-two\n--\n3 of 3 resumed\n"
    );
  });

  it("--kind narrows --all to one kind", async () => {
    const mk = () => {
      const m = machine({ roster: "alpha\tAlpha\n" });
      m.repo("alpha");
      m.repo("api");
      m.worktree("api", "one");
      return m;
    };
    const w = mk();
    await w.sessions(["resume", "--all", "--kind", "worktree"]);
    expect(w.launches().map((c) => c.args[3])).toEqual(["wts-one"]);
    const p = mk();
    await p.sessions(["resume", "--all", "--kind", "primary"]);
    expect(p.launches().map((c) => c.args[3])).toEqual(["ps-alpha"]);
    expect(await p.sessions(["resume", "--all", "--kind", "nope"])).toBe(1);
    expect(p.io.stderr).toMatch(/--kind takes primary or worktree, not 'nope'/);
  });

  it("does not mistake a worktree for a repo when sweeping, nor list the main checkout as linked", async () => {
    const m = machine();
    m.repo("api");
    // A linked worktree sitting directly under the code root has a .git FILE, not a directory.
    const wt = m.worktree("api", "x", { dir: path.join(m.root, "api-wt") });
    await m.sessions(["resume", "--all", "--kind", "worktree"]);
    expect(m.launches().map((c) => c.args[5])).toEqual([wt]);
  });

  describe("skips, each with its reason", () => {
    it("a worktree already held by a registered session, or by an unregistered tmux claude", async () => {
      const m = machine();
      m.repo("api");
      const a = m.worktree("api", "a");
      const b = m.worktree("api", "b");
      m.agents.push({ pid: 77, cwd: a, status: "idle", name: "Desktop pane" });
      m.live("other-name", b, { registered: false });
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
      expect(m.io.stdout).toContain("=> already running wts-a (pid 77, idle) — left alone");
      expect(m.io.stdout).toContain(
        "=> already running wts-b (tmux session other-name, not registered yet) — left alone"
      );
      expect(m.io.stdout).toContain("--\n0 of 2 resumed");
      expect(m.launches()).toHaveLength(0);
    });

    it("a detached HEAD, with the command that clears it — and --reattach for one a branch sits on", async () => {
      const m = machine();
      m.repo("api");
      const stranded = m.worktree("api", "s", { branch: null });
      const attached = m.worktree("api", "t", { branch: null });
      m.pointsAt.set(attached, "PROJ-510");
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
      expect(m.io.stderr).toMatch(
        /SKIP wts-s — detached at [0-9a-f]{7}, on no branch — `git branch <name> [0-9a-f]{7}` first/
      );
      expect(m.io.stderr).toMatch(
        /SKIP wts-t — detached at [0-9a-f]{7} — `git checkout PROJ-510` reattaches it, or pass --reattach/
      );
      expect(stranded).not.toEqual(attached);
      expect(m.gitWrites()).toEqual([]);
      expect(m.launches()).toHaveLength(0);
    });

    it("--reattach checks the branch out, then resumes under it; dry-run only says so", async () => {
      const m = machine();
      m.repo("api");
      const wt = m.worktree("api", "t", { branch: null });
      m.pointsAt.set(wt, "PROJ-510");
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree", "--reattach", "-n"]);
      expect(m.io.stdout).toContain(
        "=> would resume wts-PROJ-510\n     would reattach to PROJ-510"
      );
      expect(m.gitWrites()).toEqual([]);
      expect(m.launches()).toHaveLength(0);
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree", "--reattach"]);
      expect(m.gitWrites()).toEqual(["checkout --quiet PROJ-510"]);
      expect(m.io.stdout).toContain("=> resumed wts-PROJ-510\n     reattached to PROJ-510");
      expect(m.launches()[0]!.args[3]).toBe("wts-PROJ-510");
    });

    it("--reattach skips, rather than fails, when git refuses the checkout; and never touches a stranded HEAD", async () => {
      const m = machine();
      m.repo("api");
      const wt = m.worktree("api", "t", { branch: null });
      const stranded = m.worktree("api", "u", { branch: null });
      m.pointsAt.set(wt, "B");
      m.fail.checkout = true;
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree", "--reattach"]);
      expect(m.io.stderr).toContain(
        "SKIP wts-t — could not check out B — is it checked out elsewhere?"
      );
      expect(m.io.stderr).toContain("SKIP wts-u — detached at");
      expect(wt).not.toEqual(stranded);
      expect(m.launches()).toHaveLength(0);
    });

    it("a name already taken, and two worktrees claiming one name in a run", async () => {
      const m = machine();
      m.repo("api");
      m.repo("web");
      const a = m.worktree("api", "a", { branch: "claude/same" });
      m.worktree("web", "b", { branch: "claude/same" });
      m.live("wts-taken", "/elsewhere", {});
      const t = m.worktree("api", "t", { branch: "claude/taken" });
      await m.sessions(["resume", "--all", "--kind", "worktree"]);
      expect(m.io.stderr).toContain(
        `SKIP wts-taken — tmux session wts-taken is taken — name this one differently with \`sessions resume --path ${t} --label <name>\``
      );
      // The first launch took the name in tmux, so the second finds it taken.
      expect(m.io.stderr).toMatch(/tmux session wts-same is taken — name this one differently/);
      expect(m.launches().map((c) => c.args[5])).toEqual([a]);
      // A dry run launches nothing, so it is the claim made within the run that catches it.
      m.tmux.clear();
      await m.sessions(["resume", "--all", "--kind", "worktree", "-n"]);
      expect(m.io.stderr).toMatch(
        /another worktree claimed wts-same this run — name this one with/
      );
    });

    it("residue with no .git link, and a remembered account the map has lost", async () => {
      const m = machine();
      m.repo("api");
      write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
      const gone = m.worktree("api", "g", { residue: true });
      const lost = m.worktree("api", "l");
      write(path.join(m.home, "gitdirs", "l", "sessions-account"), "ghost\n");
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
      expect(m.io.stderr).toContain(
        "SKIP wts-g — residue, no .git link — inspect and remove it by hand, then `git worktree prune`"
      );
      expect(m.io.stderr).toMatch(
        /SKIP wts-l — unknown account 'ghost' \(from the worktree's remembered account\)/
      );
      expect(gone).not.toEqual(lost);
      expect(m.launches()).toHaveLength(0);
    });

    it("exits 1 when a launch itself failed", async () => {
      const m = machine();
      m.repo("api");
      m.worktree("api", "a");
      m.fail.newSession = true;
      expect(await m.sessions(["resume", "--dir", "api", "--kind", "worktree"])).toBe(1);
      expect(m.io.stdout).toContain("FAILED");
    });
  });

  it("launches on the worktree's remembered account, and remembers it again", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    const wt = m.worktree("api", "a");
    write(path.join(m.home, "gitdirs", "a", "sessions-account"), "work\n");
    await m.sessions(["resume", "--path", wt]);
    expect(m.launches()[0]!.args.slice(6, 8)).toEqual([
      "env",
      `CLAUDE_CONFIG_DIR=${m.home}/.claude-work`,
    ]);
    expect(m.io.stdout).toContain("account work");
    expect(fs.readFileSync(path.join(m.home, "gitdirs", "a", "sessions-account"), "utf8")).toBe(
      "work\n"
    );
    // --account overrides what the worktree remembers.
    await m.sessions(["restart", "--label", "a", "--account", "personal", "--force"]);
    expect(fs.readFileSync(path.join(m.home, "gitdirs", "a", "sessions-account"), "utf8")).toBe(
      "personal\n"
    );
  });

  it("is idempotent: re-running over live sessions launches nothing", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "a");
    await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
    expect(m.launches()).toHaveLength(1);
    await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
    expect(m.launches()).toHaveLength(1);
    expect(m.io.stdout).toContain("already running wts-a (tmux session wts-a, not registered yet)");
  });

  it("--prompt needs exactly one worktree; --resume after -- replaces --continue; --continue is refused", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "a");
    m.worktree("api", "b");
    expect(
      await m.sessions(["resume", "--dir", "api", "--kind", "worktree", "--prompt", "go"])
    ).toBe(1);
    expect(m.io.stderr).toContain("--prompt needs exactly one session");
    await m.sessions([
      "resume",
      "--dir",
      "api",
      "--label",
      "a",
      "--prompt",
      "go",
      "--",
      "--resume",
      "abc",
    ]);
    expect(m.launches()[0]!.args.slice(6)).toEqual([
      m.claude,
      "--remote-control",
      "a",
      "--name",
      "a",
      "--resume",
      "abc",
      "--",
      "go",
    ]);
    expect(await m.sessions(["resume", "--all", "--continue"])).toBe(1);
    expect(m.io.stderr).toMatch(/resume: --continue is not needed — resume always resumes/);
    expect(await m.sessions(["resume", "--all", "--prompt", "go"])).toBe(1);
    expect(m.io.stderr).toMatch(/--prompt needs exactly one session/);
  });

  it("never sends one --prompt to several sessions, of either kind", async () => {
    const m = machine();
    m.repo("api");
    m.repo("web");
    for (const argv of [
      ["resume", "--all", "--kind", "primary", "--prompt", "go"],
      ["resume", "--dir", "api", "--dir", "web", "--prompt", "go"],
      ["start", "--dir", "api", "--dir", "web", "--prompt", "go"],
      ["restart", "--all", "--kind", "primary", "--prompt", "go"],
      ["restart", "--dir", "api", "--dir", "web", "--prompt", "go"],
    ]) {
      m.io.stderr = "";
      expect(await m.sessions([...argv, "-n"])).toBe(1);
      expect(m.io.stderr).toMatch(/--prompt needs exactly one session/);
    }
  });

  it("refuses the combinations that make no sense", async () => {
    const m = machine();
    m.repo("api");
    m.repo("web");
    m.worktree("api", "a");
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
    for (const [argv, re] of cases) {
      expect(await m.sessions(argv)).toBe(1);
      expect(m.io.stderr).toMatch(re);
    }
    expect(m.launches()).toHaveLength(0);
  });

  it("dry-run launches nothing and shows each command", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "a");
    m.conversation(wt);
    expect(
      await m.sessions([
        "resume",
        "--dir",
        "api",
        "--kind",
        "worktree",
        "-n",
        "--",
        "--model",
        "opus",
      ])
    ).toBe(0);
    expect(m.io.stdout).toContain(`=> would resume wts-a\n     in ${wt}, branch claude/a`);
    expect(m.io.stdout).toMatch(
      /\n {5}\S*claude --remote-control a --name a --continue --model opus/
    );
    expect(m.launches()).toHaveLength(0);
  });

  it("primary resume of a repo that has worktrees is still the primary session", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "a");
    await m.sessions(["resume", "--dir", "api"]);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-api"]);
  });
});

describe("restart", () => {
  it("kills and relaunches the session in the same worktree under the same name, continuing", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "PROJ-514-admin");
    m.conversation(wt);
    m.live("wts-PROJ-514-admin", wt, { name: "PROJ-514-admin" });
    expect(await m.sessions(["restart", "--label", "PROJ-514-admin"])).toBe(0);
    expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-PROJ-514-admin"]);
    expect(m.launches()[0]!.args).toEqual([
      "new-session",
      "-d",
      "-s",
      "wts-PROJ-514-admin",
      "-c",
      wt,
      m.claude,
      "--remote-control",
      "PROJ-514-admin",
      "--name",
      "PROJ-514-admin",
      "--continue",
    ]);
    expect(m.io.stdout).toMatch(/=> restarted wts-PROJ-514-admin \(was pid \d+, idle\)\n$/);
    expect(m.io.stdout).toContain("Desktop may show restarted sessions as archived");
    expect(m.gitWrites()).toEqual([]);
  });

  it("keeps the session name even when the branch has been renamed since", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "x", { branch: "claude/renamed-later" });
    m.live("wts-original-name", wt);
    await m.sessions(["restart", "--label", "original-name"]);
    expect(m.launches()[0]!.args[3]).toBe("wts-original-name");
  });

  it("--all spans both kinds, primaries first, and says the Desktop note once", async () => {
    const m = machine();
    const api = m.repo("api");
    m.repo("alpha");
    const wt = m.worktree("api", "x");
    m.conversation(wt);
    m.conversation(path.join(m.root, "alpha"));
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("wts-x", wt);
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-alpha", "wts-x"]);
    expect(m.io.stdout.match(/Desktop may show/g)).toHaveLength(1);
    expect(m.launches().every((c) => c.args.includes("--continue"))).toBe(true);
    expect(api).toBeTruthy();
  });

  it("--all --kind worktree leaves primaries alone", async () => {
    const m = machine();
    m.repo("api");
    m.repo("alpha");
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("wts-x", m.worktree("api", "x"));
    await m.sessions(["restart", "--all", "--kind", "worktree"]);
    expect(m.kills().map((c) => c.args[2])).toEqual(["=wts-x"]);
  });

  it("refuses a session whose worktree is gone, and --force does not override that", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-x", path.join(m.root, "api", ".claude", "worktrees", "x"));
    expect(await m.sessions(["restart", "--label", "x", "--force"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /SKIP wts-x — worktree gone \(.*worktrees\/x\)\n {5}recreate it on its branch/
    );
    expect(m.io.stderr).toContain("the transcript survives in projects/");
    expect(m.kills()).toHaveLength(0);
    expect(m.launches()).toHaveLength(0);
  });

  it("skips a busy or unregistered session unless --force, and exits 1", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-busy", m.worktree("api", "busy"), { status: "busy" });
    m.live("wts-new", m.worktree("api", "new"), { registered: false });
    m.live("wts-ok", m.worktree("api", "ok"));
    expect(await m.sessions(["restart", "--all", "--kind", "worktree"])).toBe(1);
    expect(m.io.stderr).toContain(
      "SKIP wts-busy — status busy (mid-task); pass --force to restart anyway"
    );
    expect(m.io.stderr).toContain(
      "SKIP wts-new — not registered yet; wait a few seconds and retry"
    );
    expect(m.kills().map((c) => c.args[2])).toEqual(["=wts-ok"]);
    expect(m.io.stdout).toContain("--\n1 of 3 restarted");
    expect(await m.sessions(["restart", "--label", "busy", "--label", "new", "--force"])).toBe(0);
    expect(m.kills()).toHaveLength(3);
  });

  it("restores the account from the worktree, falls back to the one running, and reports a move", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    const wt = m.worktree("api", "x");
    m.live("wts-x", wt, { account: "personal" });
    // Nothing remembered: the account it is running on is the right one to bring it back on.
    await m.sessions(["restart", "--label", "x"]);
    expect(m.launches()[0]!.args.slice(6, 9)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
    expect(fs.readFileSync(path.join(m.home, "gitdirs", "x", "sessions-account"), "utf8")).toBe(
      "personal\n"
    );
    m.agents.length = 0;
    m.agents.push({ pid: [...m.tmux.values()][0]!.pid, cwd: wt, status: "idle", name: "x" });
  });

  it("--account moves a session and says its conversation stays behind", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    const wt = m.worktree("api", "x");
    m.live("wts-x", wt);
    // Registry entries are tagged with the account they were read from: the fake answers for both
    // accounts, so the session reads as running on the first (personal).
    await m.sessions(["restart", "--label", "x", "--account", "work", "-n"]);
    expect(m.io.stdout).toContain(
      "     account personal -> work — shows in that account's Remote Control; --continue finds no conversation there"
    );
    expect(m.kills()).toHaveLength(0);
  });

  it("refuses an unknown --account before killing anything", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    m.live("wts-x", m.worktree("api", "x"));
    expect(await m.sessions(["restart", "--label", "x", "--account", "typo"])).toBe(1);
    expect(m.io.stderr).toMatch(/unknown account 'typo'/);
    expect(m.kills()).toHaveLength(0);
  });

  it("skips, without killing, a session whose remembered account the map has lost", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    m.live("wts-x", m.worktree("api", "x"));
    write(path.join(m.home, "gitdirs", "x", "sessions-account"), "ghost\n");
    expect(await m.sessions(["restart", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toMatch(/SKIP wts-x — unknown account 'ghost'/);
    expect(m.kills()).toHaveLength(0);
  });

  it("reports a session that was killed but did not come back, with how to retry", async () => {
    const m = machine();
    m.repo("api");
    const wt = m.worktree("api", "x");
    m.live("wts-x", wt);
    m.fail.newSession = true;
    expect(await m.sessions(["restart", "--label", "x"])).toBe(1);
    expect(m.io.stdout).toContain(
      `FAILED wts-x — killed, but it did not come back up: duplicate session\n     retry: sessions resume --path ${wt}`
    );
  });

  it("--label with --dir requires the session's worktree to belong to that repo", async () => {
    const m = machine();
    m.repo("api");
    m.repo("web");
    m.live("wts-x", m.worktree("api", "x"));
    expect(await m.sessions(["restart", "--dir", "web", "--label", "x"])).toBe(1);
    expect(m.io.stderr).toMatch(/wts-x is not a worktree of web/);
    expect(m.kills()).toHaveLength(0);
    expect(await m.sessions(["restart", "--dir", "api", "--label", "x"])).toBe(0);
    expect(m.kills()).toHaveLength(1);
  });

  it("--prompt needs exactly one target, and --resume after -- replaces --continue", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-a", m.worktree("api", "a"));
    m.live("wts-b", m.worktree("api", "b"));
    expect(await m.sessions(["restart", "--label", "a", "--label", "b", "--prompt", "go"])).toBe(1);
    expect(m.io.stderr).toContain("--prompt needs exactly one session");
    await m.sessions(["restart", "--label", "a", "--prompt", "go", "--", "--resume", "abc"]);
    expect(m.launches()[0]!.args.slice(6)).toEqual([
      m.claude,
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
    const m = machine();
    m.repo("api");
    m.live("wts-a", m.worktree("api", "a"));
    expect(await m.sessions(["restart", "--all", "--kind", "worktree", "-n"])).toBe(0);
    expect(m.io.stdout).toMatch(
      /=> would restart wts-a \(pid \d+, idle\)\n {5}in .*\n {5}\S*claude /
    );
    expect(m.kills()).toHaveLength(0);
    expect(m.launches()).toHaveLength(0);
  });

  it("a session with nothing named, a missing session, and the stray prefix are refused usefully", async () => {
    const m = machine();
    m.repo("api");
    expect(await m.sessions(["restart", "--label", "ghost"])).toBe(1);
    expect(m.io.stderr).toContain("SKIP wts-ghost — no such session");
    expect(await m.sessions(["restart", "--label", "wts-ghost"])).toBe(1);
    expect(m.io.stderr).toMatch(
      /--label takes the label without its prefix — 'ghost', not 'wts-ghost'/
    );
    expect(await m.sessions(["restart", "--kind", "worktree"])).toBe(1);
    expect(m.io.stderr).toMatch(/--kind narrows --all/);
    expect(await m.sessions(["restart"])).toBe(1);
    expect(m.io.stderr).toMatch(/name at least one --dir or --label, or pass --all/);
  });
});

describe("stop", () => {
  it("kills the session and leaves the worktree, branch and lock alone", async () => {
    const m = machine();
    const repo = m.repo("api");
    const wt = m.worktree("api", "x", { locked: "worktree-session: live tmux session wts-x" });
    m.live("wts-x", wt);
    expect(await m.sessions(["stop", "--label", "x"])).toBe(0);
    expect(m.kills()[0]!.args).toEqual(["kill-session", "-t", "=wts-x"]);
    expect(m.io.stdout).toMatch(/^=> stopped wts-x \(was pid \d+, idle\)\n$/);
    expect(fs.existsSync(wt)).toBe(true);
    expect(m.repos.get(repo)!.wts).toHaveLength(1);
    expect(m.gitWrites()).toEqual([]);
  });

  it("refuses busy and unregistered sessions without --force, exiting 1", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-busy", m.worktree("api", "busy"), { status: "busy" });
    m.live("wts-new", m.worktree("api", "new"), { registered: false });
    expect(await m.sessions(["stop", "--label", "busy", "--label", "new"])).toBe(1);
    expect(m.io.stderr).toContain("SKIP wts-busy — status busy (mid-task); pass --force");
    expect(m.io.stderr).toContain("SKIP wts-new — not registered yet");
    expect(m.kills()).toHaveLength(0);
    expect(await m.sessions(["stop", "--label", "busy", "--label", "new", "--force"])).toBe(0);
    expect(m.kills()).toHaveLength(2);
  });

  it("--all stops both kinds, taking only the primaries off the roster", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.repo("api");
    m.repo("alpha");
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("wts-x", m.worktree("api", "x"));
    expect(await m.sessions(["stop", "--all"])).toBe(0);
    expect(
      m
        .kills()
        .map((c) => c.args[2])
        .sort()
    ).toEqual(["=ps-alpha", "=wts-x"]);
    // The worktree is still on disk, so its repo stays, kept for it alone.
    expect(fs.readFileSync(m.cfg.rosterFile, "utf8")).toBe(
      `${JSON.stringify({ dir: path.join(m.root, "api"), primary: false })}\n`
    );
  });

  it("--all --kind worktree keeps the roster and primaries", async () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.repo("api");
    m.repo("alpha");
    m.live("ps-alpha", path.join(m.root, "alpha"), { name: "Alpha" });
    m.live("wts-x", m.worktree("api", "x"));
    const before = readRoster(m.cfg.rosterFile);
    await m.sessions(["stop", "--all", "--kind", "worktree"]);
    expect(m.kills().map((c) => c.args[2])).toEqual(["=wts-x"]);
    expect(readRoster(m.cfg.rosterFile)).toEqual(before);
    m.kills().length = 0;
    const none = machine();
    expect(await none.sessions(["stop", "--all"])).toBe(0);
    expect(none.io.stdout).toContain("no ps- sessions running");
    expect(none.io.stdout).toContain("no wts- sessions running");
  });

  it("dry-run kills nothing; a label with no session is a note, not a failure", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-x", m.worktree("api", "x"));
    expect(await m.sessions(["stop", "--label", "x", "-n"])).toBe(0);
    expect(m.io.stdout).toMatch(/^=> would stop wts-x \(pid \d+, idle\)\n$/);
    expect(m.kills()).toHaveLength(0);
    expect(await m.sessions(["stop", "--label", "nope"])).toBe(0);
    expect(m.io.stdout).toContain("=> wts-nope is not running — nothing to stop");
  });
});

describe("list", () => {
  it("is one table over both kinds, grouped by repo, with a WORKTREE column", async () => {
    const m = machine();
    m.repo("alpha");
    m.repo("api");
    const up = m.worktree("api", "PROJ-1-up", { branch: "claude/PROJ-1-up" });
    const down = m.worktree("api", "down-one", { branch: "claude/down-one" });
    const hand = m.worktree("api", "hand", {
      dir: path.join(m.home, "staging", "hand"),
      branch: "feat",
    });
    const det = m.worktree("api", "det", { branch: null });
    m.pointsAt.set(det, "PROJ-510");
    m.live("wts-PROJ-1-up", up, { status: "waiting", waitingFor: "input" });
    m.agents.push({ pid: 9, cwd: down, status: "idle", name: "Desktop thing" });
    expect(await m.sessions(["list"])).toBe(0);
    const lines = m.io.stdout.split("\n");
    expect(lines[0]).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+REMOTE\s+VER\s+STATUS\s+BRANCH\s+NOTE$/);
    const rowAt = (re: RegExp) => lines.findIndex((l) => re.test(l));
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
    expect(m.io.stdout).toContain(
      "=> 4 linked worktrees: 1 with a wts- session, 1 with a session started elsewhere, 2 with none"
    );
    // The standard directory needs no path in NOTE.
    expect(lines[apiRow + 1]).not.toContain(".claude/worktrees");
  });

  it("a worktree up under a renamed session shows the session's name as its label", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-renamed", m.worktree("api", "orig", { branch: "claude/orig" }));
    await m.sessions(["list", "--json"]);
    const rows = JSON.parse(m.io.stdout);
    expect(rows.find((r: { kind: string }) => r.kind === "worktree")).toMatchObject({
      worktree: "renamed",
      session: "wts-renamed",
      state: "up",
    });
  });

  it("--json carries both kinds, with every path, and null on a primary row's worktree", async () => {
    const m = machine();
    const api = m.repo("api");
    const wt = m.worktree("api", "x");
    m.live("ps-api", api);
    m.live("wts-x", wt);
    await m.sessions(["list", "--json"]);
    const rows = JSON.parse(m.io.stdout);
    expect(
      rows.map((r: { kind: string; folder: string; worktree: string | null; state: string }) => [
        r.kind,
        r.folder,
        r.worktree,
        r.state,
      ])
    ).toEqual([
      ["primary", "api", null, "up"],
      ["worktree", "api", "x", "up"],
    ]);
    expect(rows[1]).toMatchObject({
      dir: wt,
      repoDir: api,
      session: "wts-x",
      branch: "claude/x",
      detached: false,
      residue: false,
    });
    expect(rows[0]).toMatchObject({ dir: api, session: "ps-api" });
  });

  it("--kind narrows to one kind", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "x");
    await m.sessions(["list", "--json", "--kind", "worktree"]);
    expect(JSON.parse(m.io.stdout).map((r: { kind: string }) => r.kind)).toEqual(["worktree"]);
    await m.sessions(["list", "--json", "--kind", "primary"]);
    expect(JSON.parse(m.io.stdout).map((r: { kind: string }) => r.kind)).toEqual(["primary"]);
  });

  it("--disconnected keeps only sessions whose Remote Control is gone, across both kinds", async () => {
    const m = machine();
    const api = m.repo("api");
    const wt = m.worktree("api", "x");
    m.worktree("api", "healthy");
    m.live("ps-api", api, { sessionId: "sid-p", startedAt: Date.parse("2026-11-20T09:00:00Z") });
    m.live("wts-x", wt, { sessionId: "sid-w", startedAt: Date.parse("2026-11-20T09:00:00Z") });
    for (const sid of ["sid-p", "sid-w"])
      write(
        path.join(m.home, ".claude", "projects", "p", `${sid}.jsonl`),
        JSON.stringify({
          type: "system",
          timestamp: "2026-11-20T10:00:00.000Z",
          content: "Remote Control disconnected — archived (code 4090)",
        }) + "\n"
      );
    await m.sessions(["list", "--disconnected", "--json"]);
    expect(
      JSON.parse(m.io.stdout).map((r: { kind: string; remote: string }) => [r.kind, r.remote])
    ).toEqual([
      ["primary", "archived"],
      ["worktree", "archived"],
    ]);
    // A prompt a person queued since: possibly in use, so out of the queue but still shown.
    fs.appendFileSync(
      path.join(m.home, ".claude", "projects", "p", "sid-p.jsonl"),
      jsonl({
        type: "user",
        timestamp: "2026-11-20T10:05:00.000Z",
        promptSource: "queued",
        origin: { kind: "human" },
        message: { content: "hi" },
      })
    );
    await m.sessions(["list", "--disconnected", "--json"]);
    expect(JSON.parse(m.io.stdout).map((r: { kind: string }) => r.kind)).toEqual(["worktree"]);
    await m.sessions(["list", "--kind", "primary"]);
    expect(m.io.stdout).toMatch(/\napi\s+-\s+up\s+archived\? /);
    await m.sessions(["list", "--disconnected", "--kind", "worktree"]);
    expect(m.io.stdout).toMatch(/^FOLDER\s+WORKTREE[\s\S]*\napi\s+x\s+up\s+archived/);
    expect(m.io.stdout).not.toContain("healthy");
    const none = machine();
    none.repo("api");
    await none.sessions(["list", "--disconnected"]);
    expect(none.io.stdout).toContain("=> no disconnected sessions");
  });

  it("a repo below every root's depth is found through its live worktree session, with its primary row", async () => {
    const m = machine();
    fs.mkdirSync(path.join(m.root, "deep", "er", "cfg", ".git"), { recursive: true });
    m.repos.set(path.join(m.root, "deep/er/cfg"), {
      branches: new Set(["main"]),
      tips: new Map(),
      merged: new Set(),
      remoteTips: new Map(),
      onOrigin: new Set(),
      changed: new Map(),
      landed: new Set(),
      upstream: new Map(),
      wts: [],
      config: {},
    });
    const wt = m.worktree("deep/er/cfg", "x");
    await m.sessions(["list", "--json"]);
    expect(JSON.parse(m.io.stdout)).toEqual([]);
    m.live("wts-x", wt);
    await m.sessions(["list", "--json"]);
    expect(
      JSON.parse(m.io.stdout).map((r: { kind: string; folder: string }) => [r.kind, r.folder])
    ).toEqual([
      ["primary", "~/code/deep/er/cfg"],
      ["worktree", "~/code/deep/er/cfg"],
    ]);
    // A root searched deep enough finds it by name.
    write(m.cfg.rootsFile, `code\t${m.root}\tdepth=3\n`);
    m.tmux.clear();
    await m.sessions(["list", "--json"]);
    expect(
      JSON.parse(m.io.stdout).map((r: { kind: string; folder: string }) => [r.kind, r.folder])
    ).toEqual([
      ["primary", "cfg"],
      ["worktree", "cfg"],
    ]);
  });

  it("a live wts- session whose worktree is gone is still listed, as residue", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-lost", path.join(m.root, "api", ".claude", "worktrees", "lost"));
    await m.sessions(["list", "--json"]);
    expect(
      JSON.parse(m.io.stdout).find((r: { worktree: string }) => r.worktree === "lost")
    ).toMatchObject({
      kind: "worktree",
      state: "up",
      residue: true,
      session: "wts-lost",
    });
  });

  it("with a map, shows the account running or the one a resume would choose", async () => {
    const m = machine();
    m.repo("api");
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    m.worktree("api", "x");
    write(path.join(m.home, "gitdirs", "x", "sessions-account"), "work\n");
    m.worktree("api", "y");
    write(path.join(m.home, "gitdirs", "y", "sessions-account"), "ghost\n");
    await m.sessions(["list"]);
    expect(m.io.stdout).toMatch(/^FOLDER\s+WORKTREE\s+STATE\s+ACCOUNT\s+REMOTE/);
    expect(m.io.stdout).toMatch(/api\s+x\s+down\s+\(work\)/);
    expect(m.io.stdout).toMatch(/api\s+y\s+down\s+!ghost/);
  });

  it("takes nothing after --, and writes nothing", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "x");
    expect(await m.sessions(["list", "--", "--x"])).toBe(1);
    await m.sessions(["list"]);
    expect(m.gitWrites()).toEqual([]);
    expect(m.launches()).toHaveLength(0);
    expect(m.kills()).toHaveLength(0);
  });
});

describe("the ps-/wts- boundary", () => {
  const world = () => {
    const m = machine({ roster: "alpha\tAlpha\n" });
    m.repo("alpha");
    m.repo("api");
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("wts-x", m.worktree("api", "x"));
    m.live("mine", "/somewhere", {});
    return m;
  };
  const killed = (m: ReturnType<typeof world>) => m.kills().map((c) => c.args[2]);

  it("worktree verbs reach only wts- sessions, however they are spelled", async () => {
    const m = world();
    await m.sessions(["stop", "--all", "--kind", "worktree"]);
    expect(killed(m)).toEqual(["=wts-x"]);
    // A label is always prefixed, so the name of a primary or an unrelated session names nothing.
    await m.sessions(["stop", "--label", "ps-alpha"]);
    await m.sessions(["stop", "--label", "alpha"]);
    await m.sessions(["stop", "--label", "mine"]);
    await m.sessions(["restart", "--label", "mine"]);
    await m.sessions(["restart", "--label", "ps-alpha", "--force"]);
    expect(killed(m)).toEqual(["=wts-x"]);
    expect([...m.tmux.keys()].sort()).toEqual(["mine", "ps-alpha"]);
  });

  it("primary verbs reach only ps- sessions", async () => {
    const m = world();
    await m.sessions(["stop", "--all", "--kind", "primary"]);
    expect(killed(m)).toEqual(["=ps-alpha"]);
    // A repo is always prefixed with ps-, so naming a worktree's label or session reaches nothing.
    await m.sessions(["stop", "--dir", "x"]);
    await m.sessions(["stop", "--dir", "wts-x"]);
    await m.sessions(["restart", "--dir", "x"]);
    expect(killed(m)).toEqual(["=ps-alpha"]);
    expect([...m.tmux.keys()].sort()).toEqual(["mine", "wts-x"]);
  });

  it("restart --all rolls exactly the two kinds and nothing else", async () => {
    const m = world();
    await m.sessions(["restart", "--all"]);
    expect(killed(m).sort()).toEqual(["=ps-alpha", "=wts-x"]);
    expect(m.tmux.has("mine")).toBe(true);
  });

  it("the guards refuse a name outside the prefix even when called directly", () => {
    expect(() => assertWorktreeSession("ps-alpha")).toThrow(
      /refusing 'ps-alpha' — not a wts-\* session/
    );
    expect(() => assertWorktreeSession("mine")).toThrow(/not a wts-\* session/);
    expect(() => assertWorktreeSession("wts-x")).not.toThrow();
    const m = world();
    const ctx = { exec: m.exec, cfg: m.cfg, io: m.io } as unknown as Ctx;
    expect(() => planStopWorktrees(ctx, ["ps-alpha"], { force: true, dry: false })).toThrow(
      /not a wts-\*/
    );
    expect(m.kills()).toHaveLength(0);
  });

  it("list shows only sessions under the two prefixes, and never reads a ps- session as a worktree's", async () => {
    const m = world();
    // A ps- session sitting in a linked worktree's directory is not that worktree's session.
    m.live("ps-stray", m.worktree("api", "y"));
    await m.sessions(["list", "--json"]);
    const rows = JSON.parse(m.io.stdout) as {
      kind: string;
      session: string;
      worktree: string | null;
      state: string;
    }[];
    expect(rows.some((r) => r.session === "mine")).toBe(false);
    expect(rows.find((r) => r.worktree === "y")).toMatchObject({
      kind: "worktree",
      session: "wts-y",
      state: "held",
      heldBy: "ps-stray",
    });
    expect(rows.find((r) => r.worktree === "x")).toMatchObject({ state: "up", session: "wts-x" });
  });

  it("resume never launches under the primary prefix, nor treats a ps- session as taken or as its own", async () => {
    const m = machine();
    m.repo("api");
    m.worktree("api", "alpha", { branch: "claude/alpha" });
    m.live("ps-alpha", "/elsewhere", {});
    await m.sessions(["resume", "--dir", "api", "--kind", "worktree"]);
    expect(m.launches().map((c) => c.args[3])).toEqual(["wts-alpha"]);
  });
});
