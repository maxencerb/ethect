import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { filesOf, programs } from "../harness/page.ts";

// The test files that the pages show, loaded as the pages have them: their tests are given to Vitest
// here. A reader copies them, so they pass as they are written.

/** The tests of a page, after the files of the page that they import. */
const shown = {
  "guides/service": ["savings.ts", "savings.test.ts"],
  "reference/connection/page": ["pay.test.ts"],
  "reference/testing/index": ["send.test.ts", "plain.test.ts", "send.anvil.test.ts"],
  "reference/testing/profiles": ["split.test.ts"],
  "reference/testing/test-coinbase": ["coinbase.test.ts"],
  "reference/testing/test-ens": ["who.test.ts", "update.test.ts"],
  "reference/testing/test-passkey": ["refusal.test.ts"],
  "reference/testing/test-safe": ["payment.test.ts"],
  "reference/testing/test-signer": ["transfer.test.ts"],
  "reference/testing/test-wallet": ["transfer.test.ts"],
};

const elsewhere = [
  // in `testing.test.ts` and `testing.anvil.test.ts`
  "guides/testing/balance.test.ts",
  "guides/testing/tip.test.ts",
  "guides/testing/visit.test.ts",
  "guides/testing/away.test.ts",
  "guides/testing/app.anvil.test.ts",
  // in `your-own-account.anvil.test.ts`
  "guides/your-own-account/account.test.ts",
  // nowhere: they copy a public chain
  "guides/batch-from-a-key/deposit.test.ts",
  "guides/testing/fork.test.ts",
  "reference/testing/test-bundler/smart.test.ts",
  // nowhere: the page only declares its chain, the copy of `test-bundler`
  "reference/testing/test-paymaster/refusal.test.ts",
];

for (const [page, files] of Object.entries(shown)) {
  describe(page, () => programs(page, files).pipe(Effect.scoped, Effect.asVoid, Effect.runPromise));
}

it("no page shows a test that is not in these lists", async () => {
  const docs = fileURLToPath(new URL("../../../../apps/docs/src/content/docs", import.meta.url));
  const found: Array<string> = [];
  for (const path of await readdir(docs, { recursive: true })) {
    if (!path.endsWith(".mdx")) continue;
    const page = path.slice(0, -".mdx".length);
    for (const name of (await filesOf(page)).keys()) found.push(`${page}/${name}`);
  }
  const here = Object.entries(shown).flatMap(([page, files]) =>
    files.map((file) => `${page}/${file}`),
  );
  const tests = (all: ReadonlyArray<string>) => all.filter((file) => /\.test\.tsx?$/.test(file));
  assert.deepStrictEqual(tests(found).sort(), [...tests(here), ...elsewhere].sort());
});
