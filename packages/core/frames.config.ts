import { defineConfig } from "vite-plus";

// Frame transactions on the clients that run EIP-8141, in containers: `vp run test:frames`, and
// nothing else, runs them.
export default defineConfig({
  test: {
    include: ["test/frames/**/*.test.ts"],
    globalSetup: ["test/frames/setup.ts"],
    // one image after the other is pulled the first time
    hookTimeout: 600_000,
    testTimeout: 60_000,
  },
});
