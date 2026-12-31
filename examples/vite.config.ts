import { defineConfig } from "vite-plus";

/**
 * The tests of all the apps in one run: `vp test run --root examples`. A worker keeps its browser
 * and the apps it built from one file to the next, so each app is built once.
 */
export default defineConfig({
  test: {
    include: ["*/test/**/*.test.ts"],
    isolate: false,
    // a test that asks another machine fails
    setupFiles: "../packages/core/test/harness/offline.ts",
    maxWorkers: 4,
    maxConcurrency: 3,
    testTimeout: 240_000,
    hookTimeout: 60_000,
  },
});
