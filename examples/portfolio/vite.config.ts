import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { pages } from "./dev.ts";

export default defineConfig({
  plugins: [react(), pages()],
  test: { testTimeout: 120_000, hookTimeout: 60_000 },
});
