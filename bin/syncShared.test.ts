import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describe as describeError, inspectShared, syncShared } from "./syncShared";

const SHARED = "skills/alpha/scripts/shared";
const TABLE = 'import { join } from "node:path";\nexport const table = join("a", "b");\n';
const RESULT = 'import { table } from "./table.ts";\nexport const result = table;\n';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write({ root, file, text }: { root: string; file: string; text: string }): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

function repo(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "sync-shared-"));
  roots.push(root);
  const all = {
    "lib/skill-safe/table.ts": TABLE,
    "lib/skill-safe/result.ts": RESULT,
    "lib/skill-safe/unused.ts": "export const unused = 1;\n",
    "lib/skill-safe/result.test.ts": "",
    "skills/alpha/shared.json": '["result.ts"]',
    "skills/tsconfig.json": "{}",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) write({ root, file, text });
  return root;
}

const problemsIn = (root: string) =>
  inspectShared(root)
    .map((folders) => folders.flatMap(({ problems }) => problems))
    .mapErr(describeError);

const sync = (root: string) =>
  syncShared(root).match(
    (fixed) => fixed,
    (error) => {
      throw new Error(describeError(error));
    }
  );

function synced(files?: Record<string, string>): string {
  const root = repo(files);
  sync(root);
  return root;
}

describe("syncing", () => {
  it("copies what a skill lists and what that imports, and nothing else", () => {
    const root = synced();
    expect(readdirSync(join(root, SHARED)).sort()).toEqual(["result.ts", "table.ts"]);
    expect(problemsIn(root)._unsafeUnwrap()).toEqual([]);
  });

  it("opens each copy by saying where the original is, and changes nothing else", () => {
    const [notice, blank, ...rest] = readFileSync(join(synced(), SHARED, "table.ts"), "utf8").split(
      "\n"
    );
    expect(notice).toContain("`lib/skill-safe/table.ts`");
    expect(blank).toBe("");
    expect(rest.join("\n")).toBe(TABLE);
  });

  it("gives a skill without a manifest no folder", () => {
    const root = synced({ "skills/beta/SKILL.md": "" });
    expect(existsSync(join(root, "skills/beta/scripts"))).toBe(false);
  });

  it("follows files that import each other", () => {
    const root = synced({
      "lib/skill-safe/table.ts": 'import type { result } from "./result.ts";\n',
    });
    expect(readdirSync(join(root, SHARED)).sort()).toEqual(["result.ts", "table.ts"]);
  });

  it("replaces a link to the library without writing through it", () => {
    const root = repo({ "skills/alpha/scripts/main.ts": "" });
    symlinkSync(join(root, "lib/skill-safe"), join(root, SHARED));
    sync(root);
    expect(lstatSync(join(root, SHARED)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(root, "lib/skill-safe/result.ts"), "utf8")).toBe(RESULT);
    expect(problemsIn(root)._unsafeUnwrap()).toEqual([]);
  });
});

describe("a copy out of step", () => {
  it.each([
    {
      kind: "edited",
      spoil: (root: string) => {
        write({ root, file: `${SHARED}/table.ts`, text: TABLE });
      },
      problem: `'${SHARED}/table.ts' differs from 'lib/skill-safe/table.ts'`,
    },
    {
      kind: "deleted",
      spoil: (root: string) => {
        rmSync(join(root, SHARED, "table.ts"));
      },
      problem: `'${SHARED}/table.ts' is missing`,
    },
    {
      kind: "left behind",
      spoil: (root: string) => {
        write({ root, file: `${SHARED}/old/stray.ts`, text: "" });
      },
      problem: `'${SHARED}/old/stray.ts' is left over: no manifest entry needs it`,
    },
  ])("is named, left alone by the check and put right by the sync: $kind", ({ spoil, problem }) => {
    const root = synced();
    spoil(root);
    expect(problemsIn(root)._unsafeUnwrap()).toEqual([problem]);
    expect(problemsIn(root)._unsafeUnwrap()).toEqual([problem]);
    expect(sync(root)).toEqual([problem]);
    expect(problemsIn(root)._unsafeUnwrap()).toEqual([]);
  });

  it("loses its folder when the manifest goes", () => {
    const root = synced();
    rmSync(join(root, "skills/alpha/shared.json"));
    expect(sync(root)).toHaveLength(2);
    expect(existsSync(join(root, SHARED))).toBe(false);
  });
});

describe("a refusal", () => {
  it.each([
    ["a manifest that is not JSON", { "skills/alpha/shared.json": "[" }, "is not JSON"],
    ["a manifest that is not a list", { "skills/alpha/shared.json": "{}" }, "is malformed"],
    [
      "a file the library lacks",
      { "skills/alpha/shared.json": '["gone.ts"]' },
      "lists 'gone.ts', which is not in lib/skill-safe",
    ],
    [
      "a library test",
      { "skills/alpha/shared.json": '["result.test.ts"]' },
      "lists 'result.test.ts', which is not in lib/skill-safe",
    ],
    [
      "a library file importing a package",
      { "lib/skill-safe/table.ts": 'import { ok } from "neverthrow";\n' },
      "lib/skill-safe/table.ts imports 'neverthrow'",
    ],
    [
      "a library file importing from outside the library",
      { "lib/skill-safe/table.ts": 'export { walkFiles } from "../../bin/lib/files.ts";\n' },
      "lib/skill-safe/table.ts imports '../../bin/lib/files.ts'",
    ],
  ])("explains %s", (_, files, sentence) => {
    expect(problemsIn(repo(files))._unsafeUnwrapErr()).toContain(sentence);
  });

  it("comes before anything is written", () => {
    const root = repo({ "skills/beta/shared.json": '["gone.ts"]' });
    expect(syncShared(root).isErr()).toBe(true);
    expect(existsSync(join(root, SHARED))).toBe(false);
  });
});
