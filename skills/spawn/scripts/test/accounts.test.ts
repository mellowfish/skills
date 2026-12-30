import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  accountEnv,
  applyEnv,
  envWords,
  loadAccounts,
  resolveAccount,
} from "../machine/accounts.ts";
import { configFor, fakeExec, refusalOf, succeed, tempHome, write } from "./helpers.ts";

function withMap({ body, env = {} }: { body: string; env?: NodeJS.ProcessEnv }) {
  const home = tempHome();
  write({ file: join(home, ".config", "sessions", "accounts"), body });
  return { home, config: configFor({ home, env }) };
}

describe("loadAccounts", () => {
  it("with no map is one implicit default account on the inherited folder", () => {
    const home = tempHome();
    expect(succeed(loadAccounts(configFor({ home })))).toMatchObject({
      implicit: true,
      list: [{ name: "default", dir: join(home, ".claude") }],
    });
    expect(
      succeed(loadAccounts(configFor({ home, env: { CLAUDE_CONFIG_DIR: "/x/work" } }))).list[0]!.dir
    ).toBe("/x/work");
  });

  it("reads names and folders, skipping comments and blanks, expanding ~ and CRLF", () => {
    const { home, config } = withMap({
      body: "# accounts\n\npersonal\t~/.claude\r\nwork\t/x/work/\n",
    });
    expect(succeed(loadAccounts(config))).toMatchObject({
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
    expect(refusalOf(loadAccounts(withMap({ body }).config))).toMatch(message);
  });
});

describe("accountEnv", () => {
  it("changes nothing for the implicit account", () => {
    const home = tempHome();
    const config = configFor({ home });
    const ae = accountEnv({
      accounts: succeed(loadAccounts(config)),
      name: "default",
      harness: config.harness,
    });
    expect(envWords(ae)).toEqual([]);
  });

  it("unsets CLAUDE_CONFIG_DIR for ~/.claude and sets it for any other folder", () => {
    const { config } = withMap({ body: "personal\t~/.claude\nwork\t/x/work\n" });
    const accounts = succeed(loadAccounts(config));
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
  const accounts = succeed(loadAccounts(config));
  const git = (value?: string) =>
    fakeExec((call) => (call.command === "git" && value ? `${value}\n` : undefined));

  const chosen = (options: Parameters<typeof resolveAccount>[0]) =>
    succeed(resolveAccount(options));

  it("takes --account, then remembered, then git config, then the first line", () => {
    const options = { dir: "/r", rememberedFrom: "the roster" };
    expect(
      chosen({
        accounts,
        exec: git("work"),
        ...options,
        explicit: "personal",
        remembered: "work",
      })
    ).toEqual({ account: "personal", from: "--account" });
    expect(chosen({ accounts, exec: git("personal"), ...options, remembered: "work" })).toEqual({
      account: "work",
      from: "the roster",
    });
    expect(chosen({ accounts, exec: git("work"), ...options })).toEqual({
      account: "work",
      from: "git config sessions.account",
    });
    expect(chosen({ accounts, exec: git(), ...options })).toMatchObject({
      account: "personal",
    });
  });

  it("asks git in the repo's directory", () => {
    const exec = git("work");
    chosen({ accounts, exec, dir: "/some/repo" });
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
    expect(refusalOf(choice)).toBe(
      `unknown account 'typo' (from --account) — ${config.accountsFile} has: personal work`
    );
  });

  it("ignores a remembered account when there is no map", () => {
    const home = tempHome();
    const implicit = succeed(loadAccounts(configFor({ home })));
    expect(chosen({ accounts: implicit, exec: git(), dir: "/r", remembered: "work" })).toEqual({
      account: "default",
      from: "no account map",
    });
    const unknown = resolveAccount({ accounts: implicit, exec: git("work"), dir: "/r" });
    expect(refusalOf(unknown)).toContain("so the only account is 'default'");
  });
});
