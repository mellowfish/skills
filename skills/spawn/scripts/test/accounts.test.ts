import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountEnv, applyEnv, envWords, loadAccounts, resolveAccount } from "../lib/accounts.ts";
import { configFor, fakeExec, tempHome, write } from "./helpers.ts";

function withMap({ body, env = {} }: { body: string; env?: NodeJS.ProcessEnv }) {
  const home = tempHome();
  write({ file: join(home, ".config", "sessions", "accounts"), body });
  return { home, config: configFor({ home, env }) };
}

describe("loadAccounts", () => {
  it("with no map is one implicit default account on the inherited folder", () => {
    const home = tempHome();
    expect(loadAccounts(configFor({ home }))).toMatchObject({
      implicit: true,
      list: [{ name: "default", dir: join(home, ".claude") }],
    });
    expect(
      loadAccounts(configFor({ home, env: { CLAUDE_CONFIG_DIR: "/x/work" } })).list[0]!.dir
    ).toBe("/x/work");
  });

  it("reads names and folders, skipping comments and blanks, expanding ~ and CRLF", () => {
    const { home, config } = withMap({
      body: "# accounts\n\npersonal\t~/.claude\r\nwork\t/x/work/\n",
    });
    expect(loadAccounts(config)).toMatchObject({
      implicit: false,
      list: [
        { name: "personal", dir: join(home, ".claude") },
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
  ])("refuses %j", (body, message) => {
    expect(() => loadAccounts(withMap({ body }).config)).toThrow(message);
  });
});

describe("accountEnv", () => {
  it("changes nothing for the implicit account", () => {
    const home = tempHome();
    const config = configFor({ home });
    const ae = accountEnv({
      accounts: loadAccounts(config),
      name: "default",
      harness: config.harness,
    });
    expect(envWords(ae)).toEqual([]);
  });

  it("unsets CLAUDE_CONFIG_DIR for ~/.claude and sets it for any other folder", () => {
    const { config } = withMap({ body: "personal\t~/.claude\nwork\t/x/work\n" });
    const accounts = loadAccounts(config);
    const personal = accountEnv({ accounts, name: "personal", harness: config.harness });
    expect(envWords(personal)).toEqual(["env", "-u", "CLAUDE_CONFIG_DIR"]);
    expect(
      applyEnv({ base: { CLAUDE_CONFIG_DIR: "/x/work", OTHER: "1" }, change: personal })
    ).toEqual({ OTHER: "1" });
    expect(envWords(accountEnv({ accounts, name: "work", harness: config.harness }))).toEqual([
      "env",
      "CLAUDE_CONFIG_DIR=/x/work",
    ]);
    expect(() => accountEnv({ accounts, name: "nope", harness: config.harness })).toThrow(
      "unknown account 'nope'"
    );
  });
});

describe("resolveAccount", () => {
  const { config } = withMap({ body: "personal\t~/.claude\nwork\t/x/work\n" });
  const accounts = loadAccounts(config);
  const git = (value?: string) =>
    fakeExec((call) => (call.command === "git" && value ? `${value}\n` : undefined));

  it("takes --account, then remembered, then git config, then the first line", () => {
    const options = { dir: "/r", rememberedFrom: "the roster" };
    expect(
      resolveAccount({
        accounts,
        exec: git("work"),
        ...options,
        explicit: "personal",
        remembered: "work",
      })
    ).toEqual({ ok: true, account: "personal", from: "--account" });
    expect(
      resolveAccount({ accounts, exec: git("personal"), ...options, remembered: "work" })
    ).toEqual({
      ok: true,
      account: "work",
      from: "the roster",
    });
    expect(resolveAccount({ accounts, exec: git("work"), ...options })).toEqual({
      ok: true,
      account: "work",
      from: "git config sessions.account",
    });
    expect(resolveAccount({ accounts, exec: git(), ...options })).toMatchObject({
      ok: true,
      account: "personal",
    });
  });

  it("asks git in the repo's directory", () => {
    const exec = git("work");
    resolveAccount({ accounts, exec, dir: "/some/repo" });
    expect(exec.calls[0]!.args).toEqual([
      "-C",
      "/some/repo",
      "config",
      "--get",
      "sessions.account",
    ]);
  });

  it("refuses an unknown name rather than falling through", () => {
    const choice = resolveAccount({ accounts, exec: git("personal"), dir: "/r", explicit: "typo" });
    expect(choice).toEqual({
      ok: false,
      error: `unknown account 'typo' (from --account) — ${config.accountsFile} has: personal work`,
    });
  });

  it("ignores a remembered account when there is no map", () => {
    const home = tempHome();
    const implicit = loadAccounts(configFor({ home }));
    expect(
      resolveAccount({ accounts: implicit, exec: git(), dir: "/r", remembered: "work" })
    ).toEqual({
      ok: true,
      account: "default",
      from: "no account map",
    });
    expect(resolveAccount({ accounts: implicit, exec: git("work"), dir: "/r" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("so the only account is 'default'"),
    });
  });
});
