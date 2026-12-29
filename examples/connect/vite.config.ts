import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { standIns } from "@ethect/examples-devnet/stand-ins/vite";
import { devnet } from "@ethect/examples-devnet/vite";

export default defineConfig({
  plugins: [react(), devnet(), standIns()],
  test: { testTimeout: 240_000, hookTimeout: 60_000, maxConcurrency: 4 },
});
