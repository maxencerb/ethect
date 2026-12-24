import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { devnet } from "@ethect/examples-devnet/vite";
import { standIns } from "./stand-ins/vite.ts";

export default defineConfig({
  plugins: [react(), devnet(), standIns()],
  test: { testTimeout: 120_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
