// Installing a plugin copies this whole repo, and Claude Code then installs the root
// `package.json`'s dependencies into that copy unless `overrides` is set. So the field
// stays, as `{}` if need be, even once its entries are no longer needed; see `.ai/project.md`.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the `overrides` field that stops plugin installs pulling in the dev tooling", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { overrides?: unknown };
  expect(manifest.overrides).toBeDefined();
});
