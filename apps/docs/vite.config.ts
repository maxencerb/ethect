import { defineConfig } from "vite-plus";

// For `vp test` only: Astro builds the site from `astro.config.mjs` and does not read this file.
export default defineConfig({
  test: {
    // The client programs of the site. `.snippets` holds the documentation's code blocks, which
    // `check:snippets` typechecks but does not run.
    include: ["src/**/*.test.ts"],
  },
});
