import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { configDefaults } from "vite-plus/test/config";
import { effectByModule, namespaces, pureDefinitions } from "../core/vite.config.ts";

const core = new URL("../core/", import.meta.url);

/**
 * Each path of `@ethect/core` as the source file it is built from: the tests run on the source of
 * both packages, so none of them needs a build first. `tsconfig.json` says the same to the type
 * checker, for the paths this package uses.
 */
export const source = Object.entries(
  (
    JSON.parse(readFileSync(new URL("package.json", core), "utf8")) as {
      readonly exports: Record<string, string>;
    }
  ).exports,
)
  .filter(([, file]) => file.startsWith("./dist/"))
  .map(([path, file]) => ({
    find: new RegExp(`^@ethect/core${path.slice(1)}$`),
    replacement: fileURLToPath(
      new URL(file.replace("./dist/", "src/").replace(".mjs", ".ts"), core),
    ),
  }));

/** A link that a test presses is not followed: happy-dom would ask its host for the page. */
const navigation = {
  disableMainFrameNavigation: true,
  disableChildFrameNavigation: true,
  disableChildPageNavigation: true,
  disableFallbackToSetURL: true,
};

export default defineConfig({
  pack: {
    entry: ["src/**/*.ts", "!src/**/*.d.ts", "!src/index.ts", "src/styles.css"],
    css: { minify: true },
    copy: "src/styles.css.d.ts",
    unbundle: true,
    dts: { generator: "tsgo" },
    // `src/react.ts` adds to the types of React, which are those of the app.
    deps: { neverBundle: ["react"] },
    // The package is built against the built core, as it is published.
    tsconfig: "tsconfig.build.json",
    plugins: [effectByModule, pureDefinitions, namespaces(["index"])],
  },
  test: {
    alias: source,
    // they need a browser: `vp run test:browser`
    exclude: [...configDefaults.exclude, "test/browser/**"],
    testTimeout: process.env["CI"] ? 60_000 : 20_000,
    hookTimeout: process.env["CI"] ? 60_000 : 20_000,
    isolate: false,
    // a test that asks another machine fails
    setupFiles: "../core/test/harness/offline.ts",
    environmentOptions: { happyDOM: { settings: { navigation } } },
  },
});
