import { assert } from "@effect/vitest";
import { Effect } from "effect";
import type { ComponentType } from "react";
import { Address, Amount, Call } from "../../src/index.ts";
import { AnvilNode, TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { browser } from "./browser.ts";

// The files of `guides/browser-wallet`, taken from the page: its two wallets announce themselves in a
// window of happy-dom, and React renders its page. Its Playwright tests do the same in Chromium.
// `bundle.test.ts` shows that a build has none of the wallets.

const [alice, bob] = TestSigner.accounts;

const visit = Effect.gen(function* () {
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const page = yield* browser({ url: "http://localhost:5173/" });
  const { Shop, runtime } = yield* programs<{
    readonly Shop: ComponentType;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>(
    "guides/browser-wallet",
    [
      "app.ts",
      "pay.ts",
      "test-wallets.ts",
      "guides/wallet-selection/wallet.ts",
      "guides/wallet-selection/ethect.tsx",
      "guides/wallet-selection/Account.tsx",
      "guides/wallet-selection/WalletPicker.tsx",
      "Shop.tsx",
    ],
    // the node of the test in place of the one at port 8545
    `import * as Chain from "../../../src/chain/Chain.ts";
     import { anvil as real } from "../../../src/chains.ts";
     export { mainnet } from "../../../src/chains.ts";
     export const anvil = Chain.make({ ...real, rpc: { http: [${JSON.stringify(httpUrl)}] } });`,
    {},
    // the address that the reader writes
    (code) => code.replace("0x…", bob),
  );
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  yield* page.render(<Shop />);
  return page;
});

anvil("guides/browser-wallet", (it) => {
  // One after the other: a file runs one page at a time.
  it.effect("the wallet that agrees pays, and the one that refuses does not", () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const page = yield* visit;
        yield* page.click("Says no");
        yield* page.shows(Address.checksum(alice));
        yield* page.click("Pay");
        yield* page.shows("Not paid");
      }).pipe(Effect.scoped);
      assert.strictEqual(yield* Call.balance(bob), 10_000n * Amount.ether);

      const page = yield* visit;
      yield* page.click("Says yes");
      yield* page.shows(Address.checksum(alice));
      yield* page.click("Pay");
      yield* page.shows("Paid");
      assert.strictEqual(yield* Call.balance(bob), 10_000n * Amount.ether + Amount.ether / 100n);
    }),
  );
});
