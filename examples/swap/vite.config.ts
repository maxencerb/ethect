import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { devnet } from "@ethect/examples-devnet/vite";
import { uniswap } from "./contracts/deploy.ts";

export default defineConfig({
  plugins: [react(), devnet({ contracts: uniswap })],
  test: { testTimeout: 240_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
