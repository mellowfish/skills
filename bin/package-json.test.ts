// Installing a plugin copies this whole repo, and Claude Code then installs the root
// `package.json`'s dependencies into that copy unless `overrides` is set. The empty `overrides`
// is there only for that, and looks like something to tidy away; see `.ai/project.md`.
import fs from "node:fs";
import { expect, it } from "vitest";

it("keeps the empty `overrides` that stops plugin installs pulling in the dev tooling", () => {
  const manifest = JSON.parse(fs.readFileSync("package.json", "utf8")) as { overrides?: unknown };
  expect(manifest.overrides).toBeDefined();
});
