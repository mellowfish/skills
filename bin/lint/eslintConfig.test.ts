import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({
  overrideConfig: {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        // The files these tests name do not exist, so no tsconfig includes them.
        projectService: {
          allowDefaultProject: [
            "*.ts",
            "skills/example/scripts/*.ts",
            "skills/example/scripts/shared/*.ts",
          ],
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 20,
        },
      },
    },
  },
});

const OUTSIDE_SKILLS = "example.ts";

async function brokenRules({
  code,
  filePath = "skills/example/scripts/example.ts",
}: {
  code: string;
  filePath?: string;
}): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  const ruleIds = (result?.messages ?? []).map((message) => message.ruleId ?? message.message);
  return [...new Set(ruleIds)].filter((ruleId) => !ruleId.startsWith("@typescript-eslint/"));
}

describe("single-letter names", () => {
  it.each([
    ["a variable", "export const x = 1;"],
    ["a lambda's parameter", "export const names = rows.map((r) => r.name);"],
    ["a destructured name", "export const [a] = rows;"],
    ["a caught error", "try { go(); } catch (e) { stop(e); }"],
    ["an object key", "export const point = { x: 1 };"],
  ])("are refused for %s", async (_, code) => {
    expect(await brokenRules({ code })).toEqual(["id-length"]);
  });

  it.each([
    ["a type parameter other than T", "export type List<K> = K[];"],
    ["T beside another type parameter", "export type Pair<T, Other> = [T, Other];"],
    ["an inferred type", "export type Item<T> = T extends (infer U)[] ? U : never;"],
    ["an interface member", "export interface Point { x: number }"],
    ["a callback type's parameter", "export type OnFile = (f: string) => void;"],
    ["a mapped type's key", "export type Flags = { [K in Name]: boolean };"],
    ["a type", "export type A = string;"],
  ])("are refused for %s", async (_, code) => {
    expect(await brokenRules({ code })).toEqual(["no-restricted-syntax"]);
  });

  it("allow `T` for a type parameter on its own", async () => {
    expect(await brokenRules({ code: "export type List<T> = T[];" })).toEqual([]);
  });

  it("allow `_` for a value that is not used", async () => {
    const code = "export const values = entries.map(([_, value]) => value);";
    expect(await brokenRules({ code })).toEqual([]);
  });

  it("allow reading a short property someone else named", async () => {
    expect(await brokenRules({ code: "export const left = point.x;" })).toEqual([]);
  });
});

describe("abbreviations", () => {
  it.each(["ctx", "cfg", "sess", "wt", "br", "accts", "reg"])("refuse %s", async (name) => {
    expect(await brokenRules({ code: `export const ${name} = 1;` })).toEqual(["id-denylist"]);
  });

  it("refuse one used as a type's name", async () => {
    expect(await brokenRules({ code: "export type Ctx = string;" })).toEqual(["id-denylist"]);
  });

  it.each(["args", "argv", "env", "dir", "pid", "cwd"])("allow %s", async (name) => {
    expect(await brokenRules({ code: `export const ${name} = 1;` })).toEqual([]);
  });
});

describe("default exports", () => {
  it.each([
    ["a value", "export default 1;"],
    ["a renamed value", "const one = 1; export { one as default };"],
    ["another module's default", 'export { default } from "./other.ts";'],
  ])("are refused for %s", async (_, code) => {
    expect(await brokenRules({ code })).toEqual(["no-restricted-exports"]);
  });

  it("are allowed in a tool's config file", async () => {
    expect(await brokenRules({ code: "export default {};", filePath: "tool.config.ts" })).toEqual(
      []
    );
  });
});

describe("imports", () => {
  it.each([
    ["a built-in's default", 'import path from "node:path"; path.join();'],
    ["a built-in's namespace", 'import * as path from "node:path"; path.join();'],
    ["a built-in's default without `node:`", 'import path from "path"; path.join();'],
    [
      "a built-in subpath's default without `node:`",
      'import fs from "fs/promises"; fs.readFile();',
    ],
    ["a package's namespace", 'import * as ts from "typescript"; ts.createScanner();'],
    ["our own module's default", 'import other from "./other.ts"; other();'],
  ])("refuse %s", async (_, code) => {
    expect(await brokenRules({ code, filePath: OUTSIDE_SKILLS })).toEqual(["no-restricted-syntax"]);
  });

  it.each([
    ["names from a built-in", 'import { join } from "node:path"; join();'],
    ["a package's default", 'import globals from "globals"; globals();'],
  ])("allow %s", async (_, code) => {
    expect(await brokenRules({ code, filePath: OUTSIDE_SKILLS })).toEqual([]);
  });
});

describe("a skill script's imports", () => {
  it.each([
    ["a package", "neverthrow"],
    ["a built-in without `node:`", "path"],
    ["the library's original", "../../../lib/skill-safe/result.ts"],
    ["another skill's script", "../../other/scripts/other.ts"],
    ["the repo's own tooling", "../../../bin/lib/json.ts"],
    ["a file outside, by way of its own folder", "./../../other/scripts/other.ts"],
  ])("refuse %s", async (_, source) => {
    const code = `import { ok } from "${source}"; export const one = ok;`;
    expect(await brokenRules({ code })).toEqual(["no-restricted-imports"]);
  });

  it.each([
    ["a built-in", "node:path"],
    ["a neighbour", "./other.ts"],
    ["another folder of its own", "../shared/result.ts"],
  ])("allow %s", async (_, source) => {
    const code = `import { ok } from "${source}"; export const one = ok;`;
    expect(await brokenRules({ code })).toEqual([]);
  });

  it("allow a package in a test", async () => {
    const code = 'import { ok } from "neverthrow"; export const one = ok;';
    const filePath = "skills/example/scripts/example.test.ts";
    expect(await brokenRules({ code, filePath })).toEqual([]);
  });
});

describe("git path listings", () => {
  it("are refused without `-z`", async () => {
    const code = 'export const args = ["diff", "--name-only", "main"];';
    expect(await brokenRules({ code })).toEqual(["no-restricted-syntax"]);
  });

  it("are allowed with it", async () => {
    const code = 'export const args = ["diff", "--name-only", "-z", "main"];';
    expect(await brokenRules({ code })).toEqual([]);
  });
});

describe("file names", () => {
  it.each(["self-reap.ts", "SelfReap.ts", "self_reap.ts", "self-reap.test.ts"])(
    "refuse %s",
    async (fileName) => {
      const filePath = `skills/example/scripts/${fileName}`;
      expect(await brokenRules({ code: "", filePath })).toEqual(["local/camel-case-file-name"]);
    }
  );

  it.each(["selfReap.ts", "selfReap.test.ts", "index.ts", "tool.config.ts"])(
    "allow %s",
    async (fileName) => {
      const filePath = `skills/example/scripts/${fileName}`;
      expect(await brokenRules({ code: "", filePath })).toEqual([]);
    }
  );
});

describe("results", () => {
  it("refuse one that is dropped", async () => {
    const code = `
      import { ok } from "./lib/skill-safe/result.ts";
      ok(1);
    `;
    expect(await brokenRules({ code, filePath: OUTSIDE_SKILLS })).toEqual([
      "local/no-ignored-result",
    ]);
  });
});

describe("parameters", () => {
  const code = "export function andThen(value: string, next: string) { return value + next; }";

  it("refuse a second positional parameter", async () => {
    expect(await brokenRules({ code })).toEqual(["local/one-positional-parameter"]);
  });

  it("allow one in `result.ts`, which copies neverthrow's signatures", async () => {
    expect(
      await brokenRules({ code, filePath: "skills/example/scripts/shared/result.ts" })
    ).toEqual([]);
  });
});
