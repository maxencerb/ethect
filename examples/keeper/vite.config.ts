import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // A test starts its own nodes: a busy machine with two cores takes its time.
    testTimeout: process.env["CI"] ? 60_000 : 20_000,
    hookTimeout: process.env["CI"] ? 60_000 : 20_000,
  },
});
