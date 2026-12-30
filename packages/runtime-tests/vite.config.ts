import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const core = fileURLToPath(new URL("../core/src/", import.meta.url));

export default defineConfig({
  // The test starts its nodes with the source. The program it runs has the package, installed.
  resolve: {
    alias: [
      { find: /^@ethect\/core$/, replacement: `${core}index.ts` },
      { find: /^@ethect\/core\/(.+)$/, replacement: `${core}$1.ts` },
    ],
  },
  test: { testTimeout: 60_000 },
});
