import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assert, describe, it } from "@effect/vitest";
import { resolveConfig } from "vite";

const examples = fileURLToPath(new URL("../..", import.meta.url));

// Vite calls it "serve", as `vp dev`. A build has nodes of its own, and nobody asks a local chain.
describe("vp preview starts no chain", () => {
  for (const app of readdirSync(examples)) {
    if (!existsSync(`${examples}/${app}/index.html`)) continue;
    it.concurrent(app, async () => {
      const root = `${examples}/${app}`;
      const { define } = await resolveConfig({ root }, "serve", "production", "production", true);
      const given = Object.keys(define ?? {}).filter((name) => name.endsWith("_URL"));
      assert.deepStrictEqual(given, []);
    });
  }
});
