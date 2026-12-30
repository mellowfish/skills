import { mkdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../commands/cli.ts";
import { branchAt } from "../lib/git.ts";
import { gitRepos, nameFor, resolveFolder } from "../machine/folders.ts";
import { addRoot, foldersUnder, readRoots, rootOf } from "../machine/roots.ts";
import {
  configFor,
  fakeExec,
  openRoster,
  placesFor,
  refusalOf,
  succeed,
  tempHome,
  write,
} from "./helpers.ts";

/**
 * A home with two roots: `code` (repos, one org folder two levels down) and `wikis` (folders with
 * only a CLAUDE.md), and a folder outside both.
 */
function world() {
  const home = tempHome();
  const config = configFor({ home });
  const code = join(home, "code");
  const wikis = join(home, "wikis");
  for (const repo of ["api", "notes", "acme/web", "acme/shared"])
    mkdirSync(join(code, repo, ".git"), { recursive: true });
  // A monorepo's package with its own CLAUDE.md is part of the repo, not a folder of its own.
  write({ file: join(code, "api", "packages", "core", "CLAUDE.md"), body: "" });
  write({ file: join(code, ".hidden", "CLAUDE.md"), body: "" });
  mkdirSync(join(code, "not-a-folder"));
  for (const wiki of ["notes", "recipes"])
    write({ file: join(wikis, wiki, "CLAUDE.md"), body: "" });
  write({ file: join(home, "elsewhere", "solo", "CLAUDE.md"), body: "" });
  write({ file: config.rootsFile, body: `code\t${code}\tdepth=2\nwikis\t${wikis}\tlabel=Wiki\n` });
  return { home, config, code, wikis };
}

describe("roots", () => {
  it("finds folders to each root's depth, never inside one, never dotted", () => {
    const { config, code } = world();
    const [codeRoot] = succeed(readRoots(config));
    expect(foldersUnder({ config, root: codeRoot! }).map((found) => found.relativePath)).toEqual([
      "acme/shared",
      "acme/web",
      "api",
      "notes",
    ]);
    expect(
      foldersUnder({ config, root: { ...codeRoot!, depth: 1 } }).map((found) => found.relativePath)
    ).toEqual(["api", "notes"]);
    expect(rootOf({ ...placesFor(config), dir: join(code, "acme", "web") })).toMatchObject({
      root: { name: "code" },
      relativePath: "acme/web",
    });
    expect(
      rootOf({ ...placesFor(config), dir: join(code, "api", "packages", "core") })
    ).toBeUndefined();
  });

  it("add, list and remove through the verb, replacing a root of the same name", async () => {
    const home = tempHome();
    const config = configFor({ home });
    mkdirSync(join(home, "code"));
    mkdirSync(join(home, "notes"));
    const io = {
      stdout: "",
      stderr: "",
      out: (text: string) => void (io.stdout += text),
      err: (text: string) => void (io.stderr += text),
    };
    const sessions = (argv: string[]) => {
      io.stdout = "";
      io.stderr = "";
      // No exec: roots needs neither tmux nor the harness.
      return run({ argv, io, deps: { config, cwd: home, exec: fakeExec() } });
    };
    expect(await sessions(["roots", "list"])).toBe(0);
    expect(io.stdout).toMatch(/no roots — a folder is started by its path/);
    expect(await sessions(["roots", "add", "code", "./code"])).toBe(0);
    expect(io.stdout).toBe("=> added root code: ~/code\n");
    expect(
      await sessions(["roots", "add", "wikis", "~/notes", "--depth", "2", "--label", "Wiki"])
    ).toBe(0);
    expect(readFileSync(config.rootsFile, "utf8")).toBe(
      `code\t${home}/code\nwikis\t${home}/notes\tdepth=2\tlabel=Wiki\n`
    );
    expect(await sessions(["roots", "add", "code", "~/notes"])).toBe(0);
    expect(io.stdout).toBe("=> replaced root code: ~/notes\n");
    expect(await sessions(["roots"])).toBe(0);
    expect(io.stdout).toBe('code  ~/notes\nwikis ~/notes (depth 2) label "Wiki"\n');
    expect(await sessions(["roots", "remove", "code"])).toBe(0);
    expect(succeed(readRoots(config)).map((root) => root.name)).toEqual(["wikis"]);

    // -n checks and reports, and writes nothing.
    const before = readFileSync(config.rootsFile, "utf8");
    expect(await sessions(["roots", "add", "code", "./code", "-n"])).toBe(0);
    expect(io.stdout).toBe("=> would add root code: ~/code\n");
    expect(await sessions(["roots", "remove", "wikis", "--dry-run"])).toBe(0);
    expect(io.stdout).toMatch(/^=> would remove root wikis \(~\/notes\)/);
    expect(await sessions(["roots", "add", "x", "/no/such/dir", "-n"])).toBe(1);
    expect(readFileSync(config.rootsFile, "utf8")).toBe(before);
  });

  it.each([
    [["roots", "add", "my root", "/"], /not a usable root name/],
    [["roots", "add", "x", "/no/such/dir"], /\/no\/such\/dir is not a directory/],
    [["roots", "add", "x", "/", "--depth", "0"], /--depth takes a whole number from 1/],
    [["roots", "add", "x"], /takes a name and a path/],
    [["roots", "remove", "nope"], /no root named 'nope' — none are registered/],
    [["roots", "list", "--depth", "2"], /--depth and --label go with `roots add`/],
    [["roots", "prune"], /takes add, remove or list, not 'prune'/],
  ])("refuses %j", async (argv, message) => {
    const io = {
      stdout: "",
      stderr: "",
      out: (text: string) => void (io.stdout += text),
      err: (text: string) => void (io.stderr += text),
    };
    expect(
      await run({
        argv,
        io,
        deps: { config: configFor({ home: tempHome() }), cwd: "/", exec: fakeExec() },
      })
    ).toBe(1);
    expect(io.stderr).toMatch(message);
  });

  it("refuses a root whose name would not type as <root>:<name>", () => {
    const { config } = world();
    expect(refusalOf(addRoot({ config, name: "a:b", path: "/", cwd: "/" }))).toMatch(
      /not a usable/
    );
  });
});

describe("resolveFolder", () => {
  it("takes a path, root or not, a <root>:<name> and a unique bare name", () => {
    const { home, config, code, wikis } = world();
    expect(
      succeed(resolveFolder({ context: placesFor(config), typed: "~/elsewhere/solo" })).dir
    ).toBe(join(home, "elsewhere", "solo"));
    expect(
      succeed(resolveFolder({ context: { ...placesFor(config), cwd: code }, typed: "./api" })).dir
    ).toBe(join(code, "api"));
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "wikis:notes" })).dir).toBe(
      join(wikis, "notes")
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "code:acme/web" })).dir).toBe(
      join(code, "acme", "web")
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "code:web" })).dir).toBe(
      join(code, "acme", "web")
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "recipes" })).dir).toBe(
      join(wikis, "recipes")
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "acme/shared" })).dir).toBe(
      join(code, "acme", "shared")
    );
  });

  it("finds a folder off every root by name once it is on the roster, by folder or session name", () => {
    const { home, config } = world();
    const solo = join(home, "elsewhere", "solo");
    openRoster(config.rosterFile).upsert({ dir: solo, session: "ps-mine" });
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "solo" }))).toMatchObject({
      dir: solo,
      entry: { session: "ps-mine" },
    });
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "mine" })).dir).toBe(solo);
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "ps-mine" })).dir).toBe(solo);
  });

  it("refuses an ambiguous name with the forms to choose from", () => {
    const { config, code } = world();
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "notes" }))).toMatch(
      /'notes' names 2 folders — pick one: code:notes, wikis:notes/
    );
    // Each form offered finds its folder: a path under the root beats a name deeper down.
    mkdirSync(join(code, "web", ".git"), { recursive: true });
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "web" }))).toMatch(
      /pick one: code:acme\/web, code:web/
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "code:web" })).dir).toBe(
      join(code, "web")
    );
    expect(succeed(resolveFolder({ context: placesFor(config), typed: "code:acme/web" })).dir).toBe(
      join(code, "acme", "web")
    );
  });

  it("refuses a name found nowhere, suggesting its path", () => {
    const { config } = world();
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "solo" }))).toMatch(
      /no folder named 'solo' on the roster or under the roots \(code, wikis\) — give its path \(--dir \.\/solo/
    );
    const bare = configFor({ home: tempHome() });
    expect(refusalOf(resolveFolder({ context: placesFor(bare), typed: "api" }))).toMatch(
      /under a root \(none are registered — `sessions setup --root <name>=<path>` adds one\)/
    );
  });

  it("refuses an unknown root, a name not under it, and a path with nothing to run in", () => {
    const { config, code } = world();
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "docs:api" }))).toMatch(
      /no root named 'docs' — the roots are code, wikis/
    );
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "wikis:api" }))).toMatch(
      /no folder 'api' under wikis \(~\/wikis, its direct children\) holding a \.git or a CLAUDE\.md/
    );
    expect(
      refusalOf(resolveFolder({ context: placesFor(config), typed: join(code, "not-a-folder") }))
    ).toMatch(/holds neither a \.git nor a CLAUDE\.md, so no session runs there/);
    expect(refusalOf(resolveFolder({ context: placesFor(config), typed: "/no/such" }))).toMatch(
      /no folder at \/no\/such/
    );
  });
});

describe("names and repos", () => {
  it("names a folder the shortest way that finds it again", () => {
    const { home, config, code, wikis } = world();
    expect(nameFor({ context: placesFor(config), dir: join(code, "api") })).toBe("api");
    expect(nameFor({ context: placesFor(config), dir: join(wikis, "notes") })).toBe("wikis:notes");
    expect(nameFor({ context: placesFor(config), dir: join(code, "acme", "web") })).toBe("web");
    expect(nameFor({ context: placesFor(config), dir: join(home, "elsewhere", "solo") })).toBe(
      "~/elsewhere/solo"
    );
  });

  it("knows the git repos on the roster and under the roots, and nothing else", () => {
    const { home, config, code } = world();
    const off = join(home, "off", "repo");
    mkdirSync(join(off, ".git"), { recursive: true });
    expect(gitRepos(placesFor(config)).map((dir) => relative(code, dir))).toEqual([
      "acme/shared",
      "acme/web",
      "api",
      "notes",
    ]);
    openRoster(config.rosterFile).upsert({ dir: off, session: "ps-repo" });
    expect(gitRepos(placesFor(config))).toContain(off);
  });

  it("reads a branch; - with no git; ? when there is nothing to read", () => {
    const { home, code } = world();
    const exec = fakeExec(({ options }) =>
      options?.cwd === join(code, "api") ? "main\n" : undefined
    );
    expect(branchAt({ exec, dir: join(code, "api") })).toBe("main");
    expect(branchAt({ exec, dir: join(home, "elsewhere", "solo") })).toBe("-");
    expect(branchAt({ exec, dir: "" })).toBe("?");
    expect(branchAt({ exec, dir: "/does/not/exist" })).toBe("?");
  });
});
