import { defineConfig } from "vite-plus";

// The tests that reach a real node: `vp run test:integration`, and nothing else, runs them.
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    globalSetup: ["test/integration/setup.ts"],
    // the report on the node is printed whether or not the tests pass
    silent: false,
    // a public endpoint answers in its own time, a block takes its twelve seconds, and
    // `ETHECT_RPC_PAUSE` may space the calls of one test by many more
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
