import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Worktrees under .claude/ hold other branches' copies of these same tests.
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    // Some skill tests build real temporary git repos and spawn hook scripts, so give them headroom.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
