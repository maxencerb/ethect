import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { devnet } from "@ethect/examples-devnet/vite";
import { api } from "./dev.ts";

export default defineConfig({
  plugins: [react(), devnet(), api()],
  test: { testTimeout: 240_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
