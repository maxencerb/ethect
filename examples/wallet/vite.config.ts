import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { stage } from "./dev.ts";

export default defineConfig({
  plugins: [react(), stage()],
  test: { testTimeout: 240_000, hookTimeout: 60_000, maxConcurrency: 3 },
});
