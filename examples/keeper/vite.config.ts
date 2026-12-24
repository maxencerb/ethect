import { defineConfig } from "vite-plus";

export default defineConfig({
  test: { testTimeout: 120_000, hookTimeout: 60_000 },
});
