import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readRoster, write } from "./helpers.ts";
import { makeMachine } from "./machine.ts";

const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

/** Two repos, each with a worktree: a wave order (primaries, then worktrees) differs from `list`'s. */
const world = (options: { live?: boolean; roster?: string } = {}) => {
  const machine = makeMachine({ roster: options.roster });
  machine.repo({ name: "alpha" });
  machine.repo({ name: "beta" });
  const alphaWorktree = machine.worktree({ repoName: "alpha", label: "wa" });
  const betaWorktree = machine.worktree({ repoName: "beta", label: "wb" });
  if (options.live) {
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "ps-beta", dir: join(machine.root, "beta") });
    machine.live({ name: "wts-wa", dir: alphaWorktree });
    machine.live({ name: "wts-wb", dir: betaWorktree });
  }
  return { machine, wa: alphaWorktree, wb: betaWorktree };
};

const headlines = (out: string) =>
  out
    .split("\n")
    .filter((line) => line.startsWith("=> ") && !line.includes("Desktop may show"))
    .map((line) => line.replace(/^=> (\S+ \S+).*/, "$1"));

describe("a bulk verb is one pass over both kinds, in list order", () => {
  it("restart --all: each repo's primary, then its worktrees, then the next repo", async () => {
    const { machine } = world({ live: true });
    expect(await machine.sessions({ argv: ["restart", "--all", "-n"] })).toBe(0);
    expect(headlines(machine.io.stdout)).toEqual([
      "would restart",
      "would restart",
      "would restart",
      "would restart",
    ]);
    expect(
      [...machine.io.stdout.matchAll(/would restart (\S+)/g)].map((match) => match[1])
    ).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect(machine.io.stdout).toContain("--\n4 of 4 would be restarted\n");
    expect(machine.io.stdout.match(/Desktop may show/g)).toHaveLength(1);
    expect(machine.kills()).toHaveLength(0);
  });

  it("restart --all really kills and relaunches in that order, with one line each and one footer", async () => {
    const { machine } = world({ live: true });
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(0);
    expect(machine.launches().map((call) => call.args[3])).toEqual([
      "ps-alpha",
      "wts-wa",
      "ps-beta",
      "wts-wb",
    ]);
    expect([
      ...machine.io.stdout.matchAll(/^=> restarted (\S+) \(was pid \d+, idle\)$/gm),
    ]).toHaveLength(4);
    expect(machine.io.stdout).not.toContain("attach");
    expect(machine.io.stdout.endsWith("--\n4 of 4 restarted\n")).toBe(true);
  });

  it("stop --all and resume --all follow the same order", async () => {
    const live = world({ live: true });
    expect(await live.machine.sessions({ argv: ["stop", "--all", "-n"] })).toBe(0);
    expect(
      [...live.machine.io.stdout.matchAll(/would stop (\S+)/g)].map((match) => match[1])
    ).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect(live.machine.io.stdout).toContain("--\n4 of 4 would be stopped\n");

    const down = world({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    expect(await down.machine.sessions({ argv: ["resume", "--all", "-n"] })).toBe(0);
    expect(
      [...down.machine.io.stdout.matchAll(/would (?:start|resume) (\S+)/g)].map((match) => match[1])
    ).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect(down.machine.io.stdout).toContain("--\n4 of 4 would be resumed\n");
  });

  it("a single target gets the same line and no footer", async () => {
    const { machine } = world({ live: true });
    expect(await machine.sessions({ argv: ["restart", "--dir", "alpha"] })).toBe(0);
    expect(machine.io.stdout).toMatch(/=> restarted ps-alpha \(was pid \d+, idle\)\n$/);
    expect(machine.io.stdout).not.toContain("--");
  });
});

describe("a failed launch does not abort the pass", () => {
  it("restart: a primary that does not come back is FAILED with a retry, and the rest still restart", async () => {
    const { machine } = world({ live: true });
    machine.fail.newSessionFor.add("ps-alpha");
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(1);
    expect(machine.io.stdout).toContain(
      `FAILED ps-alpha — killed, but it did not come back up: duplicate session\n     retry: sessions resume --dir alpha\n`
    );
    expect(machine.io.stderr).not.toContain("sessions:");
    expect(machine.launches().map((call) => call.args[3])).toEqual([
      "ps-alpha",
      "wts-wa",
      "ps-beta",
      "wts-wb",
    ]);
    expect(machine.io.stdout).toMatch(/=> restarted wts-wa /);
    expect(machine.io.stdout).toMatch(/=> restarted ps-beta /);
    expect(machine.io.stdout).toMatch(/=> restarted wts-wb /);
    expect(machine.io.stdout.endsWith("--\n3 of 4 restarted\n")).toBe(true);
  });

  it("start: a primary whose launch fails is reported, and later repos still start", async () => {
    const { machine } = world();
    machine.fail.newSessionFor.add("ps-alpha");
    expect(await machine.sessions({ argv: ["start", "--dir", "alpha", "--dir", "beta"] })).toBe(1);
    expect(machine.io.stdout).toContain(
      "FAILED ps-alpha — tmux new-session failed: duplicate session\n     retry: sessions start --dir alpha\n"
    );
    expect(machine.io.stdout).toContain("=> started ps-beta\n--\n1 of 2 started\n");
  });
});

describe("restart resolves every target before it kills anything", () => {
  it("refuses a worktree whose directory is gone, killing only what is fine", async () => {
    const { machine } = world({ live: true });
    // The directory goes away under the live session.
    machine.live({
      name: "wts-lost",
      dir: join(machine.root, "beta", ".claude", "worktrees", "lost"),
    });
    expect(await machine.sessions({ argv: ["restart", "--all", "--force"] })).toBe(1);
    expect(machine.io.stderr).toMatch(/SKIP wts-lost — worktree gone \(.*worktrees\/lost\)/);
    expect(machine.kills().map((call) => call.args[2])).not.toContain("=wts-lost");
    expect(machine.kills()).toHaveLength(4);
    expect(machine.io.stdout).toContain("--\n4 of 5 restarted\n");
  });

  it("kills nothing at all when the only target is refused", async () => {
    const machine = makeMachine();
    machine.repo({ name: "api" });
    machine.live({
      name: "wts-lost",
      dir: join(machine.root, "api", ".claude", "worktrees", "lost"),
    });
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(1);
    expect(machine.kills()).toHaveLength(0);
    expect(machine.launches()).toHaveLength(0);
  });

  it("reads the worktree's remembered account before the first kill, though alpha comes first", async () => {
    const machine = makeMachine();
    write({ file: join(machine.home, ".config", "sessions", "accounts"), body: map(machine.home) });
    machine.repo({ name: "alpha" });
    machine.repo({ name: "beta" });
    const betaWorktree = machine.worktree({ repoName: "beta", label: "wb" });
    machine.live({ name: "ps-alpha", dir: join(machine.root, "alpha") });
    machine.live({ name: "wts-wb", dir: betaWorktree });
    expect(await machine.sessions({ argv: ["restart", "--all"] })).toBe(0);
    const at = (matches: (call: (typeof machine.exec.calls)[number]) => boolean) =>
      machine.exec.calls.findIndex(matches);
    const firstKill = at((call) => call.command === "tmux" && call.args[0] === "kill-session");
    const worktreeRead = at((call) => call.command === "git" && call.options?.cwd === betaWorktree);
    expect(worktreeRead).toBeGreaterThan(-1);
    expect(worktreeRead).toBeLessThan(firstKill);
  });
});

describe("a primary session that cannot be killed", () => {
  function unkillable() {
    const machine = makeMachine({ roster: "alpha\tAlpha\n" });
    machine.live({ name: "ps-alpha", dir: machine.repo({ name: "alpha" }) });
    machine.fail.killFor.add("ps-alpha");
    return machine;
  }
  const why = "tmux kill-session failed for 'ps-alpha': server is busy";

  it("stays on the roster when stopped", async () => {
    const machine = unkillable();
    expect(await machine.sessions({ argv: ["stop", "--dir", "alpha"] })).toBe(1);
    expect(machine.io.stderr).toContain(why);
    expect(readRoster(machine.config.rosterFile)).toMatchObject([{ session: "ps-alpha" }]);
  });

  it("is not launched again when restarted", async () => {
    const machine = unkillable();
    expect(await machine.sessions({ argv: ["restart", "--dir", "alpha"] })).toBe(1);
    expect(machine.io.stderr).toContain(why);
    expect(machine.launches()).toEqual([]);
  });
});
