import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: testing", bundling, () => {
  it("a page that loads the test wallet in development has none of it in production", async () => {
    // `main.tsx` and `test-wallets.ts` of the guide `guides/browser-wallet`, without React
    const page = `if (import.meta.env.DEV) void import("testWallets"); console.log("the page");`;
    const modules = {
      testWallets: `import { Effect } from "effect";
        import { TestSigner, TestWallet } from ${entry("testing")};
        import { Transport } from ${entry("index")};
        import { anvil } from ${entry("chains")};
        globalThis.wallet = Effect.gen(function* () {
          const wallet = yield* TestWallet.make({ accounts: TestSigner.accounts });
          yield* TestWallet.announce(wallet, { name: "Local wallet" });
          return yield* Effect.never;
        }).pipe(Effect.scoped, Effect.provide(Transport.layer(anvil.pipe(Transport.http()))), Effect.runFork);`,
    };
    assert.include(await bundled(page, { modules, dev: true }), "eip6963:announceProvider");
    const production = await bundled(page, { modules });
    assert.strictEqual(production.replace(/^\/\/.*\n/gm, "").trim(), `console.log("the page");`);
  });
});
