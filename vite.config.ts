import { defineConfig } from "vite-plus";
import { configDefaults } from "vite-plus/test/config";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [
      // The documentation pages are MDX: their code fences are formatted and typechecked by two
      // scripts of the docs app, and the prose is wrapped by hand.
      "apps/docs/src/content/**",
      // What an agent reads in a package: the same two scripts check it. A table that is not aligned
      // is a third shorter.
      "packages/*/{AGENTS,CLAUDE}.md",
      "**/.astro/**",
      "**/.cloudflare/**",
      "**/.snippets/**",
      // Written by the `scripts/bytecode.ts` of a package, and compared with what it writes.
      "packages/core/src/internal/bytecode/**",
      "packages/core/test/fixtures/contracts/**",
      "examples/*/contracts/bytecode/**",
      // Written by `vp run api`, and compared with what the packages export.
      "packages/*/api.d.ts",
      // Written by the tests of the wallets, and compared with what they find.
      "packages/wallet-tests/results/**",
      // Written by changesets in its own style (`format: false` in `.changeset/config.json`):
      // a changeset, the same file once a prerelease has taken it (`.changeset/pre`), and the
      // changelog of the "version packages" pull request.
      ".changeset/**/*.md",
      "**/CHANGELOG.md",
    ],
    overrides: [
      // The page shows these files next to what they do, in a window of 80 letters.
      { files: ["apps/app/src/programs/**"], options: { printWidth: 80 } },
    ],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        // `void (() => vault.deposit("1"))` types an expression that must not run. This rule takes
        // the `void` away, and `no-unused-expressions` then reports what is left.
        files: ["**/test/**"],
        rules: { "typescript/no-meaningless-void-operator": "off" },
      },
    ],
    // The docs app is an Astro site: `vp run @ethect/docs#typecheck` types it, `.astro` files too.
    // The fixtures of `packages/type-tests` use the built package, which does not exist before
    // a build: `vp run typecheck:checkers` checks them, under every type checker.
    // The bench reads the built package too: `vp run @ethect/bench#typecheck` types it after a build.
    // An `api.d.ts` is a text that a person reads: no program imports it.
    ignorePatterns: [
      "apps/docs/**",
      "packages/type-tests/src/**",
      "packages/bench/**",
      "packages/*/api.d.ts",
    ],
  },
  test: {
    // Half of the first download a wallet and run it in a browser: `packages/wallet-tests/README.md`.
    // The second need the built package: `vp run test:runtimes`.
    exclude: [...configDefaults.exclude, "packages/wallet-tests/**", "packages/runtime-tests/**"],
  },
  run: {
    cache: true,
  },
});
