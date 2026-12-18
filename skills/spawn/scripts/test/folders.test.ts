import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../lib/cli.ts";
import { branchAt, gitRepos, nameFor, resolveFolder } from "../lib/folders.ts";
import { addRoot, foldersUnder, readRoots, rootOf } from "../lib/roots.ts";
import { rosterUpsert } from "../lib/roster.ts";
import { cfgFor, fakeExec, tempHome, write } from "./helpers.ts";

/**
 * A home with two roots: `code` (repos, one org folder two levels down) and `wikis` (folders with
 * only a CLAUDE.md), and a folder outside both.
 */
function world() {
  const home = tempHome();
  const cfg = cfgFor(home);
  const code = path.join(home, "code");
  const wikis = path.join(home, "wikis");
  for (const r of ["api", "notes", "acme/web", "acme/shared"])
    fs.mkdirSync(path.join(code, r, ".git"), { recursive: true });
  // A monorepo's package with its own CLAUDE.md is part of the repo, not a folder of its own.
  write(path.join(code, "api", "packages", "core", "CLAUDE.md"), "");
  write(path.join(code, ".hidden", "CLAUDE.md"), "");
  fs.mkdirSync(path.join(code, "not-a-folder"));
  for (const w of ["notes", "recipes"]) write(path.join(wikis, w, "CLAUDE.md"), "");
  write(path.join(home, "elsewhere", "solo", "CLAUDE.md"), "");
  write(cfg.rootsFile, `code\t${code}\tdepth=2\nwikis\t${wikis}\tlabel=Wiki\n`);
  return { home, cfg, code, wikis };
}

describe("roots", () => {
  it("finds folders to each root's depth, never inside one, never dotted", () => {
    const { cfg, code } = world();
    const [codeRoot] = readRoots(cfg);
    expect(foldersUnder(cfg, codeRoot!).map((f) => f.rel)).toEqual([
      "acme/shared",
      "acme/web",
      "api",
      "notes",
    ]);
    expect(foldersUnder(cfg, { ...codeRoot!, depth: 1 }).map((f) => f.rel)).toEqual([
      "api",
      "notes",
    ]);
    expect(rootOf(cfg, path.join(code, "acme", "web"))).toMatchObject({
      root: { name: "code" },
      rel: "acme/web",
    });
    expect(rootOf(cfg, path.join(code, "api", "packages", "core"))).toBeUndefined();
  });

  it("add, list and remove through the verb, replacing a root of the same name", async () => {
    const home = tempHome();
    const cfg = cfgFor(home);
    fs.mkdirSync(path.join(home, "code"));
    fs.mkdirSync(path.join(home, "notes"));
    const io = {
      stdout: "",
      stderr: "",
      out: (s: string) => void (io.stdout += s),
      err: (s: string) => void (io.stderr += s),
    };
    const sessions = (argv: string[]) => {
      io.stdout = "";
      io.stderr = "";
      // No exec: roots needs neither tmux nor the harness.
      return run(argv, io, { cfg, cwd: home, exec: fakeExec() });
    };
    expect(await sessions(["roots", "list"])).toBe(0);
    expect(io.stdout).toMatch(/no roots — a folder is started by its path/);
    expect(await sessions(["roots", "add", "code", "./code"])).toBe(0);
    expect(io.stdout).toBe("=> added root code: ~/code\n");
    expect(
      await sessions(["roots", "add", "wikis", "~/notes", "--depth", "2", "--label", "Wiki"])
    ).toBe(0);
    expect(fs.readFileSync(cfg.rootsFile, "utf8")).toBe(
      `code\t${home}/code\nwikis\t${home}/notes\tdepth=2\tlabel=Wiki\n`
    );
    expect(await sessions(["roots", "add", "code", "~/notes"])).toBe(0);
    expect(io.stdout).toBe("=> replaced root code: ~/notes\n");
    expect(await sessions(["roots"])).toBe(0);
    expect(io.stdout).toBe('code  ~/notes\nwikis ~/notes (depth 2) label "Wiki"\n');
    expect(await sessions(["roots", "remove", "code"])).toBe(0);
    expect(readRoots(cfg).map((r) => r.name)).toEqual(["wikis"]);

    // -n checks and reports, and writes nothing.
    const before = fs.readFileSync(cfg.rootsFile, "utf8");
    expect(await sessions(["roots", "add", "code", "./code", "-n"])).toBe(0);
    expect(io.stdout).toBe("=> would add root code: ~/code\n");
    expect(await sessions(["roots", "remove", "wikis", "--dry-run"])).toBe(0);
    expect(io.stdout).toMatch(/^=> would remove root wikis \(~\/notes\)/);
    expect(await sessions(["roots", "add", "x", "/no/such/dir", "-n"])).toBe(1);
    expect(fs.readFileSync(cfg.rootsFile, "utf8")).toBe(before);
  });

  it.each([
    [["roots", "add", "my root", "/"], /not a usable root name/],
    [["roots", "add", "x", "/no/such/dir"], /\/no\/such\/dir is not a directory/],
    [["roots", "add", "x", "/", "--depth", "0"], /--depth takes a whole number from 1/],
    [["roots", "add", "x"], /takes a name and a path/],
    [["roots", "remove", "nope"], /no root named 'nope' — none are registered/],
    [["roots", "list", "--depth", "2"], /--depth and --label go with `roots add`/],
    [["roots", "prune"], /takes add, remove or list, not 'prune'/],
  ])("refuses %j", async (argv, msg) => {
    const io = {
      stdout: "",
      stderr: "",
      out: (s: string) => void (io.stdout += s),
      err: (s: string) => void (io.stderr += s),
    };
    expect(await run(argv, io, { cfg: cfgFor(tempHome()), cwd: "/", exec: fakeExec() })).toBe(1);
    expect(io.stderr).toMatch(msg);
  });

  it("refuses a root whose name would not type as <root>:<name>", () => {
    const { cfg } = world();
    expect(() => addRoot(cfg, { name: "a:b", path: "/", cwd: "/" })).toThrow(/not a usable/);
  });
});

describe("resolveFolder", () => {
  it("takes a path, root or not, a <root>:<name> and a unique bare name", () => {
    const { home, cfg, code, wikis } = world();
    expect(resolveFolder(cfg, "~/elsewhere/solo").dir).toBe(path.join(home, "elsewhere", "solo"));
    expect(resolveFolder(cfg, "./api", code).dir).toBe(path.join(code, "api"));
    expect(resolveFolder(cfg, "wikis:notes").dir).toBe(path.join(wikis, "notes"));
    expect(resolveFolder(cfg, "code:acme/web").dir).toBe(path.join(code, "acme", "web"));
    expect(resolveFolder(cfg, "code:web").dir).toBe(path.join(code, "acme", "web"));
    expect(resolveFolder(cfg, "recipes").dir).toBe(path.join(wikis, "recipes"));
    expect(resolveFolder(cfg, "acme/shared").dir).toBe(path.join(code, "acme", "shared"));
  });

  it("finds a folder off every root by name once it is on the roster, by folder or session name", () => {
    const { home, cfg } = world();
    const solo = path.join(home, "elsewhere", "solo");
    rosterUpsert(cfg.rosterFile, { dir: solo, session: "ps-mine" });
    expect(resolveFolder(cfg, "solo")).toMatchObject({ dir: solo, entry: { session: "ps-mine" } });
    expect(resolveFolder(cfg, "mine").dir).toBe(solo);
    expect(resolveFolder(cfg, "ps-mine").dir).toBe(solo);
  });

  it("refuses an ambiguous name with the forms to choose from", () => {
    const { cfg, code } = world();
    expect(() => resolveFolder(cfg, "notes")).toThrow(
      /'notes' names 2 folders — pick one: code:notes, wikis:notes/
    );
    // Each form offered finds its folder: a path under the root beats a name deeper down.
    fs.mkdirSync(path.join(code, "web", ".git"), { recursive: true });
    expect(() => resolveFolder(cfg, "web")).toThrow(/pick one: code:acme\/web, code:web/);
    expect(resolveFolder(cfg, "code:web").dir).toBe(path.join(code, "web"));
    expect(resolveFolder(cfg, "code:acme/web").dir).toBe(path.join(code, "acme", "web"));
  });

  it("refuses a name found nowhere, suggesting its path", () => {
    const { cfg } = world();
    expect(() => resolveFolder(cfg, "solo")).toThrow(
      /no folder named 'solo' on the roster or under the roots \(code, wikis\) — give its path \(--dir \.\/solo/
    );
    const bare = cfgFor(tempHome());
    expect(() => resolveFolder(bare, "api")).toThrow(
      /under a root \(none are registered — `sessions setup --root <name>=<path>` adds one\)/
    );
  });

  it("refuses an unknown root, a name not under it, and a path with nothing to run in", () => {
    const { cfg, code } = world();
    expect(() => resolveFolder(cfg, "docs:api")).toThrow(
      /no root named 'docs' — the roots are code, wikis/
    );
    expect(() => resolveFolder(cfg, "wikis:api")).toThrow(
      /no folder 'api' under wikis \(~\/wikis, its direct children\) holding a \.git or a CLAUDE\.md/
    );
    expect(() => resolveFolder(cfg, path.join(code, "not-a-folder"))).toThrow(
      /holds neither a \.git nor a CLAUDE\.md, so no session runs there/
    );
    expect(() => resolveFolder(cfg, "/no/such")).toThrow(/no folder at \/no\/such/);
  });
});

describe("names and repos", () => {
  it("names a folder the shortest way that finds it again", () => {
    const { home, cfg, code, wikis } = world();
    expect(nameFor(cfg, path.join(code, "api"))).toBe("api");
    expect(nameFor(cfg, path.join(wikis, "notes"))).toBe("wikis:notes");
    expect(nameFor(cfg, path.join(code, "acme", "web"))).toBe("web");
    expect(nameFor(cfg, path.join(home, "elsewhere", "solo"))).toBe("~/elsewhere/solo");
  });

  it("knows the git repos on the roster and under the roots, and nothing else", () => {
    const { home, cfg, code } = world();
    const off = path.join(home, "off", "repo");
    fs.mkdirSync(path.join(off, ".git"), { recursive: true });
    expect(gitRepos(cfg).map((d) => path.relative(code, d))).toEqual([
      "acme/shared",
      "acme/web",
      "api",
      "notes",
    ]);
    rosterUpsert(cfg.rosterFile, { dir: off, session: "ps-repo" });
    expect(gitRepos(cfg)).toContain(off);
  });

  it("reads a branch; - with no git; ? when there is nothing to read", () => {
    const { home, code } = world();
    const exec = fakeExec(({ opts }) =>
      opts?.cwd === path.join(code, "api") ? "main\n" : undefined
    );
    expect(branchAt(exec, path.join(code, "api"))).toBe("main");
    expect(branchAt(exec, path.join(home, "elsewhere", "solo"))).toBe("-");
    expect(branchAt(exec, "")).toBe("?");
    expect(branchAt(exec, "/does/not/exist")).toBe("?");
  });
});
