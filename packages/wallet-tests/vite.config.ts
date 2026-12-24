import { defineConfig } from "vite-plus";
import { source } from "./source.config.ts";

export default defineConfig({
  resolve: { alias: source },
  // Each scenario of an extension is a browser and three anvils: a few at a time.
  test: {
    globalSetup: "./test/setup.ts",
    maxConcurrency: process.env["CI"] === undefined ? 5 : 2,
  },
});
