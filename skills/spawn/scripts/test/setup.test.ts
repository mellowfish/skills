import { chmodSync, existsSync, mkdirSync, readlinkSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../commands/cli.ts";
import { nodeOk } from "../commands/setup.ts";
import { marketplaceCopy } from "../harness/claudeCode.ts";
import type { Config } from "../machine/config.ts";
import { configFor, fakeExec, tempHome, write } from "./helpers.ts";

const executable = ({ file, body = "#!/bin/sh\n" }: { file: string; body?: string }) => {
  write({ file, body });
  chmodSync(file, 0o755);
  return file;
};

/**
 * A home with nothing in it, a launcher of its own, and PATH set to the folders given. `tmux` is
 * there when asked for; claude only when `claude` is.
 */
function bare(options: { tmux?: boolean; claude?: boolean; path?: string[] } = {}) {
  const home = tempHome();
  const launcher = executable({ file: join(home, "install", "scripts", "sessions") });
  const claude = join(home, ".local", "bin", "claude");
  if (options.claude) executable({ file: claude });
  const PATH = (options.path ?? [join(home, ".local", "bin")]).join(":");
  const base = configFor({ home, env: { SESSIONS_CLAUDE: claude, PATH } });
  const config: Config = { ...base, launcher };
  const exec = fakeExec((call) =>
    options.tmux && call.command === "tmux" ? "tmux 3.5a\n" : undefined
  );
  const io = {
    stdout: "",
    stderr: "",
    out: (text: string) => void (io.stdout += text),
    err: (text: string) => void (io.stderr += text),
  };
  const setup = (...args: string[]) => {
    io.stdout = "";
    io.stderr = "";
    return run({
      argv: ["setup", ...args],
      io,
      deps: { exec, config, cwd: home, nodeVersion: "24.1.0" },
    });
  };
  return { home, launcher, config, exec, io, setup };
}

const states = (out: string) =>
  out
    .split("\n")
    .filter((line) => /^(ok|missing|optional) /.test(line))
    .map((line) => line.replace(/\s+/, " ").slice(0, 40));

describe("setup", () => {
  it("on an empty home reports every missing piece and nothing else, and never writes", async () => {
    const machine = bare();
    expect(await machine.setup()).toBe(1);
    expect(machine.io.stdout).toMatch(/^ok +node 24\.1\.0$/m);
    expect(machine.io.stdout).toMatch(/^missing +tmux — brew install tmux$/m);
    expect(machine.io.stdout).toMatch(
      /^missing +claude not executable at .*\/\.local\/bin\/claude — set SESSIONS_CLAUDE$/m
    );
    expect(machine.io.stdout).toMatch(
      /^missing +the sessions command on PATH — sessions setup --link ~\/\.local\/bin/m
    );
    expect(machine.io.stdout).toMatch(/^optional +roots: none/m);
    expect(machine.io.stdout).toMatch(/^optional +account map: none/m);
    expect(machine.io.stdout).toMatch(/^optional +worktree-created hook: none/m);
    expect(states(machine.io.stdout)).toHaveLength(7);
    expect(machine.io.stdout).toContain("=> 3 missing");
    expect(existsSync(join(machine.home, ".config"))).toBe(false);
  });

  it("does --root and --link in one call, then reports them in place; a rerun changes nothing", async () => {
    const machine = bare({ tmux: true, claude: true });
    mkdirSync(join(machine.home, "code"));
    mkdirSync(join(machine.home, "wikis"));
    expect(
      await machine.setup(
        "--root",
        "code=~/code",
        "--root",
        "wikis=~/wikis",
        "--link",
        "~/.local/bin"
      )
    ).toBe(0);
    expect(machine.io.stdout).toContain("=> added root code: ~/code");
    expect(machine.io.stdout).toContain(
      "=> linked ~/.local/bin/sessions -> ~/install/scripts/sessions"
    );
    expect(machine.io.stdout).toMatch(/^ok +sessions on PATH at ~\/\.local\/bin\/sessions$/m);
    expect(machine.io.stdout).toMatch(/^ok +roots: code \(~\/code\), wikis \(~\/wikis\)$/m);
    expect(machine.io.stdout).not.toMatch(/^missing/m);
    expect(machine.io.stdout).toContain("=> ready");
    expect(readlinkSync(join(machine.home, ".local", "bin", "sessions"))).toBe(machine.launcher);

    expect(await machine.setup("--root", "code=~/code", "--link", "~/.local/bin")).toBe(0);
    expect(machine.io.stdout).toContain("=> replaced root code: ~/code");
    expect(machine.io.stdout).toContain("already links to ~/install/scripts/sessions");

    // A root's depth and label show, so a `roots add` made after setup reads as done.
    write({
      file: machine.config.rootsFile,
      body: `code\t${machine.home}/code\tdepth=2\nwikis\t${machine.home}/wikis\tlabel=Wiki\n`,
    });
    await machine.setup();
    expect(machine.io.stdout).toMatch(
      /^ok +roots: code \(~\/code, depth 2\), wikis \(~\/wikis, label Wiki\)$/m
    );
  });

  it("with -n, says what --root and --link would do and changes nothing", async () => {
    const machine = bare({ tmux: true, claude: true });
    mkdirSync(join(machine.home, "code"));
    expect(await machine.setup("--root", "code=~/code", "--link", "~/.local/bin", "-n")).toBe(1);
    expect(machine.io.stdout).toContain("=> would add root code: ~/code");
    expect(machine.io.stdout).toContain(
      "=> would link ~/.local/bin/sessions -> ~/install/scripts/sessions"
    );
    expect(machine.io.stdout).toMatch(/^optional +roots: none/m);
    expect(existsSync(machine.config.rootsFile)).toBe(false);
    expect(existsSync(join(machine.home, ".local", "bin", "sessions"))).toBe(false);
  });

  it("reports the optional pieces once they are there, and a broken one as missing", async () => {
    const machine = bare({ tmux: true, claude: true });
    write({
      file: machine.config.accountsFile,
      body: "personal\t~/.claude\nwork\t~/.claude-work\n",
    });
    executable({ file: machine.config.worktreeCreatedHook });
    await machine.setup();
    expect(machine.io.stdout).toMatch(/^ok +accounts: personal, work/m);
    expect(machine.io.stdout).toMatch(/^ok +worktree-created hook: ~\/\.config\/sessions\/hooks/m);
    chmodSync(machine.config.worktreeCreatedHook, 0o644);
    write({ file: machine.config.accountsFile, body: "no tab here\n" });
    expect(await machine.setup()).toBe(1);
    expect(machine.io.stdout).toMatch(/^missing +account map: .*expected name<TAB>config-folder/m);
    expect(machine.io.stdout).toMatch(
      /^missing +worktree-created hook .* is not executable.*chmod \+x/m
    );
  });

  it("names a different sessions on PATH and suggests linking beside it", async () => {
    const machine = bare({ tmux: true, claude: true, path: [] });
    const bin = join(machine.home, "bin");
    const other = executable({ file: join(machine.home, "old", "sessions") });
    mkdirSync(bin);
    symlinkSync(other, join(bin, "sessions"));
    machine.config.env.PATH = bin;
    expect(await machine.setup()).toBe(1);
    expect(machine.io.stdout).toMatch(
      /^missing +the sessions command on PATH is ~\/bin\/sessions, which runs ~\/old\/sessions, not this skill's .* — remove it, then sessions setup --link ~\/bin$/m
    );
    // --link refuses to replace it.
    expect(await machine.setup("--link", "~/bin")).toBe(1);
    expect(machine.io.stderr).toContain("is not this skill's launcher — remove it");
    expect(readlinkSync(join(bin, "sessions"))).toBe(other);
  });

  it("repoints a dangling link, and says when the link folder is not on PATH", async () => {
    const machine = bare({ tmux: true, claude: true });
    const destination = join(machine.home, "tools", "sessions");
    mkdirSync(dirname(destination));
    symlinkSync(join(machine.home, "gone", "sessions"), destination);
    await machine.setup("--link", "~/tools");
    expect(machine.io.stdout).toContain("=> repointed ~/tools/sessions from ~/gone/sessions");
    expect(machine.io.stdout).toContain("~/tools is not on PATH");
    expect(readlinkSync(destination)).toBe(machine.launcher);
  });

  it("links the harness's stable copy of the launcher, and counts either as this skill's", async () => {
    const machine = bare({ tmux: true, claude: true });
    const stable = executable({ file: join(machine.home, "stable", "sessions") });
    const config = {
      ...machine.config,
      harness: { ...machine.config.harness, stablePath: () => stable },
    };
    const io = { out: (text: string) => void (machine.io.stdout += text), err: () => {} };
    machine.io.stdout = "";
    await run({
      argv: ["setup", "--link", "~/.local/bin"],
      io,
      deps: { exec: machine.exec, config, cwd: machine.home },
    });
    expect(readlinkSync(join(machine.home, ".local", "bin", "sessions"))).toBe(stable);
    expect(machine.io.stdout).toMatch(/^ok +sessions on PATH/m);
  });

  it("refuses a --root without a name, and anything after --", async () => {
    const machine = bare();
    expect(await machine.setup("--root", "~/code")).toBe(1);
    expect(machine.io.stderr).toContain("takes <name>=<path>");
    expect(await machine.setup("--", "x")).toBe(1);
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
    const rest = join("skills", "spawn", "scripts", "sessions");
    const cached = join(home, ".claude", "plugins", "cache", "mkt", "sessions", "abc123", rest);
    const clone = join(home, ".claude", "plugins", "marketplaces", "mkt", rest);
    expect(marketplaceCopy(cached)).toBeUndefined();
    write({ file: clone, body: "" });
    expect(marketplaceCopy(cached)).toBe(clone);
    expect(marketplaceCopy(join(home, "checkout", rest))).toBeUndefined();
  });
});

describe("verbs that run into missing setup", () => {
  it("point at sessions setup", async () => {
    const machine = bare({ claude: true });
    const io = { out: () => {}, err: (text: string) => void (machine.io.stderr += text) };
    expect(
      await run({ argv: ["list"], io, deps: { exec: machine.exec, config: machine.config } })
    ).toBe(1);
    expect(machine.io.stderr).toContain(
      "tmux is not installed — brew install tmux (`sessions setup`"
    );
    const second = bare({ tmux: true });
    second.io.stderr = "";
    const output = { out: () => {}, err: (text: string) => void (second.io.stderr += text) };
    expect(
      await run({ argv: ["list"], io: output, deps: { exec: second.exec, config: second.config } })
    ).toBe(1);
    expect(second.io.stderr).toContain("(`sessions setup` checks everything it needs)");
  });
});
