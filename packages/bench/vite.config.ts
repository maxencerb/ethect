import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // Never cached: what it measures is this machine, now.
      compare: {
        // one after the other: the second one reads what the first one built
        command:
          "vp run @ethect/core#build && vp run @ethect/walletconnect#build && vpx src/compare.ts",
        cache: false,
      },
    },
  },
});
