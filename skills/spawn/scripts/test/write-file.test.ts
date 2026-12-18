import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../lib/write-file.ts";

describe("writeFileAtomic", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-write-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("writes through a symlink, so a file kept in a dotfiles folder stays linked", () => {
    const real = path.join(dir, "dotfiles", "roots");
    fs.mkdirSync(path.dirname(real));
    fs.writeFileSync(real, "old\n");
    const link = path.join(dir, "roots");
    fs.symlinkSync(real, link);
    writeFileAtomic(link, "new\n");
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, "utf8")).toBe("new\n");
    expect(fs.readdirSync(dir).sort()).toEqual(["dotfiles", "roots"]);
  });

  it("creates a file that is not there yet, with the mode given", () => {
    const file = path.join(dir, "claude.json");
    writeFileAtomic(file, "{}\n", 0o600);
    expect(fs.readFileSync(file, "utf8")).toBe("{}\n");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});
