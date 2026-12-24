import { defineConfig } from "vite-plus";
import { source } from "./source.config.ts";

export default defineConfig({
  resolve: { alias: source },
  // Each scenario of an extension is a browser and three anvils: a few at a time.
  test: { maxConcurrency: process.env["CI"] === undefined ? 5 : 2 },
});
