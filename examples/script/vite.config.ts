import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // A task that is cached has no keyboard: the password could not be typed.
      dev: { command: "node scripts/dev.ts", dependsOn: ["@ethect/core#build"], cache: false },
    },
  },
  test: { testTimeout: 40_000, hookTimeout: 60_000 },
});
