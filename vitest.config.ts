import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Some skill tests build real temporary git repos and spawn hook scripts, so give them headroom.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
