import { devnet } from "@ethect/examples-devnet/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [react(), devnet()],
  test: { testTimeout: 120_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
