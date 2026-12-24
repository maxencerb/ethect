import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { local } from "./dev.ts";

export default defineConfig({
  plugins: [react(), local()],
  test: { testTimeout: 240_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
