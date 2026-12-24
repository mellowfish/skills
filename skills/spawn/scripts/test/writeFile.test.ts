import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../lib/writeFile.ts";

describe("writeFileAtomic", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sessions-write-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("writes through a symlink, so a file kept in a dotfiles folder stays linked", () => {
    const real = join(dir, "dotfiles", "roots");
    mkdirSync(dirname(real));
    writeFileSync(real, "old\n");
    const link = join(dir, "roots");
    symlinkSync(real, link);
    writeFileAtomic({ file: link, content: "new\n" });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe("new\n");
    expect(readdirSync(dir).sort()).toEqual(["dotfiles", "roots"]);
  });

  it("creates a file that is not there yet, with the mode given", () => {
    const file = join(dir, "claude.json");
    writeFileAtomic({ file, content: "{}\n", mode: 0o600 });
    expect(readFileSync(file, "utf8")).toBe("{}\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
