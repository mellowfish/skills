// Without it, every plugin install pulls in this repo's dev dependencies; see `.ai/project.md`.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the `overrides` field that stops plugin installs pulling in the dev tooling", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { overrides?: unknown };
  expect(manifest.overrides).toBeDefined();
});
