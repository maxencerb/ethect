import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { chains } from "./dev/plugin.ts";

export default defineConfig({
  plugins: [react(), chains()],
  test: { testTimeout: 120_000, hookTimeout: 60_000, maxConcurrency: 3 },
});
