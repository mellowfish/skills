import path from "node:path";
import { describe, expect, it } from "vitest";
import { accountEnv, applyEnv, envWords, loadAccounts, resolveAccount } from "../lib/accounts.ts";
import { cfgFor, fakeExec, tempHome, write } from "./helpers.ts";

function withMap(body: string, env: NodeJS.ProcessEnv = {}) {
  const home = tempHome();
  write(path.join(home, ".config", "sessions", "accounts"), body);
  return { home, cfg: cfgFor(home, env) };
}

describe("loadAccounts", () => {
  it("with no map is one implicit default account on the inherited folder", () => {
    const home = tempHome();
    expect(loadAccounts(cfgFor(home))).toMatchObject({
      implicit: true,
      list: [{ name: "default", dir: path.join(home, ".claude") }],
    });
    expect(loadAccounts(cfgFor(home, { CLAUDE_CONFIG_DIR: "/x/work" })).list[0]!.dir).toBe(
      "/x/work"
    );
  });

  it("reads names and folders, skipping comments and blanks, expanding ~ and CRLF", () => {
    const { home, cfg } = withMap("# accounts\n\npersonal\t~/.claude\r\nwork\t/x/work/\n");
    expect(loadAccounts(cfg)).toMatchObject({
      implicit: false,
      list: [
        { name: "personal", dir: path.join(home, ".claude") },
        { name: "work", dir: "/x/work" },
      ],
    });
  });

  it.each([
    ["personal ~/.claude\n", /:1: expected name<TAB>config-folder/],
    ["bad name\t/x\n", /:1: bad account name 'bad name'/],
    ["a\trelative/dir\n", /:1: folder for 'a' must be absolute or ~\/…/],
    ["a\t/x\na\t/y\n", /:2: account 'a' is listed twice/],
    ["# only a comment\n", /lists no accounts — add one, or delete the file/],
  ])("refuses %j", (body, msg) => {
    expect(() => loadAccounts(withMap(body).cfg)).toThrow(msg);
  });
});

describe("accountEnv", () => {
  it("changes nothing for the implicit account", () => {
    const home = tempHome();
    const cfg = cfgFor(home);
    const ae = accountEnv(loadAccounts(cfg), "default", cfg.harness);
    expect(envWords(ae)).toEqual([]);
  });

  it("unsets CLAUDE_CONFIG_DIR for ~/.claude and sets it for any other folder", () => {
    const { cfg } = withMap("personal\t~/.claude\nwork\t/x/work\n");
    const accts = loadAccounts(cfg);
    const personal = accountEnv(accts, "personal", cfg.harness);
    expect(envWords(personal)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
    expect(applyEnv({ CLAUDE_CONFIG_DIR: "/x/work", A: "1" }, personal)).toEqual({ A: "1" });
    expect(envWords(accountEnv(accts, "work", cfg.harness))).toEqual([
      "env",
      "CLAUDE_CONFIG_DIR=/x/work",
    ]);
    expect(() => accountEnv(accts, "nope", cfg.harness)).toThrow("unknown account 'nope'");
  });
});

describe("resolveAccount", () => {
  const { cfg } = withMap("personal\t~/.claude\nwork\t/x/work\n");
  const accts = loadAccounts(cfg);
  const git = (value?: string) =>
    fakeExec((c) => (c.cmd === "git" && value ? `${value}\n` : undefined));

  it("takes --account, then remembered, then git config, then the first line", () => {
    const o = { dir: "/r", rememberedFrom: "the roster" };
    expect(
      resolveAccount(accts, git("work"), { ...o, explicit: "personal", remembered: "work" })
    ).toEqual({ ok: true, account: "personal", from: "--account" });
    expect(resolveAccount(accts, git("personal"), { ...o, remembered: "work" })).toEqual({
      ok: true,
      account: "work",
      from: "the roster",
    });
    expect(resolveAccount(accts, git("work"), o)).toEqual({
      ok: true,
      account: "work",
      from: "git config sessions.account",
    });
    expect(resolveAccount(accts, git(), o)).toMatchObject({ ok: true, account: "personal" });
  });

  it("asks git in the repo's directory", () => {
    const exec = git("work");
    resolveAccount(accts, exec, { dir: "/some/repo" });
    expect(exec.calls[0]!.args).toEqual([
      "-C",
      "/some/repo",
      "config",
      "--get",
      "sessions.account",
    ]);
  });

  it("refuses an unknown name rather than falling through", () => {
    const r = resolveAccount(accts, git("personal"), { dir: "/r", explicit: "typo" });
    expect(r).toEqual({
      ok: false,
      error: `unknown account 'typo' (from --account) — ${cfg.accountsFile} has: personal work`,
    });
  });

  it("ignores a remembered account when there is no map", () => {
    const home = tempHome();
    const implicit = loadAccounts(cfgFor(home));
    expect(resolveAccount(implicit, git(), { dir: "/r", remembered: "work" })).toEqual({
      ok: true,
      account: "default",
      from: "no account map",
    });
    expect(resolveAccount(implicit, git("work"), { dir: "/r" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("so the only account is 'default'"),
    });
  });
});
