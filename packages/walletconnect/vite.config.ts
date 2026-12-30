import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { effectByModule, namespaces, pureDefinitions } from "../core/vite.config.ts";

/** The entry points: modules that only gather others under a name. */
const gathering = ["index", "apps", "wallet", "relay", "server"];

const core = new URL("../core/", import.meta.url);

/**
 * Each path of `@ethect/core` as the source file it is built from: the tests run on the source of
 * both packages, so none of them needs a build first. `tsconfig.json` says the same to the type
 * checker, for the paths this package uses.
 */
const source = Object.entries(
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

export default defineConfig({
  pack: {
    entry: ["src/**/*.ts", ...gathering.map((module) => `!src/${module}.ts`)],
    unbundle: true,
    dts: { generator: "tsgo" },
    // The package is built against the built core, as it is published.
    tsconfig: "tsconfig.build.json",
    plugins: [effectByModule, pureDefinitions, namespaces(gathering)],
  },
  test: {
    alias: source,
    testTimeout: process.env["CI"] ? 60_000 : 20_000,
    hookTimeout: process.env["CI"] ? 60_000 : 20_000,
    isolate: false,
    // a test that asks another machine fails
    setupFiles: "../core/test/harness/offline.ts",
  },
});
