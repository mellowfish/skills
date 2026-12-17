import path from "node:path";
import { describe, expect, it } from "vitest";
import { write } from "./helpers.ts";
import { machine } from "./machine.ts";

const map = (home: string) => `personal\t${home}/.claude\nwork\t${home}/.claude-work\n`;

/** Two repos, each with a worktree: a wave order (primaries, then worktrees) differs from `list`'s. */
const world = (o: { live?: boolean; roster?: string } = {}) => {
  const m = machine({ roster: o.roster });
  m.repo("alpha");
  m.repo("beta");
  const wa = m.worktree("alpha", "wa");
  const wb = m.worktree("beta", "wb");
  if (o.live) {
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("ps-beta", path.join(m.root, "beta"));
    m.live("wts-wa", wa);
    m.live("wts-wb", wb);
  }
  return { m, wa, wb };
};

const headlines = (out: string) =>
  out
    .split("\n")
    .filter((l) => l.startsWith("=> ") && !l.includes("Desktop may show"))
    .map((l) => l.replace(/^=> (\S+ \S+).*/, "$1"));

describe("a bulk verb is one pass over both kinds, in list order", () => {
  it("restart --all: each repo's primary, then its worktrees, then the next repo", async () => {
    const { m } = world({ live: true });
    expect(await m.sessions(["restart", "--all", "-n"])).toBe(0);
    expect(headlines(m.io.stdout)).toEqual([
      "would restart",
      "would restart",
      "would restart",
      "would restart",
    ]);
    expect([...m.io.stdout.matchAll(/would restart (\S+)/g)].map((x) => x[1])).toEqual([
      "ps-alpha",
      "wts-wa",
      "ps-beta",
      "wts-wb",
    ]);
    expect(m.io.stdout).toContain("--\n4 of 4 would be restarted\n");
    expect(m.io.stdout.match(/Desktop may show/g)).toHaveLength(1);
    expect(m.kills()).toHaveLength(0);
  });

  it("restart --all really kills and relaunches in that order, with one line each and one footer", async () => {
    const { m } = world({ live: true });
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect([...m.io.stdout.matchAll(/^=> restarted (\S+) \(was pid \d+, idle\)$/gm)]).toHaveLength(
      4
    );
    expect(m.io.stdout).not.toContain("attach");
    expect(m.io.stdout.endsWith("--\n4 of 4 restarted\n")).toBe(true);
  });

  it("stop --all and resume --all follow the same order", async () => {
    const live = world({ live: true });
    expect(await live.m.sessions(["stop", "--all", "-n"])).toBe(0);
    expect([...live.m.io.stdout.matchAll(/would stop (\S+)/g)].map((x) => x[1])).toEqual([
      "ps-alpha",
      "wts-wa",
      "ps-beta",
      "wts-wb",
    ]);
    expect(live.m.io.stdout).toContain("--\n4 of 4 would be stopped\n");

    const down = world({ roster: "alpha\tAlpha\nbeta\tBeta\n" });
    expect(await down.m.sessions(["resume", "--all", "-n"])).toBe(0);
    expect(
      [...down.m.io.stdout.matchAll(/would (?:start|resume) (\S+)/g)].map((x) => x[1])
    ).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect(down.m.io.stdout).toContain("--\n4 of 4 would be resumed\n");
  });

  it("a single target gets the same line and no footer", async () => {
    const { m } = world({ live: true });
    expect(await m.sessions(["restart", "--dir", "alpha"])).toBe(0);
    expect(m.io.stdout).toMatch(/=> restarted ps-alpha \(was pid \d+, idle\)\n$/);
    expect(m.io.stdout).not.toContain("--");
  });
});

describe("a failed launch does not abort the pass", () => {
  it("restart: a primary that does not come back is FAILED with a retry, and the rest still restart", async () => {
    const { m } = world({ live: true });
    m.fail.newSessionFor.add("ps-alpha");
    expect(await m.sessions(["restart", "--all"])).toBe(1);
    expect(m.io.stdout).toContain(
      `FAILED ps-alpha — killed, but it did not come back up: duplicate session\n     retry: sessions resume --dir alpha\n`
    );
    expect(m.io.stderr).not.toContain("sessions:");
    expect(m.launches().map((c) => c.args[3])).toEqual(["ps-alpha", "wts-wa", "ps-beta", "wts-wb"]);
    expect(m.io.stdout).toMatch(/=> restarted wts-wa /);
    expect(m.io.stdout).toMatch(/=> restarted ps-beta /);
    expect(m.io.stdout).toMatch(/=> restarted wts-wb /);
    expect(m.io.stdout.endsWith("--\n3 of 4 restarted\n")).toBe(true);
  });

  it("start: a primary whose launch fails is reported, and later repos still start", async () => {
    const { m } = world();
    m.fail.newSessionFor.add("ps-alpha");
    expect(await m.sessions(["start", "--dir", "alpha", "--dir", "beta"])).toBe(1);
    expect(m.io.stdout).toContain(
      "FAILED ps-alpha — tmux new-session failed: duplicate session\n     retry: sessions start --dir alpha\n"
    );
    expect(m.io.stdout).toContain("=> started ps-beta\n--\n1 of 2 started\n");
  });
});

describe("restart resolves every target before it kills anything", () => {
  it("refuses a worktree whose directory is gone, killing only what is fine", async () => {
    const { m } = world({ live: true });
    // The directory goes away under the live session.
    m.live("wts-lost", path.join(m.root, "beta", ".claude", "worktrees", "lost"));
    expect(await m.sessions(["restart", "--all", "--force"])).toBe(1);
    expect(m.io.stderr).toMatch(/SKIP wts-lost — worktree gone \(.*worktrees\/lost\)/);
    expect(m.kills().map((c) => c.args[2])).not.toContain("=wts-lost");
    expect(m.kills()).toHaveLength(4);
    expect(m.io.stdout).toContain("--\n4 of 5 restarted\n");
  });

  it("kills nothing at all when the only target is refused", async () => {
    const m = machine();
    m.repo("api");
    m.live("wts-lost", path.join(m.root, "api", ".claude", "worktrees", "lost"));
    expect(await m.sessions(["restart", "--all"])).toBe(1);
    expect(m.kills()).toHaveLength(0);
    expect(m.launches()).toHaveLength(0);
  });

  it("reads the worktree's remembered account before the first kill, though alpha comes first", async () => {
    const m = machine();
    write(path.join(m.home, ".config", "sessions", "accounts"), map(m.home));
    m.repo("alpha");
    m.repo("beta");
    const wb = m.worktree("beta", "wb");
    m.live("ps-alpha", path.join(m.root, "alpha"));
    m.live("wts-wb", wb);
    expect(await m.sessions(["restart", "--all"])).toBe(0);
    const at = (pred: (c: (typeof m.exec.calls)[number]) => boolean) =>
      m.exec.calls.findIndex(pred);
    const firstKill = at((c) => c.cmd === "tmux" && c.args[0] === "kill-session");
    const worktreeRead = at((c) => c.cmd === "git" && c.opts?.cwd === wb);
    expect(worktreeRead).toBeGreaterThan(-1);
    expect(worktreeRead).toBeLessThan(firstKill);
  });
});
