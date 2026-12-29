import { defineConfig } from "vite-plus";

// The tests that open a browser: `vp run test:browser`, and nothing else, runs them. They need the
// Chromium of Playwright, and the packages of the repository built. With `ENGINE=webkit` or
// `ENGINE=firefox` before it, they are in the engine of Safari or of Firefox.
export default defineConfig({
  test: {
    include: ["test/browser/**/*.test.ts"],
    // a worker keeps its browser, and the pages it built, from one file to the next
    isolate: false,
    maxWorkers: 4,
    // each test has a profile of its own, and most of its time goes in waiting as a person does
    sequence: { concurrent: true },
    maxConcurrency: process.env["CI"] ? 2 : 4,
    testTimeout: process.env["CI"] ? 120_000 : 30_000,
    hookTimeout: 60_000,
  },
});
