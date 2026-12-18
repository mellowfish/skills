import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../lib/cli.ts";
import type { Config } from "../lib/config.ts";
import { marketplaceCopy } from "../lib/harness/claude-code.ts";
import { nodeOk } from "../lib/setup.ts";
import { cfgFor, fakeExec, tempHome, write } from "./helpers.ts";

const exe = (f: string, body = "#!/bin/sh\n") => {
  write(f, body);
  fs.chmodSync(f, 0o755);
  return f;
};

/**
 * A home with nothing in it, a launcher of its own, and PATH set to the folders given. `tmux` is
 * there when asked for; claude only when `claude` is.
 */
function bare(o: { tmux?: boolean; claude?: boolean; path?: string[] } = {}) {
  const home = tempHome();
  const launcher = exe(path.join(home, "install", "scripts", "sessions"));
  const claude = path.join(home, ".local", "bin", "claude");
  if (o.claude) exe(claude);
  const PATH = (o.path ?? [path.join(home, ".local", "bin")]).join(":");
  const base = cfgFor(home, { SESSIONS_CLAUDE: claude, PATH });
  const cfg: Config = { ...base, launcher };
  const exec = fakeExec((c) => (o.tmux && c.cmd === "tmux" ? "tmux 3.5a\n" : undefined));
  const io = {
    stdout: "",
    stderr: "",
    out: (s: string) => void (io.stdout += s),
    err: (s: string) => void (io.stderr += s),
  };
  const setup = (...args: string[]) => {
    io.stdout = "";
    io.stderr = "";
    return run(["setup", ...args], io, { exec, cfg, cwd: home, nodeVersion: "24.1.0" });
  };
  return { home, launcher, cfg, exec, io, setup };
}

const states = (out: string) =>
  out
    .split("\n")
    .filter((l) => /^(ok|missing|optional) /.test(l))
    .map((l) => l.replace(/\s+/, " ").slice(0, 40));

describe("setup", () => {
  it("on an empty home reports every missing piece and nothing else, and never writes", async () => {
    const m = bare();
    expect(await m.setup()).toBe(1);
    expect(m.io.stdout).toMatch(/^ok +node 24\.1\.0$/m);
    expect(m.io.stdout).toMatch(/^missing +tmux — brew install tmux$/m);
    expect(m.io.stdout).toMatch(
      /^missing +claude not executable at .*\/\.local\/bin\/claude — set SESSIONS_CLAUDE$/m
    );
    expect(m.io.stdout).toMatch(
      /^missing +the sessions command on PATH — sessions setup --link ~\/\.local\/bin/m
    );
    expect(m.io.stdout).toMatch(/^optional +roots: none/m);
    expect(m.io.stdout).toMatch(/^optional +account map: none/m);
    expect(m.io.stdout).toMatch(/^optional +worktree-created hook: none/m);
    expect(states(m.io.stdout)).toHaveLength(7);
    expect(m.io.stdout).toContain("=> 3 missing");
    expect(fs.existsSync(path.join(m.home, ".config"))).toBe(false);
  });

  it("does --root and --link in one call, then reports them in place; a rerun changes nothing", async () => {
    const m = bare({ tmux: true, claude: true });
    fs.mkdirSync(path.join(m.home, "code"));
    fs.mkdirSync(path.join(m.home, "wikis"));
    expect(
      await m.setup("--root", "code=~/code", "--root", "wikis=~/wikis", "--link", "~/.local/bin")
    ).toBe(0);
    expect(m.io.stdout).toContain("=> added root code: ~/code");
    expect(m.io.stdout).toContain("=> linked ~/.local/bin/sessions -> ~/install/scripts/sessions");
    expect(m.io.stdout).toMatch(/^ok +sessions on PATH at ~\/\.local\/bin\/sessions$/m);
    expect(m.io.stdout).toMatch(/^ok +roots: code \(~\/code\), wikis \(~\/wikis\)$/m);
    expect(m.io.stdout).not.toMatch(/^missing/m);
    expect(m.io.stdout).toContain("=> ready");
    expect(fs.readlinkSync(path.join(m.home, ".local", "bin", "sessions"))).toBe(m.launcher);

    expect(await m.setup("--root", "code=~/code", "--link", "~/.local/bin")).toBe(0);
    expect(m.io.stdout).toContain("=> replaced root code: ~/code");
    expect(m.io.stdout).toContain("already links to ~/install/scripts/sessions");

    // A root's depth and label show, so a `roots add` made after setup reads as done.
    write(m.cfg.rootsFile, `code\t${m.home}/code\tdepth=2\nwikis\t${m.home}/wikis\tlabel=Wiki\n`);
    await m.setup();
    expect(m.io.stdout).toMatch(
      /^ok +roots: code \(~\/code, depth 2\), wikis \(~\/wikis, label Wiki\)$/m
    );
  });

  it("with -n, says what --root and --link would do and changes nothing", async () => {
    const m = bare({ tmux: true, claude: true });
    fs.mkdirSync(path.join(m.home, "code"));
    expect(await m.setup("--root", "code=~/code", "--link", "~/.local/bin", "-n")).toBe(1);
    expect(m.io.stdout).toContain("=> would add root code: ~/code");
    expect(m.io.stdout).toContain(
      "=> would link ~/.local/bin/sessions -> ~/install/scripts/sessions"
    );
    expect(m.io.stdout).toMatch(/^optional +roots: none/m);
    expect(fs.existsSync(m.cfg.rootsFile)).toBe(false);
    expect(fs.existsSync(path.join(m.home, ".local", "bin", "sessions"))).toBe(false);
  });

  it("reports the optional pieces once they are there, and a broken one as missing", async () => {
    const m = bare({ tmux: true, claude: true });
    write(m.cfg.accountsFile, "personal\t~/.claude\nwork\t~/.claude-work\n");
    exe(m.cfg.worktreeCreatedHook);
    await m.setup();
    expect(m.io.stdout).toMatch(/^ok +accounts: personal, work/m);
    expect(m.io.stdout).toMatch(/^ok +worktree-created hook: ~\/\.config\/sessions\/hooks/m);
    fs.chmodSync(m.cfg.worktreeCreatedHook, 0o644);
    write(m.cfg.accountsFile, "no tab here\n");
    expect(await m.setup()).toBe(1);
    expect(m.io.stdout).toMatch(/^missing +account map: .*expected name<TAB>config-folder/m);
    expect(m.io.stdout).toMatch(/^missing +worktree-created hook .* is not executable.*chmod \+x/m);
  });

  it("names a different sessions on PATH and suggests linking beside it", async () => {
    const m = bare({ tmux: true, claude: true, path: [] });
    const bin = path.join(m.home, "bin");
    const other = exe(path.join(m.home, "old", "sessions"));
    fs.mkdirSync(bin);
    fs.symlinkSync(other, path.join(bin, "sessions"));
    m.cfg.env.PATH = bin;
    expect(await m.setup()).toBe(1);
    expect(m.io.stdout).toMatch(
      /^missing +the sessions command on PATH is ~\/bin\/sessions, which runs ~\/old\/sessions, not this skill's .* — remove it, then sessions setup --link ~\/bin$/m
    );
    // --link refuses to replace it.
    expect(await m.setup("--link", "~/bin")).toBe(1);
    expect(m.io.stderr).toContain("is not this skill's launcher — remove it");
    expect(fs.readlinkSync(path.join(bin, "sessions"))).toBe(other);
  });

  it("repoints a dangling link, and says when the link folder is not on PATH", async () => {
    const m = bare({ tmux: true, claude: true });
    const dest = path.join(m.home, "tools", "sessions");
    fs.mkdirSync(path.dirname(dest));
    fs.symlinkSync(path.join(m.home, "gone", "sessions"), dest);
    await m.setup("--link", "~/tools");
    expect(m.io.stdout).toContain("=> repointed ~/tools/sessions from ~/gone/sessions");
    expect(m.io.stdout).toContain("~/tools is not on PATH");
    expect(fs.readlinkSync(dest)).toBe(m.launcher);
  });

  it("links the harness's stable copy of the launcher, and counts either as this skill's", async () => {
    const m = bare({ tmux: true, claude: true });
    const stable = exe(path.join(m.home, "stable", "sessions"));
    const cfg = { ...m.cfg, harness: { ...m.cfg.harness, stablePath: () => stable } };
    const io = { out: (s: string) => void (m.io.stdout += s), err: () => {} };
    m.io.stdout = "";
    await run(["setup", "--link", "~/.local/bin"], io, { exec: m.exec, cfg, cwd: m.home });
    expect(fs.readlinkSync(path.join(m.home, ".local", "bin", "sessions"))).toBe(stable);
    expect(m.io.stdout).toMatch(/^ok +sessions on PATH/m);
  });

  it("refuses a --root without a name, and anything after --", async () => {
    const m = bare();
    expect(await m.setup("--root", "~/code")).toBe(1);
    expect(m.io.stderr).toContain("takes <name>=<path>");
    expect(await m.setup("--", "x")).toBe(1);
  });
});

describe("the Node floor", () => {
  it("is 22.18 on 22, 23.6 on 23, and any 24 or later", () => {
    expect(["22.17.0", "22.18.0", "23.5.0", "23.6.0", "24.0.0", "20.19.0"].map(nodeOk)).toEqual([
      false,
      true,
      false,
      true,
      true,
      false,
    ]);
  });
});

describe("the marketplace copy of a plugin's launcher", () => {
  it("maps a versioned cache path to the marketplace clone, when the clone has it", () => {
    const home = tempHome();
    const rest = path.join("skills", "spawn", "scripts", "sessions");
    const cached = path.join(
      home,
      ".claude",
      "plugins",
      "cache",
      "mkt",
      "sessions",
      "abc123",
      rest
    );
    const clone = path.join(home, ".claude", "plugins", "marketplaces", "mkt", rest);
    expect(marketplaceCopy(cached)).toBeUndefined();
    write(clone, "");
    expect(marketplaceCopy(cached)).toBe(clone);
    expect(marketplaceCopy(path.join(home, "checkout", rest))).toBeUndefined();
  });
});

describe("verbs that run into missing setup", () => {
  it("point at sessions setup", async () => {
    const m = bare({ claude: true });
    const io = { out: () => {}, err: (s: string) => void (m.io.stderr += s) };
    expect(await run(["list"], io, { exec: m.exec, cfg: m.cfg })).toBe(1);
    expect(m.io.stderr).toContain("tmux is not installed — brew install tmux (`sessions setup`");
    const n = bare({ tmux: true });
    n.io.stderr = "";
    const nio = { out: () => {}, err: (s: string) => void (n.io.stderr += s) };
    expect(await run(["list"], nio, { exec: n.exec, cfg: n.cfg })).toBe(1);
    expect(n.io.stderr).toContain("(`sessions setup` checks everything it needs)");
  });
});
