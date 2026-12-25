import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // Never cached: what it measures is this machine, now.
      compare: {
        command: "vpx src/compare.ts",
        dependsOn: ["@ethect/core#build", "@ethect/walletconnect#build"],
        cache: false,
      },
    },
  },
});
