import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [react()],
  test: { testTimeout: 120_000, hookTimeout: 60_000 },
});
