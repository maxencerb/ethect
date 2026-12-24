import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { devnet } from "@ethect/examples-devnet/vite";
import { names } from "./contracts/deploy.ts";
import { safes } from "./safe/vite.ts";

export default defineConfig({
  plugins: [react(), devnet({ contracts: names }), safes()],
  test: { testTimeout: 120_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
