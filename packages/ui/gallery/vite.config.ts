import { defineConfig } from "vite-plus";
import { source } from "../vite.config.ts";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  resolve: { alias: source },
  build: {
    // The sheet as the package has it: a target that is older would rewrite it.
    target: "esnext",
    outDir: "../node_modules/.gallery",
    emptyOutDir: true,
    rolldownOptions: { input: ["index.html", "frames.html"] },
  },
});
